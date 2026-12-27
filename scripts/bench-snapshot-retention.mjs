// Run with node --expose-gc --import tsx. Keep parsed frames live to isolate
// incremental decoder memory while the processor displays the same text.
import { snapshotDecoder } from "../src/conversations/adapters/snapshot-codec.ts"
import { chatMessages } from "../src/conversations/adapters/tanstack.ts"
const messages = chatMessages(
  Array.from({ length: 100 }, (_, i) => ({
    id: "turn-" + i,
    text: "Ask",
    status: "done",
    answer: "synthetic text — ".repeat(480) + i,
    error: null,
    created_at: "today",
  }))
)
const wire = JSON.stringify({ type: "MESSAGES_SNAPSHOT", messages })
const decoders = [],
  frames = [],
  times = []
for (let i = 0; i < 12; i++) frames.push(JSON.parse(wire))
global.gc()
const start = process.memoryUsage().heapUsed
for (let i = 0; i < 12; i++) {
  const d = snapshotDecoder()
  decoders.push(d)
  const t = performance.now()
  d(frames[i])
  times.push(performance.now() - t)
}
global.gc()
console.log(
  "retained per stream",
  (process.memoryUsage().heapUsed - start) / 12,
  times.sort((a, b) => a - b)[5],
  times[11]
)
console.log(decoders.length, frames.length)
