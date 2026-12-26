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

export function snapshotDecoder() {
  let base: Snapshot["messages"] = []
  return (event: StreamChunk): StreamChunk => {
    if (event.type === EventType.MESSAGES_SNAPSHOT) {
      base = structuredClone(
        event.messages.slice(0, prefix(event.messages).length)
      )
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
    base = structuredClone(messages.slice(0, prefix(messages).length))
    return { type: EventType.MESSAGES_SNAPSHOT, messages }
  }
}
