import assert from "node:assert/strict"
import { resolve } from "node:path"

import { expect } from "@playwright/test"

import { passkeyDatabase } from "../tests/passkeys-fixture.ts"

const optionsPath = "/api/auth/passkey/generate-register-options"
const verifyPath = "/api/auth/passkey/verify-registration"
const mobile = { width: 320, height: 740 }
const security = "/settings/security"
const memberEmail = "member@example.invalid"
const otherEmail = "another@example.invalid"
const button = (page, name) => page.getByRole("button", { name, exact: true })
const currentUser = (page) =>
  page.evaluate(
    async () =>
      (await (await fetch("/api/auth/get-session")).json())?.user?.id ?? null
  )

export async function rejectOwnerEnrollment(page, setupKey) {
  const status = await page.evaluate(
    async ({ path, key }) =>
      (
        await fetch(path, {
          headers: {
            "x-pi-enrollment": "owner",
            "x-pi-enrollment-name": "Replacement",
            "x-setup-token": key,
          },
        })
      ).status,
    { path: optionsPath, key: setupKey }
  )
  assert.equal(status, 403)
}

// Use the built auth routes, D1 adapter and two independent browser/device pairs.
// The seeded password accounts from the earlier checks stay in a separate DB.
export async function checkPasskeyEnrollment({ env, openBrowser, signOut }) {
  const { sql, DB } = passkeyDatabase()
  const mail = []
  env.DB = DB
  env.AUTH_EMAIL = {
    send: async ({ to, text }) => {
      mail.push({ to, text })
      return { messageId: "synthetic" }
    },
  }
  try {
    const owner = await openBrowser(mobile)
    try {
      await createOwner(owner, env, sql, signOut)
      await invite(owner.page, env.APP_URL)
    } finally {
      await owner.context.close()
    }
    const member = await openBrowser(mobile)
    try {
      await joinFamily(member, env.APP_URL, sql, mail, signOut)
    } finally {
      await member.context.close()
    }
    assert.equal(sql.prepare("SELECT count(*) AS n FROM user").get().n, 2)
    assert.equal(sql.prepare("SELECT count(*) AS n FROM passkey").get().n, 2)
    assert.equal(
      sql
        .prepare(
          "SELECT count(*) AS n FROM account WHERE providerId='credential' OR password IS NOT NULL"
        )
        .get().n,
      0
    )
    console.log(
      "New owner and invited member enrolled and returned with passkeys. Unverified registration, wrong RP, credential ID mismatch and crossed invitation proofs were rejected."
    )
  } finally {
    sql.close()
  }
}

async function fits(page) {
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready
    return [
      document.documentElement,
      ...document.querySelectorAll(
        ".auth-entry-panel, .auth-entry-panel button"
      ),
    ]
      .map((el) => ({
        element: el.nodeName,
        label: el.getAttribute("aria-label") ?? el.getAttribute("data-slot"),
        width: el === document.documentElement ? innerWidth : el.clientWidth,
        content: el.scrollWidth,
      }))
      .filter((el) => el.content > el.width)
  })
  assert.deepEqual(
    overflow,
    [],
    "Mobile enrollment must fit without horizontal scrolling"
  )
}

async function register(page, name, setupKey, expected = 200) {
  const submit = button(page, "Create account with a passkey")
  await expect(submit).toBeVisible()
  await expect(
    page.locator(
      'input[autocomplete="new-password"], input[name="password"], #join-password'
    )
  ).toHaveCount(0)
  await fits(page)
  await page.getByLabel("Your name", { exact: true }).fill(name)
  if (setupKey)
    await page.getByLabel("Setup key", { exact: true }).fill(setupKey)
  const [options, registration] = await Promise.all([
    page
      .waitForResponse((res) => new URL(res.url()).pathname === optionsPath)
      .then(async (res) => {
        assert.equal(res.status(), 200)
        assert.ok(!new URL(res.url()).search)
        return res.json()
      }),
    page.waitForResponse((res) => new URL(res.url()).pathname === verifyPath),
    submit.click(),
  ])
  assert.equal(options.rp.id, "localhost")
  assert.equal(options.authenticatorSelection.userVerification, "required")
  assert.equal(options.authenticatorSelection.residentKey, "required")
  assert.ok(!new URL(registration.url()).search)
  const body = registration.request().postDataJSON()
  assert.equal(body.createSession, true)
  assert.ok(!("password" in body))
  assert.equal(registration.status(), expected)
  if (expected !== 200)
    assert.equal(
      (await registration.json()).code,
      "FAILED_TO_VERIFY_REGISTRATION"
    )
}

