// npm test. Which speech Claude has not heard yet (shared/listen.ts, server/listen.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { autoTurnDue, cleanAuto, unheard, unseen } from '../shared/listen.ts'
import { MAX_FRAMES, cleanFrames, cleanRoom, cleanSegments, fixSpeech, hears, namedLines, speechPart } from './listen.ts'
import type { Event } from '../shared/types.ts'

const speech = (seq: number, text: string): Event => ({ seq, ts: seq, t: 'speech', text, t0: seq * 1000, t1: seq * 1000 + 500 })
const user = (seq: number, parts: any[]): Event => ({ seq, ts: seq, t: 'user', parts })

test('all speech is unheard until a message takes it', () => {
  const ev = [speech(1, 'a'), user(2, [{ kind: 'text', text: 'hi' }]), speech(3, 'b')]
  assert.deepEqual(unheard(ev).map((e) => e.seq), [1, 3])
})

test('a speech part takes the speech up to its upTo; later speech waits', () => {
  const ev = [speech(1, 'a'), speech(2, 'b')]
  const p = speechPart(ev, {})!
  assert.equal(p.n, 2); assert.equal(p.from, 1); assert.equal(p.upTo, 2)
  assert.match(p.text, /\] a\n.*\] b$/)
  ev.push(user(3, [p]), speech(4, 'c'))
  assert.deepEqual(unheard(ev).map((e) => e.seq), [4])
  ev.push(user(5, [speechPart(ev, {})!]))
  assert.equal(speechPart(ev, {}), null)
})

test('cleanSegments drops empty text and bad times', () => {
  assert.deepEqual(cleanSegments([{ text: ' hi ', t0: 5, t1: 'x' }, { text: '', t0: 1 }, { text: 'x' }, null]), [{ text: 'hi', t0: 5, t1: 5 }])
  assert.deepEqual(cleanSegments('nope'), [])
})

test('a voice shows your name for it, else the listener guess, else its number', () => {
  const ev: Event[] = [
    { seq: 1, ts: 1, t: 'speech', text: 'a', t0: 1000, t1: 1500, cluster: 'x1-1' },
    { seq: 2, ts: 2, t: 'speech', text: 'b', t0: 2000, t1: 2500, cluster: 'x1-2', speaker: 'Sam Example?' },
    { seq: 3, ts: 3, t: 'speech', text: 'c', t0: 3000, t1: 3500, cluster: 'x1-3' },
  ]
  const p = speechPart(ev, { speakers: { 'x1-1': 'Alex Example' } })!
  assert.match(p.text, /\] Alex Example: a\n.*\] Sam Example\?: b\n.*\] Someone: c$/)
})

test('a voice with no name gets a number from its second line on; before that it is "Someone"', () => {
  const v = (seq: number, cluster: string, speaker?: string): Event => ({ seq, ts: seq, t: 'speech', text: String(seq), t0: seq * 1000, t1: seq * 1000 + 500, cluster, ...(speaker ? { speaker } : {}) })
  const ev = [v(1, 'r-7'), v(2, 'r-40'), v(3, 'r-9', 'Sam Example?'), v(4, 'r-9', 'Sam Example?'), v(5, 'r-40'), v(6, 'r-7'), v(7, 'r-3')]
  const p = speechPart(ev, {})!
  assert.match(p.text, /\] Speaker 2: 1\n.*\] Speaker 1: 2\n.*\] Sam Example\?: 3\n.*\] Sam Example\?: 4\n.*\] Speaker 1: 5\n.*\] Speaker 2: 6\n.*\] Someone: 7$/)
  // A name you give does not move the other numbers; a voice that comes back later gets the next one.
  ev.push(v(8, 'r-3'))
  assert.match(speechPart(ev, { speakers: { 'r-40': 'Alex Example' } })!.text, /\] Speaker 2: 1\n.*\] Alex Example: 2\n(.*\n){4}.*\] Speaker 3: 7\n.*\] Speaker 3: 8$/)
})

test('cleanRoom keeps a sane count and unique names', () => {
  assert.deepEqual(cleanRoom({ count: '3', names: [' Alex ', 'Alex', '', 'Sam'] }), { count: 3, names: ['Alex', 'Sam'] })
  assert.deepEqual(cleanRoom({ count: 0 }), {})
})

test('a fix changes the line; a fix of a line Claude heard goes along as a note, once', () => {
  const ev = [speech(1, 'I call that Phoebe'), speech(2, 'b')]
  const m: any = {}
  fixSpeech(m, ev, 1, 'I call that failure')
  assert.match(speechPart(ev, m)!.text, /\] I call that failure\n/)
  assert.equal(m.speechTold, undefined)
  ev.push(user(3, [speechPart(ev, m)!]))
  fixSpeech(m, ev, 2, 'bee'); fixSpeech(m, ev, 2, 'be')
  assert.deepEqual(m.speechTold, [{ seq: 2, from: 'b', to: 'be' }])
  const p = speechPart(ev, m)!
  assert.equal(p.n, 0); assert.match(p.text, /"b" is "be"/)
  ev.push(user(4, [p]), speech(5, 'c'))
  assert.deepEqual(unheard(ev).map((e) => e.seq), [5])
})

test('a name for one line wins over its voice, and the listener gets it by t0', () => {
  const ev: Event[] = [{ seq: 1, ts: 1, t: 'speech', text: 'a', t0: 1000, t1: 1500, cluster: 'x1-1' }, { seq: 2, ts: 2, t: 'speech', text: 'b', t0: 2000, t1: 2500, cluster: 'x1-1' }]
  const m: any = { speakers: { 'x1-1': 'Alex Example' }, speechWho: { 2: 'Kim Example' } }
  assert.match(speechPart(ev, m)!.text, /Alex Example: a\n.*Kim Example: b$/)
  assert.deepEqual(namedLines(m, ev), [{ t0: 2000, name: 'Kim Example' }])
})

