// Listen: a listener on a machine in the room (the microphone of a laptop) transcribes what
// people say into one session at a time. Each segment is a 'speech' event in the timeline;
// Claude gets the segments it has not heard with the next message to it (a 'speech' part),
// or when you press Send in the session. Off unless the listen setting is on.
//
// The listener is a script outside Codinger (corpus-pipeline's live/listen.py): it asks
// GET /api/listen which session listens, and posts segments to POST /api/listen/segments.

import type { Event, ListenStatus } from '../shared/types.ts'
import { unheard, type SpeechPart } from '../shared/listen.ts'

let status: ListenStatus = { target: null }

export const listenStatus = () => status
export function setTarget(target: string | null) { status = { ...status, target } }
export function workerSeen(name: string) { status = { ...status, worker: { name, seen: Date.now() } } }

// Clean segments from the listener: text, and times in ms.
export function cleanSegments(raw: unknown): { text: string; t0: number; t1: number; speaker?: string }[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((s: any) => {
    const text = typeof s?.text === 'string' ? s.text.trim().slice(0, 4000) : ''
    const t0 = Number(s?.t0), t1 = Number(s?.t1)
    if (!text || !Number.isFinite(t0)) return []
    return [{ text, t0, t1: Number.isFinite(t1) ? t1 : t0, ...(typeof s.speaker === 'string' && s.speaker ? { speaker: s.speaker.slice(0, 80) } : {}) }]
  })
}

const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 8)

// The part that takes the unheard speech to Claude; null when there is none.
export function speechPart(events: Event[]): SpeechPart | null {
  const segs = unheard(events)
  if (!segs.length) return null
  const lines = segs.map((s) => `[${clock(s.t0)}] ${s.speaker ? `${s.speaker}: ` : ''}${s.text}`)
  const text = `[Codinger] Speech in the room, ${clock(segs[0].t0)}–${clock(segs.at(-1)!.t1)}, from live speech recognition (it can mishear words, and it does not know who speaks):\n${lines.join('\n')}`
  return { kind: 'speech', text, from: segs[0].seq, upTo: segs.at(-1)!.seq, n: segs.length }
}
