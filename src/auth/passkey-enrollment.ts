import type { PasskeyOptions } from "@better-auth/passkey"
import type { GenericEndpointContext } from "better-auth"
import { APIError, getSessionFromCtx } from "better-auth/api"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/d1"
import { Schema } from "effect"

import { familyDirectory } from "../family/adapters/directory"
import { verifyEnrollmentProof } from "../family/adapters/enrollment-proof"
import { lower } from "../storage/expressions"
import { user } from "./schema"
import type { AuthEnv } from "./server"

const denied = () =>
  new APIError("FORBIDDEN", {
    code: "PASSKEY_ENROLLMENT_DENIED",
    message: "This account cannot be registered with this request.",
  })
const sessionRequested = Schema.is(
  Schema.Struct({ createSession: Schema.Literal(true) })
)

function displayName(headers: Headers) {
  let name: string
  try {
    name = decodeURIComponent(headers.get("x-pi-enrollment-name") ?? "").trim()
  } catch {
    throw denied()
  }
  if (!name || name.length > 100) throw denied()
  return name
}

export type PasskeyEnrollment = NonNullable<ReturnType<typeof firstPasskey>>

/** Only this request gets the native plugin's sessionless registration mode.
 * Better Auth owns the signed challenge, expiry, consumption and WebAuthn proof. */
export function firstPasskey(
  request: Request,
  env: AuthEnv,
  checkSetup: () => Promise<boolean>
) {
  const { headers, method } = request
  const purpose = headers.get("x-pi-enrollment")
  const target = new URL(request.url)
  const app = new URL(env.APP_URL)
  const start =
    method === "GET" &&
    target.pathname === "/api/auth/passkey/generate-register-options"
  const verify =
    method === "POST" &&
    target.pathname === "/api/auth/passkey/verify-registration"
  const loopback =
    app.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname)
  if (
    (purpose !== "owner" && purpose !== "invitation") ||
    (!start && !verify) ||
    target.search ||
    (app.protocol !== "https:" && !loopback) ||
    target.origin !== app.origin ||
    ((verify || headers.has("origin")) &&
      headers.get("origin") !== app.origin) ||
    (headers.has("sec-fetch-site") &&
      headers.get("sec-fetch-site") !== "same-origin")
  )
    return

  const owner = purpose === "owner"
  const invitation = headers.get("x-family-invitation")
  const proof = headers.get("x-pi-invite-proof")
  const family = familyDirectory(env.DB, env.OWNER_EMAIL)
  const db = drizzle(env.DB)
  const authorize = async () => {
    const name = displayName(headers)
    const ownerEmail = env.OWNER_EMAIL.trim().toLowerCase()
    let email = ownerEmail
    if (owner) {
      if (
        invitation !== null ||
        proof !== null ||
        !email ||
        !(await checkSetup())
      )
        throw denied()
    } else {
      if (
        !invitation ||
        invitation.length > 200 ||
        !proof ||
        headers.has("x-setup-token")
      )
        throw denied()
      const current = await family.preview(invitation)
      if (!current || current.status !== "pending") throw denied()
      email = current.email.trim().toLowerCase()
      if (
        !email ||
        email === ownerEmail ||
        !(await verifyEnrollmentProof(
          env.BETTER_AUTH_SECRET,
          app.origin,
          invitation,
          email,
          proof
        )) ||
        !(await family.pending(invitation, email))
      )
        throw denied()
    }
    const existing = await db
      .select({ id: user.id })
      .from(user)
      .where(owner ? undefined : eq(lower(user.email), email))
      .limit(1)
      .get()
    if (existing) throw denied()
    return { email, name }
  }

  const resolveUser = async () => {
    const { email, name } = await authorize()
    // Only the server-resolved intent goes into the one-use challenge. Neither
    // token nor the invitation ID is persisted in clear text.
    const intent = JSON.stringify([
      app.origin,
      purpose,
      invitation,
      email,
      name,
    ])
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(intent)
    )
    return {
      id: btoa(String.fromCharCode(...new Uint8Array(digest))),
      name: email,
      displayName: name,
    }
  }

  let verifiedEmail: string | undefined
  const registration = {
    requireSession: false,
    resolveUser,
    afterVerification: async ({
      ctx,
      user: challenge,
      verification,
      clientData,
    }) => {
      const current = await resolveUser()
      if (
        current.id !== challenge.id ||
        current.name !== challenge.name ||
        current.displayName !== challenge.displayName ||
        !verification.verified ||
        !verification.registrationInfo?.userVerified ||
        (clientData.response.transports !== undefined &&
          !Schema.is(Schema.Array(Schema.String))(
            clientData.response.transports
          ))
      )
        throw denied()
      const credentialID = verification.registrationInfo.credential.id
      if (
        !credentialID ||
        clientData.id !== credentialID ||
        clientData.rawId !== credentialID ||
        (await ctx.context.adapter.findOne({
          model: "passkey",
          where: [{ field: "credentialID", value: credentialID }],
          select: ["id"],
        }))
      )
        throw denied()
      // Never link an existing account. If a subsequent D1 write fails after
      // creation, Better Auth's inbox-based password reset remains available.
      verifiedEmail = current.name
      const created = await ctx.context.internalAdapter.createUser(
        {
          email: current.name,
          name: current.displayName,
          emailVerified: !owner,
        },
        { method: "passkey" }
      )
      if (!created || created.email !== current.name) throw denied()
      return { userId: created.id }
    },
  } satisfies NonNullable<PasskeyOptions["registration"]>
  return {
    registration,
    allowsCreation: (email: string) => verify && verifiedEmail === email,
    async guard(ctx: GenericEndpointContext) {
      if (
        "/api/auth" + ctx.path !== target.pathname ||
        (await getSessionFromCtx(ctx, {
          disableCookieCache: true,
          disableRefresh: true,
        }))
      )
        throw denied()
      if (verify) {
        if (!sessionRequested(ctx.body)) throw denied()
        // Reject stale authority before accepting a device response. The
        // native post-verification callback resolves it again at creation.
        await authorize()
      }
    },
  }
}
