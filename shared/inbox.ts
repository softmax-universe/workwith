// The lead's drafts for a session (SessionMeta.inbox), and the questions and
// items they can reply to. Both the server (auto-send, the lead's tools) and
// the browser (the reply tray) turn drafts into the parts of one message.

import { itemsOf, type Item } from './blocks.ts'
import type { Event, InboxItem, Part } from './types.ts'

export type OpenItem = Item & { key: string }

// Questions and items in Claude's text since the user last spoke, keyed like
// the browser keys them ("<seq>.<block>:<id>"). Before them, the items marked critical
// that earlier turns left and nobody closed (carriedCritical).
export function openItemsOf(events: Event[]): OpenItem[] {
  const out: OpenItem[] = []
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e.t === 'user') break
    if (e.t !== 'assistant' || e.synthetic) continue
    const here: OpenItem[] = []
    e.blocks.forEach((b, j) => { if (b.type === 'text') for (const it of itemsOf(b.text)) here.push({ ...it, key: `${e.seq}.${j}:${it.id}` }) })
    out.unshift(...here)
  }
  return [...carriedCritical(events), ...out]
}

// Where the conversation last started fresh (/clear): what Claude wrote before it, it no longer knows.
export const clearedAt = (events: Event[]): number => events.findLastIndex((e) => e.t === 'notice' && e.text.startsWith('Conversation cleared'))

// A comment on an item marked critical counts only with text in it, not a reaction alone.
export const hasWords = (text: string): boolean => /[\p{L}\p{N}]/u.test(text)

// The keys of the items that a message closes: a comment with text, an answer, Done, or set aside.
function closedBy(parts: Part[]): string[] {
  return parts.flatMap((p) =>
    p.kind === 'note' && p.itemKey && hasWords(p.text) ? [p.itemKey]
    : p.kind === 'answer' && (p.choices?.length || p.text.trim() || p.images?.length) ? [p.askKey]
    : p.kind === 'done' || p.kind === 'dismiss' ? p.items.map((i) => i.key) : [])
}

// As in the browser (items.ts): a reply inside an item counts for the items around it, innermost first.
function closeParents(items: OpenItem[], closed: Set<string>): void {
  for (const it of [...items].reverse()) {
    if (!it.parent || !closed.has(it.key)) continue
    closed.add(`${it.key.slice(0, it.key.indexOf(':'))}:${it.parent}`)
  }
}

// The items marked critical from before the last message that no message closed. A message
// that does not answer such an item goes in all the same (from the user, another session, the
// lead), and the item stays open, in red, until the user comments on it.
export function carriedCritical(events: Event[]): OpenItem[] {
  const last = events.findLastIndex((e) => e.t === 'user')
  const items: OpenItem[] = [], closed = new Set<string>()
  for (let i = clearedAt(events) + 1; i <= last; i++) {
    const e = events[i]
    if (e.t === 'user') for (const k of closedBy(e.parts)) closed.add(k)
    else if (e.t === 'assistant' && !e.synthetic) e.blocks.forEach((b, j) => {
      if (b.type === 'text' && b.text.includes('critical')) for (const it of itemsOf(b.text)) items.push({ ...it, key: `${e.seq}.${j}:${it.id}` })
    })
  }
  closeParents(items, closed)
  return items.filter((i) => i.kind === 'consider' && i.critical && !closed.has(i.key))
}

// The parts of one message, in the order the browser sends your own replies:
// answers and replies, then done, then set aside, then plain text.
export function inboxParts(items: InboxItem[]): Part[] {
  const parts: Part[] = []
  for (const i of items) {
    if (i.kind === 'answer' && i.key) parts.push({ kind: 'answer', askKey: i.key, question: i.label ?? '', choices: i.choices ?? [], text: i.text, ...(i.draft ? { draft: i.draft } : {}) })
    // No anchor pieces: the reply is to the whole item, not to a passage in it.
    else if (i.kind === 'reply' && i.key) parts.push({ kind: 'note', quote: i.label ?? '', text: i.text, itemKey: i.key, whole: true, anchor: { msg: i.key.split(':')[0], pieces: [] } })
  }
  const done = items.filter((i) => i.kind === 'done' && i.key).map((i) => ({ key: i.key!, label: i.label ?? '', ...(i.text.trim() ? { text: i.text.trim() } : {}) }))
  if (done.length) parts.push({ kind: 'done', text: '', items: done })
  const dismissed = items.filter((i) => i.kind === 'dismiss' && i.key).map((i) => ({ key: i.key!, label: i.label ?? '' }))
  if (dismissed.length) parts.push({ kind: 'dismiss', text: '', items: dismissed })
  const text = items.filter((i) => !i.kind || i.kind === 'text').map((i) => i.text.trim()).filter(Boolean).join('\n\n')
  if (text) parts.push({ kind: 'text', text })
  return parts
}

// One line per draft, for the lead and for card labels.
export function inboxLabel(i: InboxItem): string {
  const on = i.label ? ` "${i.label.slice(0, 80)}"` : ''
  return i.kind === 'answer' ? `answer to${on}` : i.kind === 'reply' ? `reply to${on}` : i.kind === 'done' ? `done:${on}` : i.kind === 'dismiss' ? `set aside:${on}` : 'message'
}

// The open items marked critical that parts (a message on its way in) do not answer: an item
// needs a comment with text (not only a reaction) or Done, or an answer to a question inside it.
export function criticalUnanswered(events: Event[], parts: Part[]): OpenItem[] {
  const answered = new Set(closedBy(parts))
  const items = openItemsOf(events)
  closeParents(items, answered)
  return items.filter((i) => i.kind === 'consider' && i.critical && !answered.has(i.key))
}
