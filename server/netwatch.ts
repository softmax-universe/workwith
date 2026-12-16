// The model's API could not be reached (no network, DNS down): Claude Code retries for a few
// minutes, then ends the turn with an error. The message then waits here, and goes again once
// the API answers. Each session that waits asks onBack; this file only watches the network.

export const NET_ERROR = /Can't reach the API server|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|Connection error|fetch failed/i

const EVERY_MS = 10_000
const waiting = new Set<() => void>()
let timer: NodeJS.Timeout | null = null

// Any answer from the API's host (even a 404) means the network is back.
async function reachable(): Promise<boolean> {
  const base = process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com'
  try { await fetch(base, { method: 'HEAD', signal: AbortSignal.timeout(5000) }); return true } catch { return false }
}

async function check() {
  timer = null
  if (!waiting.size) return
  if (await reachable()) {
    const all = [...waiting]
    waiting.clear()
    for (const f of all) { try { f() } catch (e) { console.error('[netwatch]', e) } }
  } else timer = setTimeout(check, EVERY_MS)
}

// Call back once the API answers again.
export function whenOnline(f: () => void) {
  waiting.add(f)
  timer ??= setTimeout(check, 2000)
}
