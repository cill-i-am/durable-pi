import { expect, it } from "@effect/vitest"
import { Deferred, Effect, Exit, Scope } from "effect"
import { TestClock } from "effect/testing"

import { ExecutionStore } from "../src/execution/adapters/sqlite"
import { admitExecution } from "../src/execution/domain"
import { ExecutorUnavailable } from "../src/execution/executor"
import { makeExecutions } from "../src/execution/service"
import { database } from "./database"
import { sqliteFailure } from "./sqlite-fault"

const input = { id: "clock-run", code: "return 3", data: "null" }
const output = { result: "3", logs: "", error: null }

it.effect(
  "execution uses invocation Clock for admission and completion, retaining original replay timestamps",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const gate = yield* Deferred.make<void>()
        const ledger = new ExecutionStore(database())
        const execution = yield* makeExecutions(
          ledger,
          { run: () => Deferred.await(gate).pipe(Effect.as(output)) },
          () => Effect.sync(() => true)
        )
        yield* TestClock.setTime(20_000)
        const task = yield* execution.start(input)
        expect(task.run.createdAt).toBe(20_000)
        yield* TestClock.setTime(30_000)
        yield* Deferred.succeed(gate, undefined)
        const completed = yield* task.completion
        expect(completed.finishedAt).toBe(30_000)
        yield* TestClock.setTime(40_000)
        expect((yield* execution.start(input)).run).toEqual(completed)
      })
    )
)

it.effect(
  "replay precedes archive/capacity checks, while capacity and exact input identity remain enforced",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = new ExecutionStore(database())
        const admitted = yield* Effect.fromResult(
          admitExecution(
            input,
            undefined,
            { total: 0, running: 0 },
            true,
            false,
            100
          )
        )
        yield* ledger.atomic(() =>
          Effect.gen(function* () {
            for (let n = 0; n < 500; n++)
              yield* ledger.put({
                ...admitted.run,
                id: n === 0 ? input.id : `run-${n}`,
                status: "interrupted",
                finishedAt: 200,
                occupancy: { state: "free", ownerId: null },
              })
          })
        )
        let writable = false
        const invoke = () => Effect.die("replayed code must not execute")
        const execution = yield* makeExecutions(ledger, { run: invoke }, () =>
          Effect.sync(() => writable)
        )
        expect((yield* execution.run(input)).status).toBe("interrupted")
        expect(
          yield* execution.start({ ...input, data: "3" }).pipe(Effect.result)
        ).toMatchObject({
          _tag: "Failure",
          failure: { message: expect.stringContaining("different code") },
        })
        writable = true
        expect(
          yield* execution.start({ ...input, id: "new" }).pipe(Effect.result)
        ).toMatchObject({
          _tag: "Failure",
          failure: { message: expect.stringContaining("500-run") },
        })
        expect(Effect.runSync(ledger.counts())).toEqual({
          total: 500,
          running: 0,
        })
      })
    )
)

it.effect(
  "a native commit failure rolls admission back and dispatches no code",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const db = database()
        let failCommit = false,
          calls = 0
        const ledger = new ExecutionStore({
          ...db,
          transaction: (body) =>
            db.transaction(() =>
              body().pipe(
                Effect.flatMap((value) =>
                  failCommit
                    ? Effect.fail(sqliteFailure("native commit failed"))
                    : Effect.succeed(value)
                )
              )
            ),
        })
        const execution = yield* makeExecutions(
          ledger,
          {
            run: () =>
              Effect.sync(() => {
                calls++
                return output
              }),
          },
          () => Effect.sync(() => true)
        )
        failCommit = true
        expect(yield* execution.start(input).pipe(Effect.result)).toMatchObject(
          { _tag: "Failure", failure: { _tag: "ExecutionStorageError" } }
        )
        expect(Effect.runSync(ledger.get(input.id))).toBeUndefined()
        expect(calls).toBe(0)
        failCommit = false
        expect((yield* execution.run(input)).status).toBe("succeeded")
        expect(calls).toBe(1)
      })
    )
)

