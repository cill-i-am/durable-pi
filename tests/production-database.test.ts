import { CloudflareEnvironment, Providers } from "@alchemy.run/cloudflare"
import { resolveUpstream } from "alchemy/Output"
import { collection } from "alchemy/Provider"
import { Stack } from "alchemy/Stack"
import { Stage } from "alchemy/Stage"
import { InMemoryService, State, type ResourceState } from "alchemy/State"
import { Effect, Redacted } from "effect"
import { afterEach, expect, it, vi } from "vitest"

import { checkProductionDatabase } from "../stacks/production-database"
import { EmailWorker, WhatsAppWorker } from "../stacks/resources/channels"
import { Website } from "../stacks/resources/website"

const stack = (stage = "production") =>
  Stack.of({
    name: "durable-pi",
    stage,
    resources: {},
    bindings: {},
    actions: {},
  })
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it("keeps all four Workers dependent on the whole existing D1 resource during in-place updates", async () => {
  vi.stubEnv("OWNER_EMAIL", "owner@example.invalid")
  vi.stubEnv("BETTER_AUTH_SECRET", "fixture")
  vi.stubEnv("SETUP_TOKEN", "fixture")
  const spec = stack()
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* Website
      yield* EmailWorker
      yield* WhatsAppWorker
    }).pipe(
      Effect.provideService(Stack, spec),
      Effect.provideService(Stage, spec.stage),
      Effect.provideServiceEffect(Providers, collection([])),
      Effect.scoped
    )
  )
  expect(spec.resources.AuthDatabase?.Props).toEqual({
    migrations: "./migrations/auth",
  })
  for (const id of [
    "Website",
    "AgentWorkerDrizzleV1",
    "EmailWorker",
    "WhatsAppWorker",
  ]) {
    // When the ID stays stable, the binding alone can resolve to a literal.
    expect(resolveUpstream(spec.resources[id]?.Props), id).toHaveProperty(
      "AuthDatabase"
    )
  }
})

const accountId = "fixture"
const stored = (
  fqn: string,
  resourceType: string,
  attr: Record<string, string>
): ResourceState => ({
  fqn,
  resourceType,
  attr,
  namespace: undefined,
  logicalId: fqn,
  instanceId: "instance",
  providerVersion: 1,
  status: "updated",
  props: {},
  downstream: [],
  bindings: [],
})
const db = stored("AuthDatabase", "Cloudflare.D1Database", {
  accountId,
  databaseName: "auth",
  databaseId: "existing",
})
const site = stored("Website", "Cloudflare.Worker", {
  accountId,
  workerName: "site",
})
const binding = { type: "d1", name: "DB", database_id: "existing" }
const tags = [
  "alchemy:stack:durable-pi",
  "alchemy:stage:production",
  "alchemy:id:Website",
]

async function check({
  stage = "production",
  store = "cloudflare-http",
  records = [db, site],
  account = accountId,
  uuid = "existing",
  bindings = [binding],
  labels = tags,
} = {}) {
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", accountId)
  const rows = Object.fromEntries(records.map((row) => [row.fqn, row]))
  const memory = InMemoryService({ "durable-pi": { production: rows } })
  const read = vi.fn(async (url: string, options: RequestInit) => {
    expect(options.method ?? "GET").toBe("GET")
    const root = "https://api.cloudflare.com/client/v4/accounts/fixture/"
    if (url === root + "d1/database/existing")
      return Response.json({ success: true, result: { uuid, name: "auth" } })
    if (url === root + "workers/scripts/site/settings")
      return Response.json({
        success: true,
        result: { tags: labels, bindings },
      })
    throw new Error("unexpected request")
  })
  vi.stubGlobal("fetch", read)
  await Effect.runPromise(
    checkProductionDatabase.pipe(
      Effect.provideService(Stack, stack(stage)),
      Effect.provideService(
        State,
        Effect.map(memory, (s) => ({ ...s, id: store }))
      ),
      Effect.provideService(
        CloudflareEnvironment,
        Effect.succeed({
          type: "apiToken",
          apiToken: Redacted.make("fixture"),
          accountId: account,
          source: { type: "env" },
        })
      )
    )
  )
  return read.mock.calls.length
}

it("checks existing state against D1 and the live production website binding before deploying", async () => {
  expect(await check()).toBe(2)
  const current = { accountId, databaseName: "auth", databaseId: "existing" }
  const interrupted: ResourceState = {
    ...db,
    status: "updating",
    props: {},
    attr: current,
    old: { bindings: [], props: {}, attr: current },
  }
  expect(await check({ records: [site, interrupted] })).toBe(2)
  for (const input of [
    { stage: "preview" },
    { store: "local" },
    { records: [] },
    { records: [site] },
    { records: [db] },
    { records: [site, { ...interrupted, attr: undefined }] },
    {
      records: [
        site,
        { ...interrupted, attr: { ...current, databaseId: "other" } },
      ],
    },
    { records: [site, { ...interrupted, props: { jurisdiction: "eu" } }] },
    { records: [site, { ...db, providerMode: "local" as const }] },
    { records: [site, { ...db, props: { jurisdiction: "eu" } }] },
    {
      records: [
        site,
        stored("AuthDatabase", "Cloudflare.D1Database", {
          accountId,
          databaseId: "existing",
          databaseName: "auth",
          jurisdiction: "eu",
        }),
      ],
    },
    {
      records: [
        site,
        stored("AuthDatabase", "Cloudflare.D1Database", {
          accountId: "other",
          databaseId: "existing",
          databaseName: "auth",
        }),
      ],
    },
    { account: "other" },
    { uuid: "other" },
    { bindings: [{ ...binding, database_id: "other" }] },
    { bindings: [binding, binding] },
    { labels: [] },
    { labels: [...tags, "alchemy:stage:dev"] },
  ])
    await expect(check(input)).rejects.toThrow("Cannot verify")
})
