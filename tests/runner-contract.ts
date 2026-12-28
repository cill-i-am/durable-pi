import { AsyncLocalStorage } from "node:async_hooks"

import type { LifecycleJob, LifecycleJobPushOptions } from "agents/lifecycle"
import { Cause, Context, Effect } from "effect"
import { expect, it, type Mock } from "vitest"

import type { CommunicationRunner } from "../src/communication/adapters/lifecycle"
import type { ConversationRunner } from "../src/conversations/adapters/lifecycle"
import type { WorkspaceRunner } from "../src/workspace/adapters/lifecycle"

type JobRunner = CommunicationRunner<unknown> | ConversationRunner<unknown>

type HeldFixture = {
  runner: JobRunner | WorkspaceRunner<unknown>
  pump: () => LifecycleJob
  step: { mockImplementationOnce: (work: () => Promise<undefined>) => unknown }
  restore: Mock<() => Effect.Effect<void, unknown>>
  get: Mock<(id: string) => LifecycleJob | undefined>
}

type JobFixture = HeldFixture & {
  runner: JobRunner
  jobs: Map<string, LifecycleJob>
  committed: readonly unknown[]
  push: Mock<(options: LifecycleJobPushOptions) => Promise<LifecycleJob>>
  reschedule: Mock<(id: string, time: number) => Promise<boolean>>
  nextWake: Mock<() => Effect.Effect<number | undefined>>
  holdTransaction: () => {
    entered: () => Promise<void>
    release: () => Promise<boolean>
  }
  setPending: (pending: boolean) => void
  advanceRevision: () => void
  failPersistence: () => void
}

