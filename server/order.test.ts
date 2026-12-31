import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shownOrder } from '../shared/order.ts'
import type { Event } from '../shared/types.ts'

const user = (seq: number, ts: number) => ({ seq, ts, t: 'user', parts: [] }) as unknown as Event
const said = (seq: number, ts: number, began?: number) => ({ seq, ts, t: 'assistant', msgId: `m${seq}`, blocks: [], ...(began ? { began } : {}) }) as unknown as Event
const seqs = (events: Event[]) => shownOrder(events).map((e) => e.seq)

test('a message sent while Claude writes shows below what Claude wrote then', () => {
  // 3 and 4 are blocks of one call that began at 150, before message 2 (and its notice) at 200.
  const notice = { seq: 5, ts: 201, t: 'notice', text: 'Sent late', level: 'info' } as Event
  assert.deepEqual(seqs([user(1, 100), said(2, 140, 110), user(3, 200), notice, said(6, 300, 150), said(7, 310, 150), said(8, 400, 320)]), [1, 2, 6, 7, 3, 5, 8])
})

test('other events keep their order', () => {
  // The call began after the message; an event with no start time stays; a notice alone does not move.
  assert.deepEqual(seqs([user(1, 100), said(2, 300, 150), user(3, 400), said(4, 500)]), [1, 2, 3, 4])
  const notice = { seq: 2, ts: 200, t: 'notice', text: 'x', level: 'info' } as Event
  assert.deepEqual(seqs([user(1, 100), said(3, 150, 110), notice, said(4, 300, 120)]), [1, 3, 2, 4])
})
