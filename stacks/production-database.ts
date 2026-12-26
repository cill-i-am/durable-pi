import { isDeepStrictEqual } from "node:util"

import { CloudflareEnvironment } from "@alchemy.run/cloudflare"
import { stampedMode } from "alchemy/ProviderMode"
import { Stack } from "alchemy/Stack"
import { State, type PersistedState } from "alchemy/State"
import { Effect, Option, Redacted, Schema } from "effect"

const database = Schema.Struct({
  accountId: Schema.String,
  databaseId: Schema.NonEmptyString,
  databaseName: Schema.NonEmptyString,
})
const website = Schema.Struct({
  accountId: Schema.String,
  workerName: Schema.NonEmptyString,
})
const metadata = Schema.Struct({
  success: Schema.Literal(true),
  result: Schema.Struct({ uuid: Schema.String, name: Schema.String }),
})
const settings = Schema.Struct({
  success: Schema.Literal(true),
  result: Schema.Struct({
    tags: Schema.Array(Schema.String),
    bindings: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        type: Schema.String,
        database_id: Schema.optional(Schema.NullOr(Schema.String)),
        id: Schema.optional(Schema.NullOr(Schema.String)),
      })
    ),
  }),
})

function previous(row: PersistedState | undefined, type: string): unknown {
  if (!row || row.kind === "action" || row.resourceType !== type) return
  // An interrupted update can resume against its last committed identity.
  if (
    row.status !== "updating" &&
    row.status !== "updated" &&
    row.status !== "created"
  )
    return
  const { attr } = row
  if (!attr || stampedMode(row) !== "live") return
  // Apply checkpoints the same output on both sides of an update. The
  // planner diffs the current props and reconcile also uses the previous ones.
  if (row.status === "updating" && !isDeepStrictEqual(attr, row.old.attr))
    return
  // The pinned provider would replace a database if its jurisdiction changed.
  if (
    type === "Cloudflare.D1Database" &&
    [row.props, row.status === "updating" ? row.old.props : row.props].some(
      (props) =>
        (attr.jurisdiction ?? props.jurisdiction ?? "default") !== "default"
    )
  )
    return
  return attr
}

const stop = Effect.die(
  new Error(
    "Cannot verify the existing production auth database. Check the stage, state and live bindings."
  )
)

// CI updates an existing service. Never bootstrap a new identity on missing state.
export const checkProductionDatabase = Effect.gen(function* () {
  const { name: stack, stage } = yield* Stack
  if (stack !== "durable-pi" || stage !== "production") return yield* stop
  const service = yield* Effect.serviceOption(State)
  if (Option.isNone(service)) return yield* stop
  const state = yield* service.value
  if (state.id !== "cloudflare-http") return yield* stop
  const read = (fqn: string) =>
    state.get({ stack, stage, fqn }).pipe(Effect.orDie)
  const db = previous(yield* read("AuthDatabase"), "Cloudflare.D1Database")
  const site = previous(yield* read("Website"), "Cloudflare.Worker")
  const credentials = yield* yield* CloudflareEnvironment
  const { accountId } = credentials
  if (
    !Schema.is(database)(db) ||
    !Schema.is(website)(site) ||
    credentials.type !== "apiToken" ||
    !accountId ||
    accountId !== process.env.CLOUDFLARE_ACCOUNT_ID ||
    db.accountId !== accountId ||
    site.accountId !== accountId
  )
    return yield* stop

  const token = credentials.apiToken
  const get = (path: string) =>
    Effect.tryPromise({
      try: async (signal): Promise<unknown> => {
        const response = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${accountId}/${path}`,
          {
            headers: { authorization: `Bearer ${Redacted.value(token)}` },
            redirect: "error",
            signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
          }
        )
        if (!response.ok) return
        return response.json()
      },
      catch: () => "Cloudflare identity check failed",
    }).pipe(Effect.orDie)
  const { databaseId, databaseName } = db
  const live = yield* get(`d1/database/${encodeURIComponent(databaseId)}`)
  if (
    !Schema.is(metadata)(live) ||
    live.result.uuid !== databaseId ||
    live.result.name !== databaseName
  )
    return yield* stop
  const response = yield* get(
    `workers/scripts/${encodeURIComponent(site.workerName)}/settings`
  )
  if (!matchesSite(response, databaseId)) return yield* stop
})

function matchesSite(response: unknown, databaseId: string) {
  if (!Schema.is(settings)(response)) return false
  const { tags, bindings } = response.result
  const owns = (key: string, value: string) => {
    const prefix = `alchemy:${key}:`
    const claims = tags.filter((tag) => tag.startsWith(prefix))
    return claims.length === 1 && claims[0] === prefix + value
  }
  const matches = bindings.filter((b) => b.name === "DB")
  const binding = matches[0]
  return (
    owns("stack", "durable-pi") &&
    owns("stage", "production") &&
    owns("id", "Website") &&
    matches.length === 1 &&
    binding?.type === "d1" &&
    (binding.database_id ?? binding.id) === databaseId &&
    (binding.id == null || binding.id === databaseId)
  )
}
