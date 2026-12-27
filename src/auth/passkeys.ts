import { passkey } from "@better-auth/passkey"
import type { GenericEndpointContext } from "better-auth"
import { APIError, getSessionFromCtx } from "better-auth/api"

import type { FamilyDirectory } from "../family/adapters/directory"
import type { PasskeyEnrollment } from "./passkey-enrollment"
import { guardPasskeyRemoval } from "./passkey-removal"

const registration = new Set([
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
])
const management = new Set([
  ...registration,
  "/passkey/list-user-passkeys",
  "/passkey/update-passkey",
  "/passkey/delete-passkey",
])

export function accountPasskeys(
  appUrl: string,
  enrollment?: PasskeyEnrollment
) {
  const origin = new URL(appUrl)
  return passkey({
    rpID: origin.hostname,
    rpName: "Pi",
    origin: origin.origin,
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
    registration: enrollment?.registration ?? { requireSession: true },
    ...(enrollment && {
      advanced: { webAuthnChallengeCookie: "pi-first-passkey" },
    }),
  })
}

/** Account management always uses the native session and freshness checks.
 * The first passkey has its own request-scoped registration authority. */
export async function guardPasskeyAuth(
  ctx: GenericEndpointContext,
  family: FamilyDirectory | undefined,
  agentPrincipal: boolean,
  enrollment?: PasskeyEnrollment
) {
  if (enrollment) {
    if (agentPrincipal || !ctx.request || !registration.has(ctx.path))
      throw new APIError("FORBIDDEN")
    return enrollment.guard(ctx)
  }
  if (!management.has(ctx.path)) return
  if (registration.has(ctx.path) && agentPrincipal && !ctx.request)
    throw new APIError("FORBIDDEN", {
      message: "Open Account security to add a passkey on your device.",
    })
  const session = await getSessionFromCtx(ctx, {
    disableCookieCache: true,
    disableRefresh: true,
  })
  if (!session)
    throw new APIError("UNAUTHORIZED", { message: "Sign in to continue." })
  await family?.bootstrap(session.user.id, session.user.email)
  if (!family || !(await family.access(session.user.id)))
    throw new APIError("FORBIDDEN", {
      message: "Your account does not have family access.",
    })
  if (ctx.path === "/passkey/delete-passkey")
    await guardPasskeyRemoval(ctx, session.user.id)
}
