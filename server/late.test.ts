import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lateHidden, lateNotice, lateText } from '../shared/late.ts'
import { NET_ERROR } from './netwatch.ts'

test('lateText rounds to one unit', () => {
  assert.equal(lateText(45_000), '45 seconds')
  assert.equal(lateText(3 * 60_000), '3 minutes')
  assert.equal(lateText(60 * 60_000), '60 minutes')
  assert.equal(lateText(2 * 3_600_000), '2 hours')
  assert.equal(lateText(3 * 86_400_000), '3 days')
})

test('the notice and the note for Claude name the delay and why', () => {
  const l = { ms: 14 * 60_000, why: 'the connection was down' }
  assert.equal(lateNotice(l), 'Sent 14 minutes late: the connection was down.')
  assert.match(lateHidden(l, new Date('2026-12-15T10:20:00')), /^\(This message was written 14 minutes before it reached you, at 10:06: the connection was down\.\)$/)
})

test('NET_ERROR knows Claude Code\'s network errors, not others', () => {
  assert.match("API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)", NET_ERROR)
  assert.match('API Error: Connection error.', NET_ERROR)
  assert.doesNotMatch('API Error: 529 Overloaded', NET_ERROR)
  assert.doesNotMatch('Claude AI usage limit reached', NET_ERROR)
})
