// Time that passed in a conversation. A message after a long quiet carries a note of it: the
// transcript shows "3 hours later" above it (web Transcript.tsx), and Claude gets the same note
// with the date and time, at the top of the message (server/session.ts send), since it otherwise
// knows only the date the session started on.

import type { Event } from './types.ts'

export const GAP_MS = 60 * 60_000   // an hour

// The events a gap is measured from: what someone said, and the end of a turn.
const said = (e: Event) => e.t === 'user' || e.t === 'assistant' || e.t === 'result'

// When the conversation last moved, before the event at index i (all of them by default).
export function lastSaid(events: Event[], i = events.length): number | null {
  for (let j = i - 1; j >= 0; j--) if (said(events[j])) return events[j].ts
  return null
}

// "3 hours later", "2 days later", "3 weeks later"; null for a gap under GAP_MS.
export function gapText(ms: number): string | null {
  return ms >= GAP_MS ? `${span(ms)} later` : null
}

// How long: "5 minutes", "3 hours", "2 days", "3 weeks", "4 months".
export function span(ms: number): string {
  const n = (x: number, unit: string) => `${x} ${unit}${x === 1 ? '' : 's'}`
  if (ms < GAP_MS) return n(Math.max(1, Math.round(ms / 60_000)), 'minute')
  const h = Math.round(ms / 3_600_000)
  if (h < 24) return n(h, 'hour')
  const d = Math.round(ms / 86_400_000)
  return d < 14 ? n(d, 'day') : d < 60 ? n(Math.round(d / 7), 'week') : n(Math.round(d / 30), 'month')
}

// What Claude reads at the top of a message after a gap: "— 3 hours later (Sat 7 Nov 2026, 14:05) —".
export function gapNote(ms: number, now = new Date()): string | null {
  const t = gapText(ms)
  if (!t) return null
  return `— ${t} (${when(now)}) —`
}

// "Sat 7 Nov 2026, 14:05", in the server's time zone.
export const when = (d: Date) => d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/,(?= \d+ \w+ \d{4})/, '').replace(' at ', ', ')

// A message that failed for want of a login goes again after a sign-in, maybe much later:
// Claude reads when it was written, so "today" in it is not taken for today. Null under 10 minutes.
export function resendNote(written: number, now = Date.now()): string | null {
  if (now - written < 10 * 60_000) return null
  return `— This message was written ${span(now - written)} ago (${when(new Date(written))}). It failed then because Claude Code was signed out, and goes again now. Read it as of that time: "today" or "now" in it means then. If what it asks no longer makes sense, say so. —`
}
