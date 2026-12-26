import type { WorkerObservability } from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { ConfigProvider, Effect } from "effect"
import { expect, it, vi } from "vitest"

import "../stacks/resources/channels"
import "../stacks/resources/website"

type Input<A> = A | Effect.Effect<A, unknown, Alchemy.Stage>
type Settings = { observability: Input<WorkerObservability> }

// Capture the actual declarations without evaluating bindings or contacting a provider.
const workers = vi.hoisted(() => new Map<string, Input<Settings>>())
vi.mock("@alchemy.run/cloudflare", async (load) => {
  const cf = await load<typeof import("@alchemy.run/cloudflare")>()
  const capture = (id: string, props: Input<Settings>) => {
    workers.set(id, props)
    return id
  }
  return {
    ...cf,
    Worker: Object.assign(capture, { URL: cf.Worker.URL }),
    Website: { Vite: capture },
  }
})

const resolve = <A>(input: Input<A>) =>
  Effect.isEffect(input) ? input : Effect.succeed(input)

it.each(["production", "dev", "preview"])(
  "preserves the Worker observability matrix in %s",
  async (stage) => {
    const settings = await Effect.runPromise(
      Effect.forEach([...workers], ([id, input]) =>
        Effect.gen(function* () {
          const props = yield* resolve(input)
          return [id, yield* resolve(props.observability)] as const
        })
      ).pipe(
        Effect.provideService(Alchemy.Stage, stage),
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ OWNER_EMAIL: "owner@example.invalid" })
          )
        )
      )
    )
    const baseline = {
      enabled: true,
      headSamplingRate: 1,
      logs: {
        enabled: true,
        invocationLogs: true,
        headSamplingRate: 1,
        persist: true,
      },
      traces: { enabled: true, headSamplingRate: 1, persist: true },
    }
    const monitored =
      stage === "production"
        ? { ...baseline, issues: { enabled: true } }
        : baseline
    expect(Object.fromEntries(settings)).toStrictEqual({
      AgentWorkerDrizzleV1: monitored,
      Website: monitored,
      DocumentWorker: monitored,
      ExecutionWorker: monitored,
      TerminalWorkerSandboxV1: monitored,
      TerminalWorkerDrizzleV1: baseline,
      EmailWorker: { enabled: false },
      WhatsAppWorker: { enabled: false },
    })
  }
)
