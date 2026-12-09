// Changes the page shows at once, before the server answers (a close, a star, a dismiss): on a
// slow connection a row that stays after a tap gets a second tap, which then lands on its neighbour.
// The server's list stays the truth: each pending change lies over it until the server's
// list says the same, and comes off if the call fails.

export type Pending<T> = {
  id: string             // the row it changes
  apply(x: T): T         // the row as the page shows it meanwhile
  done(x: T): boolean    // the server's row has the change
  settled?: number       // when the server said yes
}

// After the server's yes, its list with the change can still be on its way (another connection).
// A list that does not have it this long after is a newer truth: someone changed it back.
export const SETTLE_MS = 5000

// The server's list with the pending changes over it. Takes out of `pending` the ones that
// are done, the ones whose row is gone, and the ones that outlived their yes.
export function overlay<T extends { id: string }>(list: T[], pending: Pending<T>[], now: number): T[] {
  if (!pending.length) return list
  const byId = new Map(list.map((x) => [x.id, x]))
  for (let i = pending.length - 1; i >= 0; i--) {
    const p = pending[i], x = byId.get(p.id)
    if (!x || p.done(x) || (p.settled !== undefined && now - p.settled >= SETTLE_MS)) pending.splice(i, 1)
  }
  if (!pending.length) return list
  return list.map((x) => pending.reduce((y, p) => p.id === x.id ? p.apply(y) : y, x))
}
