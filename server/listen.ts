// Listen: a listener on a machine in the room (the microphone of a laptop) transcribes what
// people say into one session at a time. Each segment is a 'speech' event in the timeline;
// Claude gets the segments it has not heard with the next message to it (a 'speech' part),
// or when you press Send in the session. Off unless the listen setting is on.
//
// The listener is a program outside Codinger: it asks GET /api/listen which session listens,
// and posts segments to POST /api/listen/segments. docs/listener.md says what it must do.
//
// A camera on the whiteboard of the room goes the same way: a program posts frames (pictures)
// to POST /api/listen/frames. Each is a 'frame' event in the timeline, and Claude gets the
// frames it has not seen in the same 'speech' part, as images.

import fs from 'node:fs'
import path from 'node:path'
import type { Event, ListenStatus, Room, SessionMeta } from '../shared/types.ts'
import { autoLabel, speakerOf, speechText, unheard, unseen, voiceNumbers, type ListenAuto, type SpeechPart } from '../shared/listen.ts'

// The session that listens survives a restart of Codinger (a listener in the room goes on):
// index.ts names the file it is kept in.
let file: string | null = null
let status: ListenStatus = { target: null }
export function keepListenIn(f: string) {
  file = f
  try { status = { target: JSON.parse(fs.readFileSync(f, 'utf8')).target ?? null } } catch { /* none yet */ }
}

export const listenStatus = () => status
export function setTarget(target: string | null) {
  status = { ...status, target }
  if (file) fs.writeFileSync(file, JSON.stringify({ target }))
}

// To record and to receive are two things. Stop (no target) asks a listener that follows the desk
// to stop recording. A listener can also post to a session it chose itself, and the session takes
// that too, unless you plugged its ears (meta.plugged: since when): then what was said after that
// is dropped, whatever the listener does.
export const hears = (m: Pick<SessionMeta, 'plugged'>, t0: number) => !m.plugged || t0 <= m.plugged
export function workerSeen(name: string) { status = { ...status, worker: { name, seen: Date.now() } } }
// A session took lines from this listener just now: the page of a session the listener chose
// itself then says so, where the desk's own target says nothing.
export function sentTo(sid: string, name: string) { status = { ...status, sent: { ...status.sent, [sid]: { name, at: Date.now() } } } }
// A listener asked or posted while Listen is off: the page says so, or its lines pile up unseen.
export function knocked(name: string) { status = { ...status, knock: { name, seen: Date.now() } } }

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

// A frame of the whiteboard is a picture of at most this many bytes (what Claude takes), and
// Claude gets at most MAX_FRAMES with one message: the last ones, which show the board as it is.
const FRAME_BYTES = 5 * 1024 * 1024
export const MAX_FRAMES = 4

// Clean frames from the camera: a picture as a data URL, the time in ms, and a short note.
export function cleanFrames(raw: unknown): { image: string; t0: number; note?: string }[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((f: any) => {
    const image = typeof f?.image === 'string' ? f.image : '', t0 = Number(f?.t0)
    const data = /^data:image\/(?:png|jpeg|gif|webp);base64,/.exec(image)
    if (!data || !Number.isFinite(t0) || (image.length - data[0].length) * 3 / 4 > FRAME_BYTES) return []
    const note = typeof f.note === 'string' ? f.note.trim().slice(0, 400) : ''
    return [{ image, t0, ...(note ? { note } : {}) }]
  })
}

const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 8)

