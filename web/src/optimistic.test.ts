import { test } from 'node:test'
import assert from 'node:assert/strict'
import { overlay, SETTLE_MS, type Pending } from './optimistic.ts'

type Row = { id: string; archived: boolean }
const archive = (id: string): Pending<Row> => ({ id, apply: (x) => ({ ...x, archived: true }), done: (x) => x.archived })
const rows = (): Row[] => [{ id: 'a', archived: false }, { id: 'b', archived: false }]

test('a pending change shows over the list of the server', () => {
  const pending = [archive('a')]
  assert.deepEqual(overlay(rows(), pending, 0), [{ id: 'a', archived: true }, { id: 'b', archived: false }])
  assert.equal(pending.length, 1)
})

test('it stays over a list that is older than the change', () => {
  const pending = [archive('a')]
  overlay(rows(), pending, 0)
  assert.equal(overlay(rows(), pending, 100)[0].archived, true)
})

test('it comes off when the list of the server has the change', () => {
  const pending = [archive('a')]
  const list = [{ id: 'a', archived: true }, { id: 'b', archived: false }]
  assert.equal(overlay(list, pending, 0), list)
  assert.equal(pending.length, 0)
})

test('it comes off when its row is gone', () => {
  const pending = [archive('c')]
  overlay(rows(), pending, 0)
  assert.equal(pending.length, 0)
})

test('after the yes of the server, a list without the change wins in the end', () => {
  const pending = [{ ...archive('a'), settled: 1000 }]
  assert.equal(overlay(rows(), pending, 1000 + SETTLE_MS - 1)[0].archived, true)
  assert.equal(overlay(rows(), pending, 1000 + SETTLE_MS)[0].archived, false)
  assert.equal(pending.length, 0)
})

test('two changes to one row both show', () => {
  type R = { id: string; inbox: string[] }
  const drop = (id: string, item: string): Pending<R> => ({ id, apply: (x) => ({ ...x, inbox: x.inbox.filter((i) => i !== item) }), done: (x) => !x.inbox.includes(item) })
  const pending = [drop('a', 'x'), drop('a', 'y')]
  assert.deepEqual(overlay([{ id: 'a', inbox: ['x', 'y', 'z'] }], pending, 0), [{ id: 'a', inbox: ['z'] }])
  // The server took one: the other still shows as gone.
  assert.deepEqual(overlay([{ id: 'a', inbox: ['y', 'z'] }], pending, 0), [{ id: 'a', inbox: ['z'] }])
  assert.equal(pending.length, 1)
})
