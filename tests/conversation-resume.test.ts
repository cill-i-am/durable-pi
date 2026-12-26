import { EventType } from "@tanstack/ai/client"
import { Effect } from "effect"
import { afterEach, expect, it, vi } from "vitest"

import {
  ConversationCheckpoint,
  conversationEvents,
} from "../src/conversations/adapters/events"
import type { ChatState } from "../src/conversations/contracts"
import { conversationConnection } from "../src/features/conversation/connection"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it("forwards only an acknowledged cursor on reconnect and stops on fresh authorization denial", async () => {
  // Keep the official actor mailbox on its native setImmediate scheduler.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const timers = vi.spyOn(globalThis, "setTimeout")
  const cursor = crypto.randomUUID(),
    urls: string[] = []
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(url)
    if (urls.length > 1) return new Response("Unauthorized", { status: 401 })
    return new Response(
      `data: ${JSON.stringify({ type: "CUSTOM", name: "durable-pi.cursor", value: cursor })}\n\n`,
      { headers: { "content-type": "text/event-stream" } }
    )
  })
  const controller = new AbortController()
  const stream = conversationConnection("home")
    .subscribe(controller.signal)
    [Symbol.asyncIterator]()
  expect((await stream.next()).value).toMatchObject({
    name: "durable-pi.connection",
  })
  expect((await stream.next()).value).toMatchObject({
    name: "durable-pi.cursor",
    value: cursor,
  })
  const denied = expect(stream.next()).rejects.toMatchObject({ status: 401 })
  // The cursor acknowledgement and native reader cleanup precede backoff.
  await vi.waitFor(() =>
    expect(timers.mock.calls.some(([, delay]) => delay === 250)).toBe(true)
  )
  await vi.advanceTimersByTimeAsync(250)
  timers.mockRestore()
  await denied
  expect(
    new URL(urls[0]!, "https://app.internal").searchParams.has("after")
  ).toBe(false)
  expect(
    new URL(urls[1]!, "https://app.internal").searchParams.get("after")
  ).toBe(cursor)
  expect(urls).toHaveLength(2)
  // A new view or explicit reload receives a fresh transport, not this cursor.
  await expect(
    conversationConnection("home")
      .subscribe(controller.signal)
      [Symbol.asyncIterator]()
      .next()
  ).rejects.toMatchObject({ status: 401 })
  expect(
    new URL(urls[2]!, "https://app.internal").searchParams.has("after")
  ).toBe(false)
})

const state: ChatState = {
  model: "test",
  connected: true,
  memory: { messages: 20, summaries: 0, ready: true, notes: [] },
  turns: Array.from({ length: 20 }, (_, index) => ({
    id: `turn-${index}`,
    text: `Question ${index}`,
    answer: "Synthetic response. ".repeat(200),
    status: "done",
    error: null,
    created_at: "today",
  })),
}
function open(
  checkpoint: ConversationCheckpoint,
  after: string | null,
  current = state
) {
  return conversationEvents(
    {
      snapshot: () => Effect.succeed(current),
      activeSession: () => Effect.succeed(undefined),
      watch: async () => {
        throw new Error("unexpected watch")
      },
      subscribe: () => () => {},
    },
    new AbortController().signal,
    true,
    Effect.runPromiseExit,
    { checkpoint, after }
  ).body!.getReader()
}
async function read(reader: ReturnType<typeof open>) {
  const chunk = await reader.read()
  if (chunk.done) throw new Error("Stream ended before its checkpoint")
  const text = new TextDecoder().decode(chunk.value)
  const values = text
    .split("\n\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)))
  return { bytes: chunk.value.byteLength, value: values[0], values }
}
it("resumes an unchanged conversation without retransmitting its messages, and fully resyncs changed or restarted state", async () => {
  const checkpoint = new ConversationCheckpoint()
  const first = open(checkpoint, null)
  const snapshot = await read(first)
  expect(snapshot.value.type).toBe("MESSAGES_SNAPSHOT")
  const cursor = snapshot.values.find(
    (value) => value.name === "durable-pi.cursor"
  ).value as string
  await first.cancel()
  const resumed = open(checkpoint, cursor)
  const next = await read(resumed)
  expect(next.value).toEqual({
    type: "CUSTOM",
    name: "durable-pi.cursor",
    value: cursor,
  })
  expect(next.bytes).toBeLessThan(snapshot.bytes / 100)
  await resumed.cancel()
  for (const [owner, current] of [
    [checkpoint, { ...state, turns: state.turns.slice(1) }],
    [new ConversationCheckpoint(), state],
  ] as const) {
    const changed = open(owner, cursor, current)
    expect((await read(changed)).value.type).toBe("MESSAGES_SNAPSHOT")
    await changed.cancel()
  }
})
it("an unknown or unacknowledged checkpoint always receives a full snapshot", async () => {
  const checkpoint = new ConversationCheckpoint()
  checkpoint.current(state)
  checkpoint.current({ ...state, model: "new" })
  const reader = open(checkpoint, crypto.randomUUID())
  expect((await read(reader)).value.type).toBe("MESSAGES_SNAPSHOT")
  await reader.cancel()
})

it("unchanged heartbeat reconciliation does not reserialize the checkpoint", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
  const checkpoint = new ConversationCheckpoint()
  const current = vi.spyOn(checkpoint, "current")
  const reader = open(checkpoint, null)
  await read(reader)
  await vi.advanceTimersByTimeAsync(15_080)
  const heartbeat = await reader.read()
  expect(new TextDecoder().decode(heartbeat.value)).toBe(": keepalive\n\n")
  expect(current).toHaveBeenCalledOnce()
  await reader.cancel()
})
it("recovers with full messages after a lost compact batch and after a cursor-only resume", async () => {
  const checkpoint = new ConversationCheckpoint()
  let current = state
  let notify = () => {}
  function start(after: string | null, snapshotSuffix = true) {
    return conversationEvents(
      {
        snapshotSuffix,
        snapshot: () => Effect.succeed(current),
        activeSession: () => Effect.succeed(undefined),
        watch: async () => {
          throw new Error("unexpected watch")
        },
        subscribe: (listener) => {
          notify = listener
          return () => {}
        },
      },
      new AbortController().signal,
      true,
      Effect.runPromiseExit,
      { checkpoint, after }
    ).body!.getReader()
  }
  function update(answer: string) {
    current = {
      ...state,
      turns: [...state.turns.slice(0, -1), { ...state.turns.at(-1)!, answer }],
    }
    notify()
  }
  const first = start(null)
  const initial = await read(first)
  const acknowledged = initial.values.at(-1).value as string
  update("changed")
  const lost = await read(first)
  expect(lost.value.name).toBe("durable-pi.snapshot-suffix.v1")
  expect(lost.bytes).toBeLessThan(initial.bytes / 10)
  await first.cancel()
  const retry = start(acknowledged)
  const replay = await read(retry)
  expect(replay.value.type).toBe("MESSAGES_SNAPSHOT")
  expect(JSON.stringify(replay.value)).toContain("changed")
  await retry.cancel()
  const resumed = start(replay.values.at(-1).value as string)
  expect((await read(resumed)).value.name).toBe("durable-pi.cursor")
  update("revised")
  expect((await read(resumed)).value.type).toBe("MESSAGES_SNAPSHOT")
  await resumed.cancel()
  const legacy = start(null, false)
  await read(legacy)
  update("legacy")
  expect((await read(legacy)).value.type).toBe("MESSAGES_SNAPSHOT")
  await legacy.cancel()
})

