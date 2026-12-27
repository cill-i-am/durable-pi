import { EventType, type StreamChunk } from "@tanstack/ai/client"
import { expect, it } from "vitest"

import {
  snapshotDecoder,
  snapshotEncoder,
} from "../src/conversations/adapters/snapshot-codec"
import { chatMessages } from "../src/conversations/adapters/tanstack"

function frame(...ids: string[]) {
  return {
    type: EventType.MESSAGES_SNAPSHOT,
    messages: chatMessages(
      ids.map((id) => ({
        id,
        text: "request " + id,
        status: "done",
        answer: "answer " + id,
        error: null,
        created_at: "2026-10-12T00:00:00Z",
      }))
    ),
  } as const
}
it("round-trips edits, truncated history, retention-window shifts and intervening live text", () => {
  const encode = snapshotEncoder(),
    decode = snapshotDecoder()
  for (const event of [
    frame("a", "b"),
    { type: EventType.TEXT_MESSAGE_CONTENT, messageId: "b:answer", delta: "!" },
    frame("a", "c"),
    frame("a", "c", "d"),
    frame("a"),
    frame("d"),
    frame(),
  ] satisfies StreamChunk[]) {
    const wire = encode(event)
    expect(decode(structuredClone(wire))).toEqual(event)
  }
})
it("never inherits another response's prefix or trusts offsets without a base", () => {
  const encode = snapshotEncoder(),
    decode = snapshotDecoder()
  const first = frame("a", "b")
  expect(encode(first)).toBe(first)
  const received = decode(structuredClone(first))
  if (received.type === EventType.MESSAGES_SNAPSHOT) received.messages.splice(0)
  const next = frame("a", "c")
  const update = encode(next)
  expect(JSON.stringify(update)).not.toContain("request a")
  expect(decode(update)).toEqual(next)
  expect(() => snapshotDecoder()(update)).toThrow("Invalid snapshot suffix")
  expect(snapshotEncoder()(next)).toBe(next)
  if (update.type === EventType.CUSTOM)
    for (const keep of [-1, 0, 1.5, 999])
      expect(() =>
        decode({ ...update, value: { keep, messages: [] } })
      ).toThrow()
})
it("compares serialized metadata even when the same message objects are reused", () => {
  const encode = snapshotEncoder(),
    decode = snapshotDecoder()
  const data = frame("a", "b")
  reassign(data.messages[1]!, { revision: 1 })
  decode(structuredClone(encode(data)))
  reassign(data.messages[1]!, { revision: 2 })
  const wire = encode(data)
  expect(decode(structuredClone(wire))).toEqual(data)
  function reassign(target: object, metadata: object) {
    Object.assign(target, { metadata })
  }
})
it("does not keep oversized entries in the dictionary", () => {
  const encode = snapshotEncoder()
  const data = frame("a".repeat(1_100_000))
  encode(data)
  expect(encode(data)).toBe(data)
})
it("keeps nested client state private when the processor edits a previous message", () => {
  const encode = snapshotEncoder(),
    decode = snapshotDecoder()
  const before = frame("a", "b")
  const client = decode(structuredClone(encode(before)))
  if (client.type !== EventType.MESSAGES_SNAPSHOT)
    throw new Error("expected full snapshot")
  Object.assign(client.messages[0]!.metadata!, { tampered: true })
  const next = frame("a", "c")
  expect(decode(encode(next))).toEqual(next)
})