export function barrier<A>() {
  let resolve!: (value: A) => void, reject!: (reason: unknown) => void
  const promise = new Promise<A>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

export function heldWorkTests(
  fixture: () => HeldFixture,
  PrearmReason: Context.Key<unknown, string>
) {
  for (const mode of ["step", "restore", "storage"] as const)
    it.each([false, true])(
      `joins held ${mode} and preserves annotated native Causes (defect %s)`,
      async (defect) => {
        const f = fixture(),
          started = barrier<void>(),
          held = barrier<void>()
        const annotation = Context.make(PrearmReason, "original")
        const failure = Cause.fromReasons([
          Cause.makeFailReason(new Error("checked native failure")).annotate(
            annotation
          ),
          ...(defect
            ? [
                Cause.makeDieReason(
                  new Error("native cleanup defect")
                ).annotate(annotation),
              ]
            : []),
          Cause.makeInterruptReason(715).annotate(annotation),
        ])
        const work = async () => {
          started.resolve()
          await held.promise
        }
        let accepted: Promise<unknown>
        if (mode === "step") {
          await f.runner.wake()
          f.step.mockImplementationOnce(async () => {
            await work()
            return undefined
          })
          accepted = f.runner.onJob({ job: f.pump(), attempt: 1 })
        } else {
          const effect = Effect.gen(function* () {
            started.resolve()
            yield* Effect.promise(() =>
              held.promise.then(
                () => undefined,
                () => undefined
              )
            )
            return yield* Effect.failCause(failure)
          })
          if (mode === "restore") f.restore.mockReturnValueOnce(effect)
          else f.runner.host.nextWake = () => effect.pipe(Effect.as(undefined))
          accepted = f.runner.reconcile()
        }
        const observed = accepted.catch((error: unknown) => error)
        await started.promise
        let disposed = false
        const disposal = f.runner
          .dispose()
          .catch((error: unknown) => error)
          .finally(() => {
            disposed = true
          })
        await expect(f.runner.armDiscovery()).rejects.toThrow("stopped")
        expect(disposed).toBe(false)
        const reads = f.get.mock.calls.length
        await f.runner.wake()
        await f.runner.reconcile()
        await f.runner.onJob({ job: {} as LifecycleJob, attempt: 1 })
        await f.runner.onJobError(
          { job: {} as LifecycleJob, attempt: 3 },
          "late"
        )
        expect(f.get).toHaveBeenCalledTimes(reads)
        held.reject(failure)
        for (const result of await Promise.all([observed, disposal])) {
          expect(Cause.isCause(result)).toBe(true)
          if (!Cause.isCause(result)) throw new Error("Expected a native Cause")
          for (const reason of failure.reasons) {
            const observed = result.reasons.find(
              (candidate) => candidate._tag === reason._tag
            )
            expect(observed?._tag).toBe(reason._tag)
            for (const [key, value] of reason.annotations)
              expect(observed?.annotations.get(key)).toBe(value)
            if (reason._tag === "Fail" && observed?._tag === "Fail")
              expect(observed.error).toBe(reason.error)
            if (reason._tag === "Die" && observed?._tag === "Die")
              expect(observed.defect).toBe(reason.defect)
            if (reason._tag === "Interrupt" && observed?._tag === "Interrupt")
              expect(observed.fiberId).toBe(reason.fiberId)
          }
        }
      }
    )
}

export function jobOwnershipTests<F extends JobFixture>(
  fixture: () => F,
  failedPass: (f: F) => Promise<LifecycleJob>
) {
  it("does not dispatch a stale queued callback over a newer pump token", async () => {
    const f = fixture()
    await f.runner.wake()
    const old = f.pump()
    f.jobs.delete(old.id)
    await f.runner.wake()
    const newer = f.pump()
    expect(await f.runner.onJob({ job: old, attempt: 1 })).toEqual({
      rescheduleAt: newer.time,
    })
    expect(f.step).not.toHaveBeenCalled()
  })

  it("exhausts the original root even when an unrelated later admission prearms", async () => {
    const f = fixture()
    await f.runner.wake()
    const job = await failedPass(f)
    const held = f.holdTransaction()
    const work = f.runner.onJobError({ job, attempt: 3 }, "failed")
    await held.entered()
    await f.runner.armDiscovery()
    await held.release()
    await work
    expect(f.committed).toHaveLength(1)
  })

  it("rejects an old failure after a newer Stop revision and retains that Stop wake", async () => {
    const f = fixture()
    await f.runner.wake()
    const job = await failedPass(f)
    const held = f.holdTransaction()
    const work = f.runner.onJobError({ job, attempt: 3 }, "failed")
    await held.entered()
    f.advanceRevision()
    await held.release()
    expect(await work).toEqual({ rescheduleAt: expect.any(Number) })
    expect(f.committed).toEqual([])
  })

  it("does not renew exhausted work when its failure cannot be persisted", async () => {
    const f = fixture()
    await f.runner.wake()
    const job = await failedPass(f)
    f.setPending(true)
    f.failPersistence()
    expect(
      await f.runner.onJobError({ job, attempt: 3 }, "failed")
    ).toBeUndefined()
    expect(f.committed).toEqual([])
    expect(f.nextWake).not.toHaveBeenCalled()
  })

  it("restores cold owners once even when reconciliation is requested repeatedly", async () => {
    const f = fixture()
    f.setPending(true)
    await Promise.all([f.runner.reconcile(), f.runner.reconcile()])
    await f.runner.reconcile()
    expect(f.restore).toHaveBeenCalledTimes(1)
    expect(f.push).toHaveBeenCalledTimes(1)
    expect(f.pump()).toBeDefined()
  })

  it("rearms existing queue intent without replacing its retry identity", async () => {
    const f = fixture()
    await f.runner.wake()
    const job = f.pump()
    await f.runner.reconcile()
    expect(f.pump()).toBe(job)
    expect(f.push).toHaveBeenCalledTimes(1)
    expect(f.reschedule).not.toHaveBeenCalled()
  })
}

export function runnerShutdownTests<F extends JobFixture>(
  fixture: () => F,
  failedPass: (f: F) => Promise<LifecycleJob>
) {
  it("coalesces failed restoration and retries only for a fresh caller", async () => {
    const f = fixture(),
      started = barrier<void>(),
      held = barrier<void>()
    const failure = Cause.fail(new Error("restore unavailable"))
    f.restore.mockReturnValueOnce(
      Effect.gen(function* () {
        started.resolve()
        yield* Effect.promise(() =>
          held.promise.then(
            () => undefined,
            () => undefined
          )
        )
        return yield* Effect.failCause(failure)
      })
    )
    const first = f.runner.reconcile().catch((error: unknown) => error)
    await started.promise
    const second = f.runner.reconcile().catch((error: unknown) => error)
    held.reject(failure)
    for (const result of await Promise.all([first, second])) {
      expect(Cause.isCause(result)).toBe(true)
      if (!Cause.isCause(result))
        throw new Error("Expected restoration failure")
      expect(result.reasons).toHaveLength(1)
      const observed = result.reasons[0],
        original = failure.reasons[0]
      expect(observed?._tag).toBe("Fail")
      if (observed?._tag === "Fail" && original?._tag === "Fail")
        expect(observed.error).toBe(original.error)
    }
    expect(f.restore).toHaveBeenCalledTimes(1)
    await f.runner.reconcile()
    await f.runner.reconcile()
    expect(f.restore).toHaveBeenCalledTimes(2)
  })

  it("starts restoration in the native caller's context", async () => {
    const f = fixture(),
      context = new AsyncLocalStorage<string>()
    let observed: string | undefined
    f.restore.mockImplementation(() =>
      Effect.sync(() => {
        observed = context.getStore()
      })
    )
    await context.run("startup", () => f.runner.reconcile())
    expect(observed).toBe("startup")
  })

  it("joins a held queue write, refuses its late lease and releases queued wake callers on close", async () => {
    const f = fixture(),
      entered = barrier<void>(),
      held = barrier<void>()
    const push = f.push.getMockImplementation()!
    f.push.mockImplementationOnce(async (options) => {
      entered.resolve()
      await held.promise
      return push(options)
    })
    const armed = f.runner.armDiscovery().catch((error: unknown) => error)
    await entered.promise
    const wake = f.runner.wake()
    let disposed = false
    const disposal = f.runner.dispose().finally(() => {
      disposed = true
    })
    await wake
    expect(disposed).toBe(false)
    expect(f.push).toHaveBeenCalledTimes(1)
    held.resolve()
    expect(await armed).toBeInstanceOf(Error)
    await disposal
    expect(f.step).not.toHaveBeenCalled()
  })

  it("defers callback admission while an accepted wake is updating the SDK job", async () => {
    const f = fixture(),
      entered = barrier<void>(),
      held = barrier<void>()
    await f.runner.wake()
    const job = f.pump(),
      reschedule = f.reschedule.getMockImplementation()!
    f.reschedule.mockImplementationOnce(async (...args) => {
      entered.resolve()
      await held.promise
      return reschedule(...args)
    })
    const wake = f.runner.wake()
    await entered.promise
    try {
      expect(await f.runner.onJob({ job, attempt: 1 })).toEqual({
        rescheduleAt: expect.any(Number),
      })
      expect(f.step).not.toHaveBeenCalled()
    } finally {
      held.resolve()
      await wake
    }
  })

  it("does not let a copied SDK callback exhaust the original failed receipt", async () => {
    const f = fixture()
    await f.runner.wake()
    const job = await failedPass(f)
    await f.runner.onJobError({ job: { ...job }, attempt: 3 }, "copied")
    expect(f.committed).toEqual([])
    await f.runner.onJobError({ job, attempt: 3 }, "original")
    expect(f.committed).toHaveLength(1)
  })

  it.each([false, true])(
    "retains failed exhaustion settlement during shutdown (defect %s)",
    async (defect) => {
      const f = fixture(),
        entered = barrier<void>(),
        held = barrier<void>()
      await f.runner.wake()
      const job = await failedPass(f)
      const checked = new Error("exhaustion storage failed"),
        died = new Error("exhaustion finalizer")
      const failure = Cause.fromReasons([
        Cause.makeFailReason(checked),
        ...(defect ? [Cause.makeDieReason(died)] : []),
        Cause.makeInterruptReason(631),
      ])
      f.runner.host.exhaust = () =>
        Effect.gen(function* () {
          entered.resolve()
          yield* Effect.promise(() => held.promise)
          return yield* Effect.failCause(failure)
        })
      const exhausted = f.runner
        .onJobError({ job, attempt: 3 }, "native failure")
        .catch((error: unknown) => error)
      await entered.promise
      let done = false
      const closing = f.runner
        .dispose()
        .catch((error: unknown) => error)
        .finally(() => {
          done = true
        })
      await expect(f.runner.armDiscovery()).rejects.toThrow("stopped")
      expect(done).toBe(false)
      held.resolve()
      for (const result of await Promise.all([exhausted, closing])) {
        expect(Cause.isCause(result)).toBe(true)
        if (!Cause.isCause(result))
          throw new Error("Expected joined exhaustion failure")
        expect(
          result.reasons.some(
            (reason) => reason._tag === "Fail" && reason.error === checked
          )
        ).toBe(true)
        expect(
          result.reasons.some(
            (reason) => reason._tag === "Die" && reason.defect === died
          )
        ).toBe(defect)
        expect(
          result.reasons.some(
            (reason) => reason._tag === "Interrupt" && reason.fiberId === 631
          )
        ).toBe(true)
      }
    }
  )
}
