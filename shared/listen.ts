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

// The name a line shows and Claude gets: yours for the line, else yours for its voice, else the
// listener's guess, else "Speaker 3" (cluster ids end in the voice's number).
export function speakerOf(e: { seq: number; speaker?: string; cluster?: string }, m?: { speakers?: Record<string, string>; speechWho?: Record<string, string> }): string | null {
  if (m?.speechWho?.[e.seq]) return m.speechWho[e.seq]
  if (e.cluster && m?.speakers?.[e.cluster]) return m.speakers[e.cluster]
  if (e.speaker) return e.speaker
  return e.cluster ? `Speaker ${e.cluster.split('-').pop()}` : null
}

// The text of a line as you fixed it, else as the listener heard it.
export const speechText = (e: { seq: number; text: string }, fixes?: Record<string, string>) => fixes?.[e.seq] ?? e.text
