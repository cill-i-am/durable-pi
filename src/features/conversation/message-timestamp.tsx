import { memo } from "react"

/** Historical snapshots may predate reply times; label the request time honestly. */
export function MessageTimestamp({
  at,
  startedAt,
}: {
  at?: string
  startedAt?: string
}) {
  const value = at ?? startedAt
  const date = value ? new Date(value) : null
  if (!date || !Number.isFinite(date.getTime()))
    return <span className="message-timestamp">Time unavailable</span>
  // Reformat after a device time-zone change. The offset must be for the
  // message date, since daylight-saving rules may differ from today's.
  return (
    <LocalTime
      key={`${globalThis.navigator?.language}:${date.getTimezoneOffset()}`}
      instant={date.getTime()}
      started={!at}
    />
  )
}

const LocalTime = memo(function LocalTime({
  instant,
  started,
}: {
  instant: number
  started: boolean
}) {
  const date = new Date(instant)
  return (
    <time
      className="message-timestamp"
      dateTime={date.toISOString()}
      title={`${started ? "Started " : ""}${date.toLocaleString()}`}
    >
      {started && "Started "}
      {date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
    </time>
  )
})
