import { createEffectLogic, setupEffect } from "@xstate/effect"
import { Effect, Exit, Redacted, Schema, type Scope } from "effect"
import { standardSchemaValidator } from "xstate/validation"

import { Secret, authMessage } from "./auth-contracts"

export const EntryKind = Schema.Literals([
  "login",
  "setup-passkey",
  "setup",
  "forgot",
  "reset",
  "totp",
  "backup",
  "passkey",
])
export type EntryKind = typeof EntryKind.Type
const Request = Schema.Struct({ kind: EntryKind, secret: Secret })
export type EntryRequest = typeof Request.Type
const Input = Schema.Struct({ kind: EntryKind, error: Schema.String })
const context = Schema.Struct({
  kind: EntryKind,
  request: Schema.NullOr(Request),
  error: Schema.String,
  notice: Schema.String,
  externalBusy: Schema.Boolean,
  failure: Schema.UndefinedOr(Schema.Unknown),
})
function request(state: typeof context.Type, input: EntryRequest) {
  return {
    target: "requesting" as const,
    context: {
      ...state,
      request: input,
      error: "",
      notice: "",
      failure: undefined,
    },
  }
}
export function authEntryMachine(work: {
  request: (input: EntryRequest) => Effect.Effect<void, unknown, Scope.Scope>
  completed: (input: EntryRequest) => Effect.Effect<void, unknown, Scope.Scope>
}) {
  return setupEffect({
    validator: standardSchemaValidator(),
    schemas: {
      input: Input,
      context,
      events: {
        SUBMIT: Schema.Struct({ secret: Secret }),
        SIGN_IN_WITH_PASSKEY: Schema.Struct({}),
        MODE: Schema.Struct({ kind: EntryKind }),
        RESET: Schema.Struct({}),
        BUSY: Schema.Struct({ busy: Schema.Boolean }),
      },
    },
    actors: {
      request: createEffectLogic(({ input }: { input: EntryRequest }) =>
        Effect.exit(
          work.request(input).pipe(Effect.andThen(work.completed(input)))
        )
      ),
    },
  }).createMachine({
    id: "auth-entry",
    initial: "form",
    context: ({ input }) => ({
      ...input,
      request: null,
      notice: "",
      externalBusy: false,
      failure: undefined,
    }),
    on: {
      BUSY: ({ context, event }) =>
        context.externalBusy === event.busy
          ? undefined
          : { context: { ...context, externalBusy: event.busy } },
    },
    states: {
      form: {
        on: {
          MODE: ({ context, event }) =>
            context.externalBusy
              ? undefined
              : {
                  context: {
                    ...context,
                    kind: event.kind,
                    error: "",
                    notice: "",
                    failure: undefined,
                  },
                },
          SIGN_IN_WITH_PASSKEY: ({ context }) => {
            if (context.kind !== "login" || context.externalBusy) return
            return request(context, {
              kind: "passkey",
              secret: Redacted.make({}),
            })
          },
          SUBMIT: ({ context, event }) => {
            if (context.externalBusy) return
            const input = Redacted.value(event.secret)
            if (
              context.kind === "setup-passkey" &&
              (!input.name?.trim() || !input.setupToken?.trim())
            )
              return {
                context: {
                  ...context,
                  error: "Enter your name and setup key.",
                },
              }
            if (context.kind === "reset" && input.password !== input.confirm)
              return {
                context: { ...context, error: "Your passwords don't match." },
              }
            return request(context, {
              kind: context.kind,
              secret: event.secret,
            })
          },
        },
      },
      requesting: {
        invoke: {
          src: "request",
          input: ({ context }) => context.request!,
          onDone: (args) => {
            const { context, event } = args
            if (Exit.isFailure(event.output)) {
              const problem = authMessage(
                event.output.cause,
                "Could not confirm the request. Please try again."
              )
              return {
                target:
                  context.kind === "reset" && problem.code === "INVALID_TOKEN"
                    ? "invalid"
                    : "form",
                context: {
                  ...context,
                  request: null,
                  error: problem.message,
                  failure: event.output.cause,
                },
              }
            }
            const setup =
              context.kind === "setup" || context.kind === "setup-passkey"
            return {
              target:
                setup || context.kind === "login" || context.kind === "passkey"
                  ? "form"
                  : "completed",
              context: {
                ...context,
                kind: setup ? "login" : context.kind,
                request: null,
                notice:
                  context.kind === "setup"
                    ? "Account created. Sign in with your owner email and password."
                    : "",
              },
            }
          },
        },
      },
      completed: {
        on: {
          RESET: ({ context }) => ({
            target: "form",
            context: { ...context, error: "", notice: "" },
          }),
        },
      },
      invalid: {},
    },
  })
}
