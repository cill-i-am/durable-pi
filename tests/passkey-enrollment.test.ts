import { readdirSync, readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"

import { afterEach, expect, it } from "vitest"

import { createAuth, handleAuthRequest, type AuthEnv } from "../src/auth/server"
import { familyDirectory } from "../src/family/adapters/directory"
import { d1 } from "./d1"
import {
  passkeyOwnerEmail,
  passkeyPassword,
  responseCookies,
} from "./passkeys-fixture"

const origin = "https://pi.example.invalid"
const options = "/passkey/generate-register-options"
const verify = "/passkey/verify-registration"
const ownerAccount = {
  email: passkeyOwnerEmail,
  name: "Owner",
  password: passkeyPassword,
}
const owner = {
  "x-pi-enrollment": "owner",
  "x-pi-enrollment-name": encodeURIComponent("Owner"),
  "x-setup-token": "synthetic-setup",
}
// A denied request must stop before Better Auth attempts device verification.
const ceremony = { createSession: true, response: {} }
const databases: DatabaseSync[] = []
afterEach(() => {
  for (const sql of databases.splice(0)) sql.close()
})

function fixture(beforePasskeys = false) {
  const sql = new DatabaseSync(":memory:")
  databases.push(sql)
  const migrations = readdirSync("migrations/auth").sort()
  const cut = migrations.indexOf("20261017205155_passkeys")
  expect(cut).toBeGreaterThan(0)
  function migrate(directories: string[]) {
    for (const name of directories)
      sql.exec(readFileSync(`migrations/auth/${name}/migration.sql`, "utf8"))
  }
  migrate(beforePasskeys ? migrations.slice(0, cut) : migrations)
  const mail = new Map<string, string>()
  const env: AuthEnv & { SETUP_TOKEN: string } = {
    DB: d1(sql),
    APP_URL: origin,
    OWNER_EMAIL: passkeyOwnerEmail,
    BETTER_AUTH_SECRET:
      "synthetic-enrollment-test-secret-with-at-least-32-characters",
    SETUP_TOKEN: owner["x-setup-token"],
    AUTH_EMAIL: {
      send: async (message) => {
        if ("text" in message && message.text && typeof message.to === "string")
          mail.set(message.to, message.text)
        return { messageId: "synthetic" }
      },
    },
  }
  function link(email: string, path: string) {
    const url = new URL(mail.get(email)?.match(/https:\/\/\S+/)?.[0] ?? "")
    expect(url.origin + url.pathname).toBe(origin + path)
    expect(url.search).toBe("")
    return new URLSearchParams(url.hash.slice(1))
  }
  async function auth(
    status: number,
    path: string,
    headers: Record<string, string> = {},
    body?: unknown,
    app = origin
  ) {
    const request = new Request(app + "/api/auth" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(body === undefined ? {} : { origin: app }),
        "content-type": "application/json",
        "cf-connecting-ip": "192.0.2.27",
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const response = await handleAuthRequest(request, { ...env, APP_URL: app })
    expect(response.status, path).toBe(status)
    return response
  }
  async function challenge(headers: Record<string, string>, email: string) {
    const response = await auth(200, options, headers)
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    expect(await response.json()).toMatchObject({
      rp: { id: new URL(origin).hostname, name: "Pi" },
      user: {
        name: email,
        displayName: decodeURIComponent(headers["x-pi-enrollment-name"]!),
      },
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "required",
      },
    })
    const cookie = responseCookies(response)
    expect(cookie).toContain("pi-first-passkey")
    return cookie
  }

  // Match the trusted server-side password setup path to seed an existing installation.
  async function seedOwner() {
    const response = await createAuth(env, true).api.signUpEmail({
      body: ownerAccount,
      asResponse: true,
    })
    expect(response.status).toBe(200)
    const { user } = await response.json<{ user: { id: string } }>()
    return { cookie: responseCookies(response), id: user.id }
  }
  async function invite(cookie: string, email: string) {
    const body = { organizationId: "family", email, role: "member" }
    const response = await auth(
      200,
      "/organization/invite-member",
      { cookie },
      body
    )
    const { id } = await response.json<{ id: string }>()
    const fragment = link(email, "/join")
    expect(fragment.get("invitation")).toBe(id)
    const proof = fragment.get("enroll")!
    expect(proof).toBeTruthy()
    return {
      "x-pi-enrollment": "invitation",
      "x-pi-enrollment-name": encodeURIComponent("Éva Test"),
      "x-family-invitation": id,
      "x-pi-invite-proof": proof,
    }
  }
  const inviteSignup = (id: string, email: string) =>
    auth(
      200,
      "/sign-up/email",
      { "x-family-invitation": id },
      { email, name: "Existing", password: passkeyPassword }
    )

  // Rate limits and challenges may change. Identity, access and login records may not.
  const accounts = () =>
    [
      "user",
      "account",
      "session",
      "twoFactor",
      "member",
      "organization",
      "invitation",
    ].map((table) => sql.prepare(`SELECT * FROM ${table} ORDER BY id`).all())
  const state = () => ({
    accounts: accounts(),
    keys: sql.prepare("SELECT * FROM passkey ORDER BY id").all(),
  })
  return {
    sql,
    env,
    auth,
    challenge,
    seedOwner,
    invite,
    inviteSignup,
    link,
    state,
    accounts,
    upgrade: () => migrate(migrations.slice(cut)),
  }
}

it("keeps a clean installation private until the owner completes the device ceremony", async () => {
  const { auth, challenge, state, sql } = fixture()
  const before = state()
  await auth(401, options)
  for (const headers of [
    { ...owner, "x-setup-token": "" },
    { ...owner, "x-setup-token": "incorrect" },
    { ...owner, "x-pi-enrollment-name": "%" },
    { ...owner, origin: "https://other.invalid" },
    { ...owner, "sec-fetch-site": "cross-site" },
  ])
    await auth(403, options, headers)
  await auth(403, options + "?context=untrusted", owner)
  await auth(403, options, owner, {})
  await auth(403, verify, owner)
  await auth(403, "/passkey/list-user-passkeys", owner)
  await auth(403, "/sign-up/email", owner, ownerAccount)
  await auth(400, "/sign-up/email", {}, ownerAccount)
  const challenges = sql.prepare("SELECT id,expiresAt FROM verification")
  expect(challenges.all()).toEqual([])
  const cookie = await challenge(owner, passkeyOwnerEmail)
  const pending = challenges.all()
  expect(pending).toHaveLength(1)
  await auth(401, verify, { cookie }, ceremony)
  for (const headers of [
    { ...owner, cookie, origin: "https://other.invalid" },
    { ...owner, cookie, "x-setup-token": "incorrect" },
  ])
    await auth(403, verify, headers, ceremony)
  await auth(
    403,
    verify,
    { ...owner, cookie },
    { response: {}, createSession: false }
  )
  const missing = await auth(400, verify, owner, ceremony)
  expect(await missing.json()).toHaveProperty("code", "CHALLENGE_NOT_FOUND")
  expect(challenges.all()).toEqual(pending)
  expect(state()).toEqual(before)
})

it("binds the private invitation link to one recipient, deployment and anonymous browser", async () => {
  const { seedOwner, invite, challenge, state, auth } = fixture()
  const { cookie } = await seedOwner()
  const first = await invite(cookie, "one@example.invalid")
  const second = await invite(cookie, "two@example.invalid")
  const before = state()
  const wrong = { ...first, "x-pi-invite-proof": second["x-pi-invite-proof"] }
  await auth(403, options, { ...first, "x-pi-invite-proof": "" })
  await auth(403, options, wrong)
  await auth(403, options, first, undefined, "https://other.example.invalid")
  await auth(403, options, { ...first, cookie })
  const token = await challenge(first, "one@example.invalid")
  await auth(403, verify, { ...wrong, cookie: token }, ceremony)
  await auth(403, verify, { ...first, cookie: cookie + "; " + token }, ceremony)
  expect(state()).toEqual(before)
})

it("rechecks live membership eligibility between the challenge and registration", async () => {
  const f = fixture()
  const { cookie } = await f.seedOwner()
  for (const change of ["expired", "canceled", "elevated", "registered"]) {
    const email = change + "@example.invalid"
    const headers = await f.invite(cookie, email)
    const id = headers["x-family-invitation"]
    const token = await f.challenge(headers, email)
    if (change === "canceled")
      await f.auth(
        200,
        "/organization/cancel-invitation",
        { cookie },
        { invitationId: id }
      )
    else if (change === "expired")
      f.sql.prepare("UPDATE invitation SET expiresAt=0 WHERE id=?").run(id)
    else if (change === "elevated")
      f.sql.prepare("UPDATE invitation SET role='owner' WHERE id=?").run(id)
    else await f.inviteSignup(id, email)
    const before = f.state()
    await f.auth(403, verify, { ...headers, cookie: token }, ceremony)
    await f.auth(403, options, headers)
    expect(f.state()).toEqual(before)
  }
})

it("upgrades existing users, passwords, sessions and family invitations in place", async () => {
  const f = fixture(true)
  const { cookie, id } = await f.seedOwner()
  const email = "existing@example.invalid"
  const headers = await f.invite(cookie, email)
  const invitationId = headers["x-family-invitation"]
  const signup = await f.inviteSignup(invitationId, email)
  const { user } = await signup.json<{ user: { id: string } }>()
  const person = { cookie: responseCookies(signup) }
  const token = f.link(email, "/join").get("token")!
  expect(token).toBeTruthy()
  const before = f.accounts()
  f.upgrade()
  expect(f.accounts()).toEqual(before)
  expect(f.sql.prepare("PRAGMA foreign_key_check").all()).toEqual([])
  const current = await f.auth(200, "/get-session", { cookie })
  expect(await current.json()).toMatchObject({
    user: { id },
    session: { userId: id },
  })
  const upgraded = f.state()
  await f.auth(403, options, headers)
  await f.auth(403, options, owner)
  expect(f.state()).toEqual(upgraded)
  await f.auth(200, options, { cookie })
  const login = await f.auth(200, "/sign-in/email", {}, ownerAccount)
  expect(await login.json()).toMatchObject({ user: { id } })
  await f.auth(200, "/verify-email?token=" + encodeURIComponent(token), person)
  await f.auth(200, "/organization/accept-invitation", person, { invitationId })
  expect(
    f.sql.prepare("SELECT userId,role FROM member ORDER BY role").all()
  ).toEqual([
    { userId: user.id, role: "member" },
    { userId: id, role: "owner" },
  ])
})

it.each([1, 0])(
  "recovers a passwordless owner once with %i stored passkeys",
  async (keyCount) => {
    const { sql, env, auth, link, state } = fixture()
    const id = crypto.randomUUID(),
      email = passkeyOwnerEmail,
      now = Date.now()
    sql
      .prepare(
        "INSERT INTO user(id,name,email,createdAt,updatedAt) VALUES(?,?,?,?,?)"
      )
      .run(id, "Owner", email, now, now)
    await familyDirectory(env.DB, email).bootstrap(id, email)
    // Zero keys models an interrupted registration after the user row was written.
    if (keyCount)
      sql
        .prepare(
          "INSERT INTO passkey(id,publicKey,userId,credentialID,counter,deviceType,backedUp,createdAt) VALUES('key','synthetic',?,'device',0,'multiDevice',1,?)"
        )
        .run(id, now)
    const { keys } = state()
    expect(keys).toHaveLength(keyCount)
    expect(sql.prepare("SELECT id FROM account").all()).toEqual([])
    await auth(403, options, owner)
    await auth(200, "/request-password-reset", {}, { email })
    const token = link(email, "/reset-password").get("token")
    expect(token).toBeTruthy()
    const newPassword = passkeyPassword
    await auth(200, "/reset-password", {}, { token, newPassword })
    await auth(
      400,
      "/reset-password",
      {},
      { token, newPassword: newPassword + " replay" }
    )
    const login = await auth(
      200,
      "/sign-in/email",
      {},
      { email, password: newPassword }
    )
    expect(await login.json()).toMatchObject({ user: { id, email } })
    expect(sql.prepare("SELECT userId,role FROM member").all()).toEqual([
      { userId: id, role: "owner" },
    ])
    expect(state().keys).toEqual(keys)
  }
)
