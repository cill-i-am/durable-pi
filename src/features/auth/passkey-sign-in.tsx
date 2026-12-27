import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { Button } from "@workspace/ui/components/button"
import { Redacted } from "effect"
import { KeyRound } from "lucide-react"
import { useEffect, useState } from "react"

import { useAuthEntry } from "./auth-entry"
import { useAuthBusy } from "./auth-owner"
import { supportsPasskeys } from "./passkey-errors"
export {
  supportsPasskeys,
  passkeyError,
  passkeyErrorCode,
} from "./passkey-errors"

export function usePasskeySupport() {
  const [available, setAvailable] = useState<boolean | null>(null)
  useEffect(() => setAvailable(supportsPasskeys()), [])
  return available
}

export function PasskeySignIn({
  disabled = false,
  onBusyChange,
  onSignedIn,
}: {
  disabled?: boolean
  onBusyChange?: (busy: boolean) => void
  onSignedIn?: () => Promise<unknown>
}) {
  const available = usePasskeySupport()
  const auth = useAuthEntry("passkey", "passkey-sign-in", onSignedIn)
  const pending = auth.snapshot?.matches("requesting") ?? false
  const error = auth.snapshot?.context.error ?? ""
  const dispatch = auth.send
  useEffect(() => {
    dispatch({ type: "BUSY", busy: disabled || available !== true })
  }, [dispatch, disabled, available])
  useAuthBusy(pending, onBusyChange)
  return (
    <>
      <PasskeySignInButton
        available={available}
        disabled={!auth.actor || disabled}
        pending={pending}
        onSignIn={() =>
          auth.send({ type: "SUBMIT", secret: Redacted.make({}) })
        }
      />
      {error && (
        <Alert role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </>
  )
}

export function PasskeySignInButton({
  available,
  disabled,
  pending,
  onSignIn,
}: {
  available: boolean | null
  disabled: boolean
  pending: boolean
  onSignIn: () => void
}) {
  return (
    <div className="auth-entry-passkey">
      <Button
        type="button"
        variant={available === false ? "outline" : "default"}
        className="w-full"
        aria-busy={pending}
        disabled={disabled || pending || available !== true}
        onClick={onSignIn}
      >
        <KeyRound data-icon="inline-start" />
        {pending ? "Waiting for your device…" : "Sign in with a passkey"}
      </Button>
      {available === false && (
        <p className="text-center text-sm leading-5 text-muted-foreground">
          Passkeys aren’t supported here. Use your password to sign in.
        </p>
      )}
      <p
        role="status"
        className="text-sm text-muted-foreground"
        hidden={!pending}
      >
        {pending ? "Confirm sign-in on your device." : ""}
      </p>
    </div>
  )
}
