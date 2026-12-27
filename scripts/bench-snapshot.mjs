import assert from "node:assert/strict"
import { Duplex } from "node:stream"
import { setTimeout as sleep } from "node:timers/promises"
import { createGzip, createGunzip, constants } from "node:zlib"

import { StreamProcessor } from "@tanstack/ai-client"
import { Effect } from "effect"

import {
  conversationEvents,
  ConversationCheckpoint,
} from "../src/conversations/adapters/events.ts"
import { conversationView } from "../src/conversations/adapters/tanstack.ts"
import { conversationConnection } from "../src/features/conversation/connection.ts"

const metadata = {
  model: "test",
  connected: true,
  memory: { messages: 0, summaries: 0, ready: true, notes: [] },
}
const turn = (i, answer, status = "done") => ({
  id: "turn-" + i,
  text: "Make a checklist",
  answer,
  status,
  error: null,
  created_at: "2026-10-12T00:00:00Z",
  activity: [
    {
      id: "assistant:0:0",
      type: "text",
      text: answer,
      created_at: "2026-10-12T00:00:00Z",
    },
  ],
})
let seed = 12345678
function report(width) {
  let answer = ""
  while (answer.length < width) {
    seed = (seed * 16807) % 2147483647
    answer +=
      "- File " +
      seed +
      ".ts — review line " +
      (seed % 4000) +
      " and test case " +
      (seed % 1700) +
      "\n"
  }
  return answer.slice(0, width)
}
const [size, width, mbps, samples] = process.argv.slice(2).map(Number)
const history = Array.from({ length: size - 1 }, (_, i) =>
  turn(i, report(width))
)
let state = { ...metadata, turns: [...history, turn(size, "First", "running")] }
let notify, bytes, gzip
globalThis.fetch = async (input, init) => {
  const query = new URL(input, "https://local.invalid").searchParams
  const response = conversationEvents(
    {
      snapshotSuffix: query.get("snapshotSuffix") === "1",
      snapshot: () => Effect.sync(() => state),
      activeSession: () => Effect.succeed(undefined),
      watch: async () => {
        throw Error()
      },
      subscribe: (listener) => {
        notify = listener
        return () => (notify = null)
      },
    },
    init.signal,
    true,
    undefined,
    { checkpoint: new ConversationCheckpoint(), after: null }
  )
  return new Response(
    response.body
      .pipeThrough(
        new TransformStream({
          transform(value, controller) {
            bytes = value.length
            gzip = 0
            controller.enqueue(value)
          },
        })
      )
      .pipeThrough(Duplex.toWeb(createGzip({ flush: constants.Z_SYNC_FLUSH })))
      .pipeThrough(
        new TransformStream({
          async transform(value, controller) {
            gzip += value.length
            if (mbps) await sleep((8 * value.length) / (1000 * mbps))
            controller.enqueue(value)
          },
        })
      )
      .pipeThrough(Duplex.toWeb(createGunzip())),
    { headers: response.headers }
  )
}
const proc = new StreamProcessor()
const abort = new AbortController()
const stream = conversationConnection("test")
  .subscribe(abort.signal)
  [Symbol.asyncIterator]()
async function read() {
  while (true) {
    const { done, value } = await stream.next()
    assert(!done)
    if (value.name === "durable-pi.cursor") break
    proc.processChunk(value)
  }
  const view = conversationView(proc.getMessages(), metadata)
  assert.deepEqual(view.turns.at(-1).activity, state.turns.at(-1).activity)
  assert.deepEqual(
    view.turns.map((t) => [t.id, t.answer, t.status]),
    state.turns.map((t) => [t.id, t.answer, t.status])
  )
}
const start = performance.now()
await read()
console.log({
  size,
  width,
  mbps,
  samples,
  cold: performance.now() - start,
  bytes,
  gzip,
})
const results = []
for (let i = 0; i < samples; i++) {
  await sleep(100)
  state = {
    ...metadata,
    turns: [...history, turn(size, "First", "running")],
  }
  state.turns.at(-1).activity.push({
    id: "tool",
    type: "tool",
    name: "list",
    input: "{}",
    output: "entry ".repeat(i + 1),
    status: "running",
  })
  const t = performance.now(),
    cpu = process.cpuUsage()
  notify()
  await read()
  const wall = performance.now() - t
  const delta = process.cpuUsage(cpu)
  results.push({
    wall,
    cpu: (delta.user + delta.system) / 1e3,
    bytes,
    gzip,
    rss: process.memoryUsage().rss / 1e6,
  })
}
abort.abort()
await stream.return()
for (const key of Object.keys(results[0])) {
  const a = results.map((s) => s[key]).sort((a, b) => a - b)
  console.log(
    key,
    a[Math.ceil(samples * 0.5) - 1],
    a[Math.ceil(samples * 0.95) - 1]
  )
}
