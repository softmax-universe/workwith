// Listen (server/listen.ts): which speech Claude has not heard yet, and which frames of the
// whiteboard it has not seen, for the server and the page.

import type { Event, Part } from './types.ts'

export type Speech = Extract<Event, { t: 'speech' }>
export type Frame = Extract<Event, { t: 'frame' }>
export type SpeechPart = Extract<Part, { kind: 'speech' }>

// The events of one kind after the last 'speech' part a message took.
function since<T extends 'speech' | 'frame'>(events: Event[], t: T): Extract<Event, { t: T }>[] {
  let from = 0
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    // A part with only fixes (n: 0, no frames) took no lines.
    const p = e.t === 'user' ? e.parts.find((x): x is SpeechPart => x.kind === 'speech' && (x.n > 0 || !!x.frames)) : undefined
    if (p) { from = p.upTo + 1; break }
  }
  const out: Extract<Event, { t: T }>[] = []
  for (let i = events.length - 1; i >= 0 && events[i].seq >= from; i--) if (events[i].t === t) out.push(events[i] as Extract<Event, { t: T }>)
  return out.reverse()
}

// The speech Claude has not heard, and the frames of the whiteboard it has not seen.
export const unheard = (events: Event[]): Speech[] => since(events, 'speech')
export const unseen = (events: Event[]): Frame[] => since(events, 'frame')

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

// Automatic turns (meta.listenAuto): Claude takes a turn on its own with the speech it has not
// heard, every so many minutes or words of it, whichever comes first. No speech, no turn.
export type ListenAuto = { minutes?: number; words?: number }
export const AUTO_MIN_MINUTES = 1, AUTO_MIN_WORDS = 50
export const AUTO_MAX_MINUTES = 240, AUTO_MAX_WORDS = 100_000

export const wordsOf = (segs: Speech[], fixes?: Record<string, string>) =>
  segs.reduce((n, s) => n + (speechText(s, fixes).match(/\S+/g)?.length ?? 0), 0)

// The tempo as a person sets it: each rule on its own; 0, '' or null turns a rule off. Throws on
// a rule under its floor or over its top. Undefined: both rules off.
export function cleanAuto(raw: { minutes?: unknown; words?: unknown } | null | undefined): ListenAuto | undefined {
  const rule = (v: unknown, min: number, max: number, unit: string) => {
    if (v == null || v === '' || v === 0 || v === '0') return undefined
    const n = Number(v)
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Every ${min} to ${max} ${unit}`)
    return unit === 'minutes' ? Math.round(n * 10) / 10 : Math.round(n)
  }
  const minutes = rule(raw?.minutes, AUTO_MIN_MINUTES, AUTO_MAX_MINUTES, 'minutes')
  const words = rule(raw?.words, AUTO_MIN_WORDS, AUTO_MAX_WORDS, 'words')
  return minutes || words ? { ...(minutes ? { minutes } : {}), ...(words ? { words } : {}) } : undefined
}

// Why an automatic turn is due now, or null. The minutes count from when speech began to gather
// since Claude last took a turn (the later of its last message and the first line it has not heard).
export function autoTurnDue(events: Event[], auto: ListenAuto | undefined, now: number, fixes?: Record<string, string>): string | null {
  if (!auto?.minutes && !auto?.words) return null
  const segs = unheard(events)
  if (!segs.length) return null
  if (auto.words) { const w = wordsOf(segs, fixes); if (w >= auto.words) return `${w} words` }
  if (auto.minutes) {
    let last = 0
    for (let i = events.length - 1; i >= 0; i--) if (events[i].t === 'user') { last = events[i].ts; break }
    const since = Math.max(last, segs[0].ts)
    if (now - since >= auto.minutes * 60_000) return `${auto.minutes} min`
  }
  return null
}

export const autoLabel = (a: ListenAuto) => [a.minutes && `${a.minutes} min`, a.words && `${a.words} words`].filter(Boolean).join(' or ')