it.effect(
  "expected executor unavailability is a bounded saved failure without retry",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        let calls = 0
        const execution = yield* makeExecutions(
          new ExecutionStore(database()),
          {
            run: () => {
              calls++
              return Effect.fail(new ExecutorUnavailable())
            },
          },
          () => Effect.sync(() => true)
        )
        const saved = yield* execution.run(input)
        expect(saved.status).toBe("failed")
        expect(saved.output).toMatchObject({
          result: "",
          logs: "",
          error: expect.stringContaining("Inspect the code"),
        })
        expect(yield* execution.run(input)).toEqual(saved)
        expect(calls).toBe(1)
      })
    )
)

it.effect(
  "cancel joins failed teardown and retains its defect instead of returning an ordinary stopped receipt",
  () =>
    Effect.gen(function* () {
      const defect = new Error("cancel teardown")
      const entered = yield* Deferred.make<void>()
      const scope = yield* Scope.fork(yield* Effect.scope)
      const ledger = new ExecutionStore(database())
      const execution = yield* makeExecutions(
        ledger,
        {
          run: () =>
            Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.ensuring(Effect.die(defect))
            ),
        },
        () => Effect.sync(() => true)
      ).pipe(Scope.provide(scope))
      yield* execution.start(input)
      yield* Deferred.await(entered)
      const stopped = yield* execution.cancel(input.id).pipe(Effect.exit)
      const status = (yield* ledger.get(input.id))?.status
      const exit = yield* Scope.close(scope, Exit.void).pipe(Effect.exit)
      for (const result of [stopped, exit]) {
        const reasons = result._tag === "Failure" ? result.cause.reasons : []
        expect(reasons).toMatchObject([{ _tag: "Interrupt" }, { _tag: "Die" }])
        const failure = reasons[1]
        expect(failure?._tag === "Die" && failure.defect).toBe(defect)
      }
      expect(status).toBe("cancelled")
      expect(Effect.runSync(ledger.get(input.id))?.output).toBeNull()
    })
)

it.effect("an admitted stop before dispatch does not invoke the executor", () =>
  Effect.scoped(
    Effect.gen(function* () {
      let calls = 0
      const execution = yield* makeExecutions(
        new ExecutionStore(database()),
        {
          run: () =>
            Effect.sync(() => {
              calls++
              return output
            }),
        },
        () => Effect.sync(() => true)
      )
      const task = yield* execution.start(input)
      expect((yield* execution.cancel(input.id)).status).toBe("cancelled")
      expect((yield* task.completion).status).toBe("cancelled")
      expect(calls).toBe(0)
    })
  )
)

it.effect(
  "failed terminal commits preserve the uncertain intent and cannot redispatch code",
  () =>
    Effect.gen(function* () {
      const db = database()
      let failCommit = false,
        calls = 0
      const ledger = new ExecutionStore({
        ...db,
        transaction: (body) =>
          db.transaction(() =>
            body().pipe(
              Effect.flatMap((value) =>
                failCommit
                  ? Effect.fail(sqliteFailure("failed terminal commit"))
                  : Effect.succeed(value)
              )
            )
          ),
      })
      const scope = yield* Scope.fork(yield* Effect.scope)
      const execution = yield* makeExecutions(
        ledger,
        {
          run: () =>
            Effect.sync(() => {
              calls++
              failCommit = true
              return output
            }),
        },
        () => Effect.sync(() => true)
      ).pipe(Scope.provide(scope))
      const task = yield* execution.start(input)
      const failed = yield* task.completion.pipe(Effect.exit)
      const status = (yield* ledger.get(input.id))?.status
      const replay = yield* execution.start(input).pipe(Effect.result)
      const exit = yield* Scope.close(scope, Exit.void).pipe(Effect.exit)
      const failure = { _tag: "Fail", error: { _tag: "ExecutionStorageError" } }
      expect(Exit.isFailure(failed) && failed.cause.reasons).toMatchObject([
        failure,
        failure,
      ])
      expect(status).toBe("running")
      expect(replay).toMatchObject({
        _tag: "Failure",
        failure: { _tag: "ExecutionStorageError" },
      })
      expect(calls).toBe(1)
      const fatal = { _tag: "Die", defect: failure }
      expect(Exit.isFailure(exit) && exit.cause.reasons).toMatchObject([
        fatal,
        fatal,
      ])
    })
)