// The part that takes the unheard speech to Claude, with the frames of the whiteboard it has not
// seen and your fixes of lines it heard before; null when there is none of them. The caller
// clears meta.speechTold when it sends the part.
export function speechPart(events: Event[], m: Pick<SessionMeta, 'speakers' | 'speechWho' | 'speechFixes' | 'speechTold'>): SpeechPart | null {
  const segs = unheard(events), frames = unseen(events), told = m.speechTold ?? []
  if (!segs.length && !frames.length && !told.length) return null
  // Only the last frames go; the part takes the earlier ones too, so they do not go later.
  const shown = frames.slice(-MAX_FRAMES)
  const mark = (f: (typeof shown)[number]) => `whiteboard frame ${shown.indexOf(f) + 1}${f.note ? `: ${f.note}` : ''}`
  const out: string[] = []
  if (segs.length) {
    const voices = voiceNumbers(events)
    // The frames stand between the lines, at the time the camera took them.
    const lines = [...segs, ...shown].sort((a, b) => a.t0 - b.t0 || a.seq - b.seq).map((s) => {
      if (s.t === 'frame') return `[${clock(s.t0)}] (${mark(s)})`
      const who = speakerOf(s, m, voices)
      return `[${clock(s.t0)}] ${who ? `${who}: ` : ''}${speechText(s, m.speechFixes)}`
    })
    out.push(`[Codinger] Speech in the room, ${clock(segs[0].t0)}–${clock(segs.at(-1)!.t1)}, from live speech recognition. It can mishear words. Names come from voice-prints or from the user; a name with "?" is a guess, "Speaker 2" is a voice with no name yet, and "Someone" is a voice heard only once so far:\n${lines.join('\n')}`)
  }
  if (shown.length) {
    const left = frames.length - shown.length
    const when = segs.length ? '' : `\n${shown.map((f) => `- [${clock(f.t0)}] ${mark(f)}`).join('\n')}`
    out.push(`[Codinger] The whiteboard in the room, from a camera: ${shown.length === 1 ? 'the image with this message is whiteboard frame 1' : `the ${shown.length} images with this message are whiteboard frames 1 to ${shown.length}, in the order of time`}. The last one shows the board as it is now.${left ? ` ${left} earlier ${left === 1 ? 'frame is' : 'frames are'} left out.` : ''}${when}`)
  }
  if (told.length) out.push(`[Codinger] The user fixed lines of speech you heard before:\n${told.map((t) => `- "${t.from}" is "${t.to}"`).join('\n')}`)
  const seqs = [...segs, ...frames].map((e) => e.seq)
  return {
    kind: 'speech', text: out.join('\n\n'), from: seqs.length ? Math.min(...seqs) : 0, upTo: seqs.length ? Math.max(...seqs) : -1, n: segs.length,
    ...(frames.length ? { frames: frames.length, images: shown.map((f) => ({ url: f.url, mediaType: f.mediaType })) } : {}),
  }
}

// Your fix of a line. A line Claude heard already gets a note for the next message.
export function fixSpeech(m: SessionMeta, events: Event[], seq: number, text: string) {
  const e = events.find((x) => x.seq === seq && x.t === 'speech') as Extract<Event, { t: 'speech' }> | undefined
  if (!e) return false
  const before = speechText(e, m.speechFixes), to = text.trim()
  const { [seq]: _old, ...rest } = m.speechFixes ?? {}
  m.speechFixes = to && to !== e.text ? { ...rest, [seq]: to } : rest
  const after = speechText(e, m.speechFixes)
  if (after !== before && !unheard(events).some((x) => x.seq === seq)) {
    // Two fixes of one line before Claude hears: one note, from what Claude heard to the last fix.
    const was = m.speechTold?.find((t) => t.seq === seq)
    m.speechTold = [...(m.speechTold ?? []).filter((t) => t.seq !== seq), { seq, from: was?.from ?? before, to: after }]
  }
  return true
}

// Who is in the room, as the page gives it: a count from 1 to 50, and names.
export function cleanRoom(raw: any): Room {
  const count = Math.round(Number(raw?.count))
  const names = Array.isArray(raw?.names) ? [...new Set(raw.names.map((n: unknown) => String(n).trim().slice(0, 80)).filter(Boolean))] as string[] : []
  return { ...(count >= 1 && count <= 50 ? { count } : {}), ...(names.length ? { names: names.slice(0, 50) } : {}) }
}

// The lines you named, for the listener: by the time it gave them (t0), which it knows them by.
export function namedLines(m: SessionMeta | undefined, events: Event[]): { t0: number; name: string }[] {
  const who = m?.speechWho
  if (!who) return []
  return events.flatMap((e) => e.t === 'speech' && who[e.seq] ? [{ t0: e.t0, name: who[e.seq] }] : [])
}

// What Claude hears with an automatic turn (meta.listenAuto), below the speech; not in the transcript.
export function autoNote(a: ListenAuto, why: string): string {
  return `[Codinger] This is an automatic turn, not a message from the user: nobody pressed Send. The user set this session to send you the room's speech on its own every ${autoLabel(a)}, whichever comes first (this time: ${why}). Reply briefly if something in the speech calls for you, such as a question to you or something you were asked to watch for. If nothing does, reply with one short line or nothing at all; do not sum up the speech.`
}