it("recovers through the subscription after a compact update loses its cursor and the server rolls back", async () => {
  const checkpoint = new ConversationCheckpoint()
  let current = state,
    notify = () => {}
  const urls: URL[] = []
  let dropped = false
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input, "https://app.internal")
    urls.push(url)
    const first = urls.length === 1
    const source = conversationEvents(
      {
        snapshotSuffix: first && url.searchParams.get("snapshotSuffix") === "1",
        snapshot: () => Effect.succeed(current),
        activeSession: () => Effect.succeed(undefined),
        watch: async () => {
          throw new Error("unexpected watch")
        },
        subscribe: (next) => {
          notify = next
          return () => {}
        },
      },
      init.signal!,
      true,
      Effect.runPromiseExit,
      { checkpoint, after: url.searchParams.get("after") }
    )
    if (!first) return source
    const stream = source.body!.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          const text = new TextDecoder().decode(chunk)
          if (!text.includes("durable-pi.snapshot-suffix.v1"))
            return controller.enqueue(chunk)
          dropped = true
          controller.enqueue(
            new TextEncoder().encode(text.split("\n\n")[0] + "\n\n")
          )
          controller.terminate()
        },
      })
    )
    return new Response(stream, { headers: source.headers })
  })
  const abort = new AbortController()
  const live = conversationConnection("home")
    .subscribe(abort.signal)
    [Symbol.asyncIterator]()
  const snapshots: string[] = []
  let firstCursor: unknown
  try {
    for (let i = 0; i < 16; i++) {
      const item = await live.next()
      if (item.done) break
      const event = item.value
      if (event.type === EventType.MESSAGES_SNAPSHOT)
        snapshots.push(JSON.stringify(event.messages))
      if (event.type === "CUSTOM" && event.name === "durable-pi.cursor") {
        if (firstCursor) break
        firstCursor = event.value
        current = {
          ...state,
          turns: [
            ...state.turns.slice(0, -1),
            { ...state.turns.at(-1)!, answer: "delivered-before-drop" },
          ],
        }
        notify()
      }
    }
    expect(dropped).toBe(true)
    expect(urls).toHaveLength(2)
    expect(urls[1]?.searchParams.get("after")).toBe(firstCursor)
    expect(snapshots).toHaveLength(3)
    expect(snapshots[1]).toContain("delivered-before-drop")
    expect(snapshots[2]).toBe(snapshots[1])
  } finally {
    abort.abort()
    await live.return?.(undefined)
  }
})
