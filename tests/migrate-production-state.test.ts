import * as Effect from "effect/Effect"
import { afterEach, expect, it, vi } from "vitest"

const argv = process.argv
const target = { stack: "durable-pi", stage: "production" }
const output = { endpoint: "synthetic.invalid" }
const resource = { id: "synthetic" }
const remote = {
  list: () => Effect.succeed([]),
  get: vi.fn(),
  set: vi.fn(() => Effect.void),
  getOutput: vi.fn(),
  setOutput: vi.fn(() => Effect.void),
}
vi.mock("node:fs/promises", () => ({
  readFile: async () =>
    JSON.stringify({
      accountId: "synthetic",
      url: "https://state.invalid",
      authToken: "synthetic",
    }),
}))
vi.mock("alchemy/State/LocalState", () => ({
  makeLocalState: () =>
    Effect.succeed({
      list: () => Effect.succeed(["worker"]),
      get: () => Effect.succeed(resource),
      getOutput: () => Effect.succeed(output),
    }),
}))
vi.mock("alchemy/State/HttpStateStore", () => ({
  makeHttpStateStore: () => Effect.succeed(remote),
}))

afterEach(() => {
  process.argv = argv
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.resetModules()
})

function fixture(readback: unknown, account = "synthetic") {
  process.argv = ["node", "migration", "synthetic.json", "--apply"]
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", account)
  remote.get
    .mockReturnValueOnce(Effect.succeed(undefined))
    .mockReturnValue(Effect.succeed(resource))
  remote.getOutput
    .mockReturnValueOnce(Effect.succeed(undefined))
    .mockReturnValue(Effect.succeed(readback))
  return vi.spyOn(console, "log").mockImplementation(() => {})
}

it.each([undefined, { endpoint: "wrong.invalid" }])(
  "rejects a dropped or altered output write (%j)",
  async (readback) => {
    const log = fixture(readback)
    await expect(import("../scripts/migrate-production-state")).rejects.toThrow(
      "Migration verification failed: stack output"
    )
    expect(remote.setOutput).toHaveBeenCalledWith({ ...target, value: output })
    expect(log).not.toHaveBeenCalled()
  }
)

it("accepts matching output and resource readbacks", async () => {
  const log = fixture({ ...output })
  await import("../scripts/migrate-production-state")
  expect(remote.getOutput).toHaveBeenNthCalledWith(2, target)
  expect(remote.get).toHaveBeenCalledTimes(2)
  expect(log).toHaveBeenCalledWith(
    expect.stringContaining("Migrated and verified")
  )
})

it("refuses a mismatched account before writing", async () => {
  fixture(output, "wrong")
  await expect(import("../scripts/migrate-production-state")).rejects.toThrow(
    "expected Cloudflare account"
  )
  expect(remote.set).not.toHaveBeenCalled()
  expect(remote.setOutput).not.toHaveBeenCalled()
})

it("keeps a dry run read-only", async () => {
  const log = fixture(undefined)
  process.argv.pop()
  await import("../scripts/migrate-production-state")
  expect(remote.getOutput).toHaveBeenCalledTimes(1)
  expect(remote.set).not.toHaveBeenCalled()
  expect(remote.setOutput).not.toHaveBeenCalled()
  expect(log).toHaveBeenCalledWith(expect.stringContaining("Ready to migrate"))
})
