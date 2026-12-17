import { test } from 'node:test'
import assert from 'node:assert/strict'
import { carriedCritical, criticalUnanswered, openItemsOf } from '../shared/inbox.ts'
import type { Event, Part } from '../shared/types.ts'

let seq = 0
const says = (text: string) => ({ t: 'assistant', seq: ++seq, ts: 0, blocks: [{ type: 'text', text }] }) as unknown as Event
const user = (parts: Part[], from?: string) => ({ t: 'user', seq: ++seq, ts: 0, parts, ...(from ? { from } : {}) }) as unknown as Event
const text = (t: string): Part => ({ kind: 'text', text: t })
const CRIT = '<consider title="The feed still runs" critical>\nIt costs money.\n</consider>'
const keyOf = (e: Event) => `${e.seq}.0:c1`

test('an item marked critical stays open past a message that does not answer it', () => {
  const a = says(CRIT)
  const ev = [a, user([text('a note from another session')], 'mail'), says('Noted.\n\n<consider title="A plain item">\nx\n</consider>')]
  assert.deepEqual(carriedCritical(ev).map((i) => i.key), [keyOf(a)])
  assert.deepEqual(openItemsOf(ev).map((i) => i.label), ['The feed still runs', 'A plain item'])
  // A later message goes past the plain item, not past the critical one.
  ev.push(user([text('go on')]), says('OK'))
  assert.deepEqual(openItemsOf(ev).map((i) => i.label), ['The feed still runs'])
})

test('a comment with text, Done, or an answer inside closes it; a reaction does not', () => {
  const a = says(CRIT)
  const note = (t: string): Part => ({ kind: 'note', text: t, quote: '', itemKey: keyOf(a), anchor: { msg: '', pieces: [] } }) as Part
  assert.equal(carriedCritical([a, user([note('👍')])]).length, 1)
  assert.equal(carriedCritical([a, user([text('x')]), says('y'), user([note('Stop it')])]).length, 0)
  assert.equal(carriedCritical([a, user([{ kind: 'done', text: '', items: [{ key: keyOf(a), label: '' }] }])]).length, 0)
  const b = says('<consider title="Pick" critical>\n<ask id="x">\nWhich?\n- A\n</ask>\n</consider>')
  const askKey = openItemsOf([b]).find((i) => i.kind === 'ask')!.key
  assert.equal(carriedCritical([b, user([{ kind: 'answer', askKey, question: '', choices: ['A'], text: '' }])]).length, 0)
  assert.equal(criticalUnanswered([a], [text('hello')]).length, 1)
  assert.equal(criticalUnanswered([a], [note('Stop it')]).length, 0)
})

test('/clear ends it: Claude no longer knows the item', () => {
  const ev = [says(CRIT), user([text('/clear')]), { t: 'notice', seq: ++seq, ts: 0, text: 'Conversation cleared. Claude starts fresh from here.', level: 'info' } as unknown as Event]
  assert.equal(carriedCritical(ev).length, 0)
})
