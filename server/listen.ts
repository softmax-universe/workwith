// Listen: a listener on a machine in the room (the microphone of a laptop) transcribes what
// people say into one session at a time. Each segment is a 'speech' event in the timeline;
// Claude gets the segments it has not heard with the next message to it (a 'speech' part),
// or when you press Send in the session. Off unless the listen setting is on.
//
// The listener is a script outside Codinger (corpus-pipeline's live/listen.py): it asks
// GET /api/listen which session listens, and posts segments to POST /api/listen/segments.

import type { Event, ListenStatus, Room } from '../shared/types.ts'
import { speakerOf, unheard, type SpeechPart } from '../shared/listen.ts'

let status: ListenStatus = { target: null }

export const listenStatus = () => status
export function setTarget(target: string | null) { status = { ...status, target } }
export function workerSeen(name: string) { status = { ...status, worker: { name, seen: Date.now() } } }

// Clean segments from the listener: text, and times in ms.
export function cleanSegments(raw: unknown): { text: string; t0: number; t1: number; speaker?: string; cluster?: string }[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((s: any) => {
    const text = typeof s?.text === 'string' ? s.text.trim().slice(0, 4000) : ''
    const t0 = Number(s?.t0), t1 = Number(s?.t1)
    if (!text || !Number.isFinite(t0)) return []
    return [{ text, t0, t1: Number.isFinite(t1) ? t1 : t0, ...(typeof s.speaker === 'string' && s.speaker ? { speaker: s.speaker.slice(0, 80) } : {}), ...(typeof s.cluster === 'string' && s.cluster ? { cluster: s.cluster.slice(0, 40) } : {}) }]
  })
}

const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 8)

// The part that takes the unheard speech to Claude; null when there is none.
export function speechPart(events: Event[], names?: Record<string, string>): SpeechPart | null {
  const segs = unheard(events)
  if (!segs.length) return null
  const lines = segs.map((s) => { const who = speakerOf(s, names); return `[${clock(s.t0)}] ${who ? `${who}: ` : ''}${s.text}` })
  const text = `[Codinger] Speech in the room, ${clock(segs[0].t0)}–${clock(segs.at(-1)!.t1)}, from live speech recognition. It can mishear words. Names come from voice-prints or from the user; a name with "?" is a guess, and "Speaker 2" is a voice with no name yet:\n${lines.join('\n')}`
  return { kind: 'speech', text, from: segs[0].seq, upTo: segs.at(-1)!.seq, n: segs.length }
}

// Who is in the room, as the page gives it: a count from 1 to 50, and names.
export function cleanRoom(raw: any): Room {
  const count = Math.round(Number(raw?.count))
  const names = Array.isArray(raw?.names) ? [...new Set(raw.names.map((n: unknown) => String(n).trim().slice(0, 80)).filter(Boolean))] as string[] : []
  return { ...(count >= 1 && count <= 50 ? { count } : {}), ...(names.length ? { names: names.slice(0, 50) } : {}) }
}
