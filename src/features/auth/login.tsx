import { Link, useLocation } from "@tanstack/react-router"
import { Alert, AlertDescription } from "@workspace/ui/components/alert"
import { Button } from "@workspace/ui/components/button"
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldSeparator,
} from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { Redacted } from "effect"
import { KeyRound } from "lucide-react"

import { workspaceReturnPath } from "@/navigation/workspace"

import { useAuthEntry } from "./auth-entry"
import { AuthFrame } from "./auth-frame"
import { PasskeySignInButton, usePasskeySupport } from "./passkey-sign-in"
import { PasswordInput } from "./password-input"

export function Login({ sessionError }: { sessionError?: string }) {
  const { snapshot, send } = useAuthEntry(
    "login",
    "login",
    undefined,
    sessionError
  )
  const available = usePasskeySupport()
  const {
    kind,
    request,
    error = sessionError,
    notice,
    externalBusy,
  } = snapshot?.context ?? {}
  const mode = kind === "setup" || kind === "setup-passkey" ? kind : "login"
  const setup = mode !== "login"
  const pending = !snapshot || snapshot.matches("requesting") || !!externalBusy
  function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget))
    send({
      type: "SUBMIT",
      secret: Redacted.make(
        Object.fromEntries(
          Object.entries(values).map(([key, value]) => [key, String(value)])
        )
      ),
    })
  }
  return (
    <AuthFrame
      title={setup ? "Create your account" : "Welcome back"}
      description={
        setup
          ? "Create the owner account with your private setup key."
          : "Sign in to your private workspace."
      }
      footer={
        <EntryNavigation
          mode={mode}
          available={available}
          disabled={pending || available === null}
          change={(kind) => send({ type: "MODE", kind })}
        />
      }
    >
      {!setup && (
        <PasskeySignInButton
          available={available}
          disabled={pending}
          pending={request?.kind === "passkey"}
          onSignIn={() => send({ type: "SIGN_IN_WITH_PASSKEY" })}
        />
      )}
      {error && (
        <Alert role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <p
        role="status"
        className="text-sm text-muted-foreground"
        hidden={!notice}
      >
        {notice}
      </p>
      {!setup && available && (
        <FieldSeparator className="my-2">or use your password</FieldSeparator>
      )}
      <form key={setup ? "setup" : "login"} onSubmit={submit}>
        <EntryFields
          mode={mode}
          available={available}
          pending={pending}
          submitting={request?.kind === mode}
        />
      </form>
    </AuthFrame>
  )
}

const submitLabel = {
  login: "Sign in",
  setup: "Create owner account",
  "setup-passkey": "Create account with a passkey",
}
type EntryMode = keyof typeof submitLabel

function EntryNavigation({
  mode,
  available,
  disabled,
  change,
}: {
  mode: EntryMode
  available: boolean | null
  disabled: boolean
  change: (kind: EntryMode) => void
}) {
  const setup = mode !== "login"
  const enroll = mode === "setup-passkey"
  return (
    <>
      {setup && available && (
        <Button
          variant="outline"
          className="w-full"
          disabled={disabled}
          onClick={() => change(enroll ? "setup" : "setup-passkey")}
        >
          {enroll ? "Use a password instead" : "Use a passkey instead"}
        </Button>
      )}
      <Button
        variant="link"
        size="sm"
        disabled={disabled}
        onClick={() =>
          change(setup ? "login" : available ? "setup-passkey" : "setup")
        }
      >
        {setup ? "Back to sign in" : "First time? Set up your account"}
      </Button>
    </>
  )
}

function EntryFields({
  mode,
  available,
  pending,
  submitting,
}: {
  mode: EntryMode
  available: boolean | null
  pending: boolean
  submitting: boolean
}) {
  const setup = mode !== "login"
  const enroll = mode === "setup-passkey"
  const returnTo = useLocation({
    select: (location) => workspaceReturnPath(location.href),
  })
  return (
    <FieldGroup>
      {setup ? (
        <>
          <Field>
            <FieldLabel htmlFor="name">Your name</FieldLabel>
            <Input
              id="name"
              name="name"
              autoComplete="name"
              required
              maxLength={100}
              disabled={pending}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="setupToken">Setup key</FieldLabel>
            <Input
              id="setupToken"
              name="setupToken"
              type="password"
              autoComplete="off"
              required
              disabled={pending}
            />
            <FieldDescription>
              From your private deployment configuration.
            </FieldDescription>
          </Field>
        </>
      ) : (
        <Field>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            placeholder="you@example.com"
            required
            disabled={pending}
          />
        </Field>
      )}
      {setup && !available && (
        <FieldDescription>
          Passkeys aren’t supported here. Create a password to continue.
        </FieldDescription>
      )}
      {!enroll && (
        <Field>
          <div className="auth-entry-password-label">
            <FieldLabel htmlFor="password">Password</FieldLabel>
            {!setup && (
              <Link to="/forgot-password" search={{ returnTo }}>
                Forgot password?
              </Link>
            )}
          </div>
          <PasswordInput
            id="password"
            name="password"
            autoComplete={setup ? "new-password" : "current-password"}
            minLength={12}
            maxLength={128}
            required
            disabled={pending}
          />
        </Field>
      )}
      <Button
        type="submit"
        variant={!setup && available ? "outline" : "default"}
        disabled={pending}
        aria-busy={submitting}
      >
        {enroll && <KeyRound data-icon="inline-start" />}
        {submitting
          ? setup
            ? "Creating account…"
            : "Signing in…"
          : submitLabel[mode]}
      </Button>
    </FieldGroup>
  )
}
