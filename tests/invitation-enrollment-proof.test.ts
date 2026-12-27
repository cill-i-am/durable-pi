import { symmetricEncodeJWT } from "better-auth/crypto"
import { afterEach, expect, it, vi } from "vitest"

import { familyDirectory } from "../src/family/adapters/directory"
import {
  issueEnrollmentProof,
  verifyEnrollmentProof,
} from "../src/family/adapters/enrollment-proof"
import { invitationEmail, verificationEmail } from "../src/family/adapters/mail"
import { passkeyFixture } from "./passkeys-fixture"

const email = "guest@example.invalid"
const origin = "https://family.example.invalid"
const secret = "disposable-invitation-secret-with-at-least-32-characters"
const id = "exact-invitation"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it("delivers the enrollment proof only in the invitation fragment and respects both resend deadlines", async () => {
  const { env, request, sql, ownerCookie, owner } = await passkeyFixture()
  try {
    const sent = vi.spyOn(env.AUTH_EMAIL, "send")
    const family = familyDirectory(env.DB, env.OWNER_EMAIL)
    vi.useFakeTimers({ toFake: ["Date"] })
    async function invite(resend: boolean) {
      const response = await request(
        "/organization/invite-member",
        ownerCookie,
        {
          organizationId: "family",
          role: "member",
          email,
          resend,
        }
      )
      expect(response.status).toBe(200)
      const receipt = await response.json<{ id: string; expiresAt: string }>()
      const message = sent.mock.calls.at(-1)![0]
      expect(message.to).toBe(email)
      const link = new URL(message.text!.match(/https?:\/\/\S+/)![0]!)
      expect(link.origin + link.pathname).toBe(env.APP_URL + "/join")
      expect(link.search).toBe("")
      const params = new URLSearchParams(link.hash.slice(1))
      expect([...params.keys()]).toEqual(["invitation", "enroll"])
      expect(params.get("invitation")).toBe(receipt.id)
      const proof = params.get("enroll")!
      expect(proof).toBeTruthy()
      expect(message.html).toContain(link.href.replaceAll("&", "&amp;"))
      const preview = await family.preview(receipt.id)
      expect(preview).toMatchObject({ status: "pending", email })
      const snapshot = await family.snapshot((await family.access(owner))!)
      const row = sql
        .prepare("SELECT * FROM invitation WHERE id=?")
        .get(receipt.id)
      expect(JSON.stringify({ receipt, preview, snapshot, row })).not.toContain(
        proof
      )
      const verify = (value: string) =>
        verifyEnrollmentProof(
          env.BETTER_AUTH_SECRET,
          env.APP_URL,
          receipt.id,
          email,
          value
        )
      expect(await verify(receipt.id)).toBe(false)
      expect(await verify(JSON.stringify(preview))).toBe(false)
      expect(await verify(proof)).toBe(true)
      return {
        id: receipt.id,
        expiresAt: Date.parse(receipt.expiresAt),
        proof,
        verify,
      }
    }

    const first = await invite(false)
    vi.setSystemTime(Date.now() + 60_000)
    const resent = await invite(true)
    expect(sent).toHaveBeenCalledTimes(2)
    expect(resent.id).toBe(first.id)
    expect(resent.proof).not.toBe(first.proof)
    vi.setSystemTime(first.expiresAt)
    expect(await family.pending(first.id, email)).toBe(true)
    expect(await first.verify(first.proof)).toBe(false)
    expect(await resent.verify(resent.proof)).toBe(true)
    vi.setSystemTime(resent.expiresAt)
    expect(await resent.verify(resent.proof)).toBe(false)
  } finally {
    sql.close()
  }
})

it("binds the proof to one purpose, app origin, exact invitation and normalized inbox", async () => {
  const deadline = new Date(Date.now() + 60_000)
  const proof = await issueEnrollmentProof(
    secret,
    origin + "/app",
    id,
    email,
    deadline
  )
  expect(
    await verifyEnrollmentProof(
      secret,
      "https://FAMILY.example.invalid:443",
      id,
      " Guest@Example.invalid ",
      proof
    )
  ).toBe(true)
  for (const other of [
    "http://family.example.invalid",
    origin + ":8443",
    origin + ".other.invalid",
    "invalid",
  ]) {
    expect(await verifyEnrollmentProof(secret, other, id, email, proof)).toBe(
      false
    )
  }
  expect(
    await verifyEnrollmentProof(secret, origin, id.toUpperCase(), email, proof)
  ).toBe(false)
  expect(
    await verifyEnrollmentProof(
      secret,
      origin,
      id,
      "other@example.invalid",
      proof
    )
  ).toBe(false)
  expect(
    await verifyEnrollmentProof(secret + "rotated", origin, id, email, proof)
  ).toBe(false)
  const purpose = "durable-pi:family-invitation-enrollment:v1"
  const claims = {
    origin,
    invitationId: id,
    email,
    expiresAt: deadline.getTime(),
    purpose,
  }
  const wrongSalt = await symmetricEncodeJWT(
    claims,
    secret,
    "unrelated-purpose"
  )
  const wrongPurpose = await symmetricEncodeJWT(
    { ...claims, purpose: "unrelated-purpose" },
    secret,
    purpose
  )
  const index = Math.floor(proof.length / 2)
  const altered =
    proof.slice(0, index) +
    (proof[index] === "A" ? "B" : "A") +
    proof.slice(index + 1)
  for (const invalid of ["", "not-a-proof", altered, wrongSalt, wrongPurpose])
    expect(
      await verifyEnrollmentProof(secret, origin, id, email, invalid)
    ).toBe(false)
})

it("only allows plain HTTP for the exact development loopback hosts", async () => {
  const deadline = new Date(Date.now() + 60_000)
  const issue = (url: string) =>
    issueEnrollmentProof(secret, url, id, email, deadline)
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    const url = "http://" + host + ":1337"
    const proof = await issue(url)
    expect(await verifyEnrollmentProof(secret, url, id, email, proof)).toBe(
      true
    )
    expect(
      await verifyEnrollmentProof(secret, "http://" + host, id, email, proof)
    ).toBe(false)
  }
  for (const url of [
    "http://family.example.invalid",
    "http://localhost.example.invalid",
    "http://127.0.0.2",
    "http://[::2]",
    "ftp://localhost",
  ])
    await expect(issue(url)).rejects.toThrow()
})

it("enforces the actual invitation deadline, capped at seven days", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const now = Date.now()
  const issue = (ms: number) =>
    issueEnrollmentProof(secret, origin, id, email, new Date(now + ms))
  const verify = (proof: string) =>
    verifyEnrollmentProof(secret, origin, id, email, proof)
  await expect(issue(0)).rejects.toThrow()
  const short = await issue(750)
  const long = await issue(10 * 86_400_000)
  vi.setSystemTime(now - 1000)
  expect(await verify(short)).toBe(false)
  vi.setSystemTime(now + 749)
  expect(await verify(short)).toBe(true)
  vi.setSystemTime(now + 750)
  expect(await verify(short)).toBe(false)
  vi.setSystemTime(now + 7 * 86_400_000)
  expect(await verify(long)).toBe(false)
})

it("keeps legacy invitation and email verification links separate from enrollment", () => {
  const legacy = invitationEmail(origin, id, email, "Owner", "Family")
  const verification = verificationEmail(origin, "verify-only", email, id)
  expect(legacy.text).toContain("/join#invitation=" + id + "\n")
  expect(verification.text).toContain(
    "/join#token=verify-only&invitation=" + id + "\n"
  )
  for (const message of [legacy, verification])
    expect(message.text + message.html).not.toContain("enroll=")
})
