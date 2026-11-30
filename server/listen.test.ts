// npm test. Which speech Claude has not heard yet (shared/listen.ts, server/listen.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unheard } from '../shared/listen.ts'
import { cleanRoom, cleanSegments, fixSpeech, namedLines, speechPart } from './listen.ts'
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
  assert.match(p.text, /\] Alex Example: a\n.*\] Sam Example\?: b\n.*\] Speaker 3: c$/)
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
