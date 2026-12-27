import { symmetricDecodeJWT, symmetricEncodeJWT } from "better-auth/crypto"
import { Schema } from "effect"

export const INVITATION_SECONDS = 7 * 24 * 60 * 60
const purpose = "durable-pi:family-invitation-enrollment:v1"
const isProof = Schema.is(
  Schema.Struct({
    purpose: Schema.Literal(purpose),
    origin: Schema.NonEmptyString,
    invitationId: Schema.NonEmptyString,
    email: Schema.NonEmptyString,
    expiresAt: Schema.Int,
    iat: Schema.Int,
    exp: Schema.Int,
  })
)

function appOrigin(value: string) {
  try {
    const url = new URL(value)
    const loopback =
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    return url.protocol === "https:" || loopback ? url.origin : null
  } catch {
    return null
  }
}

export async function issueEnrollmentProof(
  secret: string,
  appUrl: string,
  invitationId: string,
  email: string,
  invitationExpiresAt: Date
) {
  const origin = appOrigin(appUrl)
  const now = Date.now()
  const expiresAt = Math.min(
    invitationExpiresAt.getTime(),
    now + INVITATION_SECONDS * 1000
  )
  const recipient = email.trim().toLowerCase()
  if (!secret || !origin || !invitationId || !recipient || !(expiresAt > now))
    throw new Error("Cannot issue an invitation enrollment proof.")

  return symmetricEncodeJWT(
    { purpose, origin, invitationId, email: recipient, expiresAt },
    secret,
    purpose,
    Math.ceil(expiresAt / 1000) - Math.floor(now / 1000)
  )
}

/** Inbox possession only. The caller must also check the live invitation. */
export async function verifyEnrollmentProof(
  secret: string,
  origin: string,
  invitationId: string,
  email: string,
  proof: string
): Promise<boolean> {
  if (!secret || !proof) return false
  const claims = await symmetricDecodeJWT<unknown>(
    proof,
    secret,
    purpose
  ).catch(() => null)
  const now = Date.now()
  return (
    isProof(claims) &&
    claims.origin === appOrigin(origin) &&
    claims.invitationId === invitationId &&
    claims.email === email.trim().toLowerCase() &&
    claims.iat * 1000 <= now &&
    now < claims.exp * 1000 &&
    // Resends can extend the same invitation. Keep the original deadline
    // exact, including within Better Auth's JWT clock tolerance.
    now < claims.expiresAt
  )
}