test('a session with plugged ears takes only what was said before', () => {
  assert.ok(hears({}, 5000), 'open unless plugged, also for a listener that chose the session itself')
  assert.ok(hears({ plugged: 6000 }, 5500), 'said before, posted after')
  assert.ok(!hears({ plugged: 6000 }, 6500))
})

test('an automatic turn is due at its words or its minutes, and never without new speech', () => {
  const at = (seq: number, ts: number, text: string): Event => ({ seq, ts, t: 'speech', text, t0: ts, t1: ts + 500 })
  const ev: Event[] = [user(1, [{ kind: 'text', text: 'hi' }])]
  ev[0].ts = 0
  assert.equal(autoTurnDue(ev, { minutes: 1, words: 50 }, 10 * 60_000), null)
  ev.push(at(2, 30_000, 'one two three'))
  assert.equal(autoTurnDue(ev, { minutes: 1 }, 60_000), null)
  // The minutes count from the first line Claude has not heard, not from the last message.
  assert.equal(autoTurnDue(ev, { minutes: 1 }, 90_000), '1 min')
  assert.equal(autoTurnDue(ev, { words: 50 }, 90_000), null)
  ev.push(at(3, 40_000, Array(47).fill('w').join(' ')))
  assert.equal(autoTurnDue(ev, { words: 50 }, 41_000), '50 words')
  // A fix of a line counts its words as fixed.
  assert.equal(autoTurnDue(ev, { words: 50 }, 41_000, { 3: 'short' }), null)
  assert.equal(autoTurnDue(ev, undefined, 10 * 60_000), null)
  // Once a message takes the speech, nothing is due until more comes.
  ev.push({ ...user(4, [speechPart(ev, {})!]), ts: 100_000 })
  assert.equal(autoTurnDue(ev, { minutes: 1, words: 50 }, 10 * 60_000), null)
  ev.push(at(5, 200_000, 'more'))
  assert.equal(autoTurnDue(ev, { minutes: 1 }, 250_000), null)
  assert.equal(autoTurnDue(ev, { minutes: 1 }, 260_000), '1 min')
})

test('cleanAuto turns rules off with 0 or blank and refuses one under its floor', () => {
  assert.deepEqual(cleanAuto({ minutes: '5', words: '' }), { minutes: 5 })
  assert.deepEqual(cleanAuto({ minutes: 0, words: 300 }), { words: 300 })
  assert.equal(cleanAuto({ minutes: 0, words: null }), undefined)
  assert.equal(cleanAuto(null), undefined)
  assert.throws(() => cleanAuto({ minutes: 0.5 }), /1 to/)
  assert.throws(() => cleanAuto({ words: 10 }), /50 to/)
})

const frame = (seq: number, note?: string): Event => ({ seq, ts: seq, t: 'frame', url: `/api/images/f${seq}.jpg`, mediaType: 'image/jpeg', t0: seq * 1000, ...(note ? { note } : {}) })

test('frames of the whiteboard go with the speech, at their time between the lines', () => {
  const ev = [speech(1, 'a'), frame(2, 'left board'), speech(3, 'b')]
  const p = speechPart(ev, {})!
  assert.equal(p.n, 2); assert.equal(p.frames, 1); assert.equal(p.from, 1); assert.equal(p.upTo, 3)
  assert.deepEqual(p.images, [{ url: '/api/images/f2.jpg', mediaType: 'image/jpeg' }])
  assert.match(p.text, /\] a\n\[.*\] \(whiteboard frame 1: left board\)\n.*\] b\n\n\[Codinger\] The whiteboard/)
  ev.push(user(4, [p]))
  assert.equal(speechPart(ev, {}), null)
})

test('frames with no speech go too, and the next part starts after them', () => {
  const ev = [frame(1), frame(2)]
  const p = speechPart(ev, {})!
  assert.equal(p.n, 0); assert.equal(p.frames, 2); assert.equal(p.upTo, 2); assert.equal(p.images!.length, 2)
  assert.match(p.text, /whiteboard frames 1 to 2/)
  ev.push(user(3, [p]), frame(4), speech(5, 'c'))
  assert.deepEqual(unseen(ev).map((e) => e.seq), [4])
  assert.deepEqual(unheard(ev).map((e) => e.seq), [5])
})

test('only the last frames go to Claude; the part takes the earlier ones too', () => {
  const ev = Array.from({ length: MAX_FRAMES + 3 }, (_, i) => frame(i + 1))
  const p = speechPart(ev, {})!
  assert.equal(p.frames, MAX_FRAMES + 3); assert.equal(p.images!.length, MAX_FRAMES)
  assert.equal(p.images!.at(-1)!.url, `/api/images/f${MAX_FRAMES + 3}.jpg`)
  assert.match(p.text, /3 earlier frames are left out/)
  ev.push(user(99, [p]))
  assert.deepEqual(unseen(ev), [])
})

test('cleanFrames takes pictures as data URLs with a time', () => {
  const image = 'data:image/jpeg;base64,AAAA'
  assert.deepEqual(cleanFrames([{ image, t0: 5, note: ' x ' }, { image, t0: 'x' }, { image: 'http://a/b.jpg', t0: 1 }, { image: 'data:image/svg+xml;base64,AAAA', t0: 1 }, null]), [{ image, t0: 5, note: 'x' }])
  assert.deepEqual(cleanFrames([{ image: 'data:image/png;base64,' + 'A'.repeat(7_100_000), t0: 1 }]), [])
  assert.deepEqual(cleanFrames('nope'), [])
})
