// Alerts for whoever runs the desk: sessions can't run (the login is gone or stale), or they
// bill per token (server/billing.ts). Each alert goes to
//   CODINGER_NTFY       an ntfy topic ("codinger-ada-x7k2", on ntfy.sh) or a full topic URL
//   CODINGER_ALERT_CMD  a shell command, with the text in CODINGER_ALERT_TEXT
// and to the server log. The desk's name (CODINGER_AGENT_NAME) is the title.

import { spawn } from 'node:child_process'
import { codingerEnv } from './oldenv.ts'

export function alert(text: string, o: { priority?: 'high' | 'default'; tags?: string } = {}) {
  console.log(`[alert] ${text}`)
  const title = codingerEnv('AGENT_NAME') || 'Codinger'
  const ntfy = codingerEnv('NTFY')?.trim()
  if (ntfy) {
    const url = /^https?:\/\//.test(ntfy) ? ntfy : `https://ntfy.sh/${ntfy}`
    fetch(url, { method: 'POST', body: text, headers: { Title: title, Priority: o.priority ?? 'default', ...(o.tags ? { Tags: o.tags } : {}) }, signal: AbortSignal.timeout(15_000) })
      .then((r) => { if (!r.ok) console.error(`[alert] ntfy answered ${r.status}`) })
      .catch((e) => console.error('[alert] ntfy failed:', e.message))
  }
  const cmd = codingerEnv('ALERT_CMD')
  if (cmd) {
    const p = spawn('/bin/sh', ['-c', cmd], { env: { ...process.env, CODINGER_ALERT_TEXT: text }, stdio: 'ignore', detached: true })
    p.on('error', (e) => console.error('[alert] command failed:', e.message))
    p.unref()
  }
}
