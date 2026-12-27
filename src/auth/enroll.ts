import { passkeyClient } from "@better-auth/passkey/client"
import { createAuthClient } from "better-auth/client"

import { authClient, authFetch } from "./client"

type Enrollment =
  | { kind: "owner"; name: string; setupToken: string }
  | { kind: "invitation"; name: string; invitationId: string; proof: string }

// The pinned plugin only forwards per-call fetchOptions to verification.
// Scope both requests to this ceremony so proofs never enter the options URL
// or a later request from the shared client.
export async function enrollPasskey(input: Enrollment, signal: AbortSignal) {
  const origin = window.location.origin
  const client = createAuthClient({
    baseURL: origin,
    plugins: [passkeyClient()],
    disableDefaultFetchPlugins: true,
    fetchOptions: {
      customFetchImpl: (resource, init) => {
        signal.throwIfAborted()
        const request = new Request(resource, init)
        const url = new URL(request.url)
        if (
          url.origin !== origin ||
          !(
            (request.method === "GET" &&
              url.pathname === "/api/auth/passkey/generate-register-options") ||
            (request.method === "POST" &&
              url.pathname === "/api/auth/passkey/verify-registration")
          )
        )
          throw new Error("Unexpected passkey request.")
        const headers = new Headers(request.headers)
        headers.set("x-pi-enrollment", input.kind)
        headers.set(
          "x-pi-enrollment-name",
          encodeURIComponent(input.name.trim())
        )
        if (input.kind === "owner")
          headers.set("x-setup-token", input.setupToken)
        else {
          headers.set("x-family-invitation", input.invitationId)
          headers.set("x-pi-invite-proof", input.proof)
        }
        return authFetch(request, {
          headers,
          redirect: "error",
          cache: "no-store",
          mode: "same-origin",
          signal: AbortSignal.any([
            signal,
            request.signal,
            AbortSignal.timeout(30_000),
          ]),
        })
      },
    },
  })
  // Never surface a transport exception containing request metadata.
  const result = await client.passkey
    .addPasskey({ createSession: true })
    .catch(() => null)
  signal.throwIfAborted()
  if (
    !result?.data?.session ||
    result.data.user?.id !== result.data.session.userId
  ) {
    if (result?.error?.status === 429)
      throw new Error("Too many attempts. Please wait a minute and try again.")
    if (result?.error?.status === 403)
      throw new Error(
        input.kind === "owner"
          ? "Check your setup key. If you already have an account, sign in."
          : "Use the latest invitation email or sign in to your existing account."
      )
    throw new Error(
      "Couldn’t confirm your passkey. Try again or sign in if you already have an account."
    )
  }
  authClient.$store.notify("$sessionSignal")
}