async function createOwner({ page, cdp, authenticatorId }, env, sql, signOut) {
  await page.goto(env.APP_URL + security)
  const first = button(page, "First time? Set up your account")
  await first.click()
  await cdp.send("WebAuthn.setResponseOverrideBits", {
    authenticatorId,
    isBadUV: true,
  })
  await register(page, "Fixture owner", env.SETUP_TOKEN, 400)
  await expect(page.getByRole("alert")).toBeVisible()
  assert.equal(await currentUser(page), null)
  assert.equal(sql.prepare("SELECT count(*) AS n FROM user").get().n, 0)
  assert.equal(sql.prepare("SELECT count(*) AS n FROM passkey").get().n, 0)
  assert.equal(sql.prepare("SELECT count(*) AS n FROM session").get().n, 0)
  await cdp.send("WebAuthn.setResponseOverrideBits", { authenticatorId })
  await cdp.send("WebAuthn.clearCredentials", { authenticatorId })

  await page.reload()
  await first.click()
  await register(page, "Fixture owner", env.SETUP_TOKEN)
  await returnWithPasskey(page, env.APP_URL, sql, env.OWNER_EMAIL, signOut)
}

// Requesting the same device credential under the other loopback host must
// fail in Chromium before a signed response can be submitted to our origin.
async function rejectWrongRP(page) {
  const result = await page.evaluate(async () => {
    const response = await fetch(
      "/api/auth/passkey/generate-authenticate-options"
    )
    if (!response.ok) throw new Error("Missing authentication challenge")
    const options = await response.json()
    if (options.rpId !== location.hostname) throw new Error("Unexpected RP")
    options.rpId = "127.0.0.1"
    try {
      await navigator.credentials.get({
        publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
        signal: AbortSignal.timeout(5000),
      })
      return "accepted"
    } catch (error) {
      return error.name
    }
  })
  assert.equal(result, "SecurityError")
  assert.equal(await currentUser(page), null)
}

async function returnWithPasskey(page, origin, sql, email, signOut) {
  const panel = page.locator('[data-settings-route="/settings/security"]')
  await expect(panel).toBeVisible()
  await expect(page).toHaveURL(origin + security)
  const key = sql.prepare(
    "SELECT user.id,passkey.counter FROM user JOIN passkey ON user.id=passkey.userId WHERE user.email=?"
  )
  const account = key.get(email)
  assert.ok(account)
  assert.equal(await currentUser(page), account.id)
  await signOut(page)
  assert.equal(await currentUser(page), null)
  await fits(page)
  if (email !== memberEmail) {
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue("")
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("")
    await page.screenshot({
      animations: "disabled",
      path: resolve(".impeccable/review/signin-320.png"),
    })
    await rejectWrongRP(page)
  }
  const [options] = await Promise.all([
    page
      .waitForResponse(
        origin + "/api/auth/passkey/generate-authenticate-options"
      )
      .then((res) => res.json()),
    button(page, "Sign in with a passkey").click(),
  ])
  assert.equal(options.userVerification, "required")
  assert.equal(options.rpId, "localhost")
  await expect(panel).toBeVisible()
  await expect(page).toHaveURL(origin + security)
  assert.equal(await currentUser(page), account.id)
  assert.ok(key.get(email).counter > account.counter)
}

async function invite(page, origin) {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(origin + "/family")
  const invitations = page.getByRole("region", { name: "Invitations" })
  for (const email of [memberEmail, otherEmail]) {
    await invitations.getByLabel("Email address").fill(email)
    await button(invitations, "Send invitation").click()
    await expect(invitations.getByText(email, { exact: true })).toBeVisible()
  }
}

