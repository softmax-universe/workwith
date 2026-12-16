// A message that reached Claude late because a connection was down: the page's to its server
// (web/src/store.ts outbox), or the server's to the model's API (server/netwatch.ts). The
// transcript gets one quiet line about it, and Claude a short note, since the delay can matter
// ("the build finished an hour ago" may no longer be true). Short delays say nothing.

export const LATE_MS = 60_000

export type Late = { ms: number; why: string }

// "40 seconds", "3 minutes", "2 hours", "1 day".
export function lateText(ms: number): string {
  const n = (x: number, unit: string) => `${x} ${unit}${x === 1 ? '' : 's'}`
  const s = Math.round(ms / 1000)
  if (s < 90) return n(s, 'second')
  const m = Math.round(ms / 60_000)
  if (m < 90) return n(m, 'minute')
  const h = Math.round(ms / 3_600_000)
  return h < 36 ? n(h, 'hour') : n(Math.round(ms / 86_400_000), 'day')
}

// The line in the transcript.
export const lateNotice = (l: Late) => `Sent ${lateText(l.ms)} late: ${l.why}.`

// What Claude reads with the message.
export const lateHidden = (l: Late, now = new Date()) =>
  `(This message was written ${lateText(l.ms)} before it reached you, at ${new Date(now.getTime() - l.ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}: ${l.why}.)`
