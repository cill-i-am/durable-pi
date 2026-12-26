import { EventType, type StreamChunk } from "@tanstack/ai/client"

type Snapshot = Extract<StreamChunk, { type: "MESSAGES_SNAPSHOT" }>
const suffix = "durable-pi.snapshot-suffix.v1"

// Limit the additional copy per response. String keys are independent of
// mutable source objects. JSON omits undefined fields exactly as on the wire.
function prefix(messages: Snapshot["messages"]) {
  const keys: string[] = []
  let remaining = 1_048_576
  for (const message of messages) {
    const key = JSON.stringify(message)
    remaining -= key.length
    if (remaining < 0 || keys.length >= 4096) break
    keys.push(key)
  }
  return keys
}

// The dictionary belongs to one SSE response. Only complete snapshots enter
// it, never live text deltas or the client's acknowledged reconnect cursor.
export function snapshotEncoder() {
  let base: string[] = []
  return (event: StreamChunk): StreamChunk => {
    if (event.type !== EventType.MESSAGES_SNAPSHOT) return event
    const messages = event.messages
    const keys = prefix(messages)
    let keep = 0
    while (
      keep < base.length &&
      keep < keys.length &&
      base[keep] === keys[keep]
    )
      keep++
    base = keys
    return keep
      ? {
          type: "CUSTOM",
          name: suffix,
          value: { keep, messages: messages.slice(keep) },
        }
      : event
  }
}

// SSE has already parsed these JSON objects. Copy their mutable containers
// without duplicating the text retained by the processor and the dictionary.
function copyWire<T>(value: T, depth = 0): T {
  if (!value || typeof value !== "object") return value
  if (depth >= 32) return structuredClone(value)
  if (Array.isArray(value))
    return value.map((item: unknown) => copyWire(item, depth + 1)) as T
  const result = { ...value }
  for (const key in value)
    if (Object.hasOwn(value, key)) result[key] = copyWire(value[key], depth + 1)
  return result
}

function retain(messages: Snapshot["messages"]) {
  const count = prefix(messages).length
  // Detach possible sliced strings from oversized backing buffers.
  return count === messages.length
    ? copyWire(messages)
    : structuredClone(messages.slice(0, count))
}

export function snapshotDecoder() {
  let base: Snapshot["messages"] = []
  return (event: StreamChunk): StreamChunk => {
    if (event.type === EventType.MESSAGES_SNAPSHOT) {
      base = retain(event.messages)
      return event
    }
    if (event.type !== "CUSTOM" || event.name !== suffix) return event
    const value: unknown = event.value
    if (
      !value ||
      typeof value !== "object" ||
      !("keep" in value) ||
      typeof value.keep !== "number" ||
      !Number.isSafeInteger(value.keep) ||
      value.keep <= 0 ||
      value.keep > base.length ||
      !("messages" in value) ||
      !Array.isArray(value.messages)
    )
      throw new Error("Invalid snapshot suffix")
    const messages = base.slice(0, value.keep).concat(value.messages)
    base = retain(messages)
    return { type: EventType.MESSAGES_SNAPSHOT, messages }
  }
}
