// npm test. Which speech Claude has not heard yet (shared/listen.ts, server/listen.ts).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { unheard } from '../shared/listen.ts'
import { cleanSegments, speechPart } from './listen.ts'
import type { Event } from '../shared/types.ts'

const speech = (seq: number, text: string): Event => ({ seq, ts: seq, t: 'speech', text, t0: seq * 1000, t1: seq * 1000 + 500 })
const user = (seq: number, parts: any[]): Event => ({ seq, ts: seq, t: 'user', parts })

test('all speech is unheard until a message takes it', () => {
  const ev = [speech(1, 'a'), user(2, [{ kind: 'text', text: 'hi' }]), speech(3, 'b')]
  assert.deepEqual(unheard(ev).map((e) => e.seq), [1, 3])
})

test('a speech part takes the speech up to its upTo; later speech waits', () => {
  const ev = [speech(1, 'a'), speech(2, 'b')]
  const p = speechPart(ev)!
  assert.equal(p.n, 2); assert.equal(p.from, 1); assert.equal(p.upTo, 2)
  assert.match(p.text, /\] a\n.*\] b$/)
  ev.push(user(3, [p]), speech(4, 'c'))
  assert.deepEqual(unheard(ev).map((e) => e.seq), [4])
  ev.push(user(5, [speechPart(ev)!]))
  assert.equal(speechPart(ev), null)
})

test('cleanSegments drops empty text and bad times', () => {
  assert.deepEqual(cleanSegments([{ text: ' hi ', t0: 5, t1: 'x' }, { text: '', t0: 1 }, { text: 'x' }, null]), [{ text: 'hi', t0: 5, t1: 5 }])
  assert.deepEqual(cleanSegments('nope'), [])
})
