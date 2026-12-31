// The order the transcript shows the events in. A message that somebody sends while Claude
// writes cannot be what Claude answers there: the call began before the message (`began`).
// Such a message shows below that answer, where Claude takes it in, not above it.

import type { Event } from './types.ts'

export function shownOrder(events: Event[]): Event[] {
  const out: Event[] = []
  for (const e of events) {
    let p = out.length
    if (e.t === 'assistant' && e.began) {
      // Back over the messages sent since the call began, and the notices with them.
      while (p > 0 && (out[p - 1].t === 'user' || out[p - 1].t === 'notice') && out[p - 1].ts > e.began) p--
      if (!out.slice(p).some((x) => x.t === 'user')) p = out.length
    }
    out.splice(p, 0, e)
  }
  return out
}