function invitation(mail, origin, email) {
  const href = mail
    .find((item) => item.to === email)
    ?.text.split(/\s+/)
    .find((word) => word.startsWith(origin + "/join#"))
  assert.ok(href, "Expected a local invitation link")
  const params = new URLSearchParams(new URL(href).hash.slice(1))
  const id = params.get("invitation")
  const proof = params.get("enroll")
  assert.ok(id && proof)
  return { href, id, proof }
}

async function joinFamily(
  { page, cdp, authenticatorId },
  origin,
  sql,
  mail,
  signOut
) {
  const first = invitation(mail, origin, memberEmail)
  const second = invitation(mail, origin, otherEmail)
  assert.notEqual(first.id, second.id)
  await page.goto(origin + security)
  await expect(button(page, "Sign in with a passkey")).toBeVisible()
  await rejectMismatchedRegistrations(page, first, second)
  assert.equal(await currentUser(page), null)
  assert.equal(sql.prepare("SELECT count(*) AS n FROM user").get().n, 1)
  assert.equal(sql.prepare("SELECT count(*) AS n FROM passkey").get().n, 1)
  assert.equal(sql.prepare("SELECT count(*) AS n FROM session").get().n, 1)
  await cdp.send("WebAuthn.clearCredentials", { authenticatorId })

  await page.goto(first.href).catch(() => {
    throw new Error("Could not open the synthetic invitation")
  })
  await expect(button(page, "Create account with a passkey")).toBeVisible()
  assert.ok(
    page.url() === origin + "/join#invitation=" + first.id,
    "Keep only the invitation ID in the URL"
  )
  await register(page, "Fixture member")
  const join = button(page, "Join family")
  await expect(join).toBeEnabled()
  await fits(page)
  const member = sql
    .prepare("SELECT id,emailVerified FROM user WHERE email=?")
    .get(memberEmail)
  assert.equal(member.emailVerified, 1)
  assert.equal(await currentUser(page), member.id)
  const membership = sql.prepare(
    "SELECT role FROM member WHERE userId=? AND organizationId='family'"
  )
  assert.equal(membership.get(member.id), undefined)
  assert.equal(
    await page.evaluate(async () => (await fetch("/api/family")).status),
    403
  )
  await join.click()
  await expect(button(page, "Open my workspace")).toBeVisible()
  assert.equal(membership.get(member.id).role, "member")
  await expect(page).toHaveURL(origin + "/join")
  await button(page, "Open my workspace").click()
  await page.waitForURL(origin + "/agents/home")
  await page.goto(origin + security)
  await returnWithPasskey(page, origin, sql, memberEmail, signOut)
}

async function rejectMismatchedRegistrations(page, first, second) {
  const results = await page.evaluate(
    async ({ options, verify, a, b }) => {
      const headers = ({ id, proof }) => ({
        "x-pi-enrollment": "invitation",
        "x-pi-enrollment-name": encodeURIComponent("Fixture member"),
        "x-family-invitation": id,
        "x-pi-invite-proof": proof,
      })
      const register = async (invite) => {
        const start = await fetch(options, { headers: headers(invite) })
        if (!start.ok)
          throw new Error("Both invitations must authorize enrollment")
        const credential = await navigator.credentials.create({
          publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
            await start.json()
          ),
        })
        return credential.toJSON()
      }
      const submitAsB = async (response) => {
        const res = await fetch(verify, {
          method: "POST",
          headers: { ...headers(b), "content-type": "application/json" },
          body: JSON.stringify({ response, createSession: true }),
        })
        return { status: res.status, code: (await res.json()).code }
      }

      // B has a valid proof, but these two matching IDs disagree with the device.
      const wrongId = await register(b)
      wrongId.id = wrongId.rawId = crypto.randomUUID()
      const mismatched = await submitAsB(wrongId)
      // Keep A's native response and original challenge cookie intact.
      const crossed = await submitAsB(await register(a))
      return [mismatched, crossed]
    },
    { options: optionsPath, verify: verifyPath, a: first, b: second }
  )
  for (const result of results) {
    assert.equal(result.status, 403)
    assert.equal(result.code, "PASSKEY_ENROLLMENT_DENIED")
  }
}
