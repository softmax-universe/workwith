// Listen (server/listen.ts): which speech Claude has not heard yet, for the server and the page.

import type { Event, Part } from './types.ts'

export type Speech = Extract<Event, { t: 'speech' }>
export type SpeechPart = Extract<Part, { kind: 'speech' }>

// The speech events after the last 'speech' part a message took.
export function unheard(events: Event[]): Speech[] {
  let from = 0
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    // A part with only fixes (n: 0) took no lines.
    const p = e.t === 'user' ? e.parts.find((x): x is SpeechPart => x.kind === 'speech' && x.n > 0) : undefined
    if (p) { from = p.upTo + 1; break }
  }
  const out: Speech[] = []
  for (let i = events.length - 1; i >= 0 && events[i].seq >= from; i--) if (events[i].t === 'speech') out.push(events[i] as Speech)
  return out.reverse()
}

type Names = { speakers?: Record<string, string>; speechWho?: Record<string, string> }

// Numbers for the voices with no name. A voice gets one only at its second line: a listener that
// is unsure makes many voices of one line each, and "Speaker 412" for each of them looks like 412
// people. Their lines show as "Someone". Numbers go in the order the voices got them, and a name
// you give later does not change them, so "Speaker 2" stays the voice Claude heard as that.
export function voiceNumbers(events: Event[]): Map<string, number> {
  const once = new Set<string>(), out = new Map<string, number>()
  for (const e of events) {
    if (e.t !== 'speech' || !e.cluster || e.speaker || out.has(e.cluster)) continue
    if (once.has(e.cluster)) out.set(e.cluster, out.size + 1)
    else once.add(e.cluster)
  }
  return out
}

const named = (e: { seq: number; speaker?: string; cluster?: string }, m?: Names) =>
  m?.speechWho?.[e.seq] || (e.cluster && m?.speakers?.[e.cluster]) || e.speaker || null

// The name a line shows and Claude gets: yours for the line, else yours for its voice, else the
// listener's guess, else the voice's number ("Speaker 3", from voiceNumbers) or "Someone".
export function speakerOf(e: { seq: number; speaker?: string; cluster?: string }, m?: Names, voices?: Map<string, number>): string | null {
  const name = named(e, m)
  if (name) return name
  if (!e.cluster) return null
  // Without voiceNumbers: the listener's own number (cluster ids end in it).
  if (!voices) return `Speaker ${e.cluster.split('-').pop()}`
  const n = voices.get(e.cluster)
  return n ? `Speaker ${n}` : 'Someone'
}

// The text of a line as you fixed it, else as the listener heard it.
export const speechText = (e: { seq: number; text: string }, fixes?: Record<string, string>) => fixes?.[e.seq] ?? e.text
