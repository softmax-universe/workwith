// Desks on one machine look after each other. A desk that does not come up cannot say so
// itself, so:
//
//   1. deploy/mac/run.sh counts the starts in a row that did not get to a server that listens
//      (start.tries in the data folder); started() and stopped() here end the count. At three,
//      deploy/start-failed.sh sends the alert and files an issue.
//   2. Each desk that a supervisor keeps up (CODINGER_SUPERVISED) writes a card in a folder
//      all the desks of this user share, and asks the others each minute if they answer. One
//      that stays silent for DOWN_AFTER gets a doctor: a session on a desk that is up, with
//      what is known and the rule to repair only what can be undone. One doctor for each time
//      a desk is down, whichever desk sees it first (a claim file next to the card).
//
// CODINGER_DOCTOR=off: this desk starts no doctor (others can still start one for it).
// CODINGER_DESKS: the shared folder (~/.config/codinger/desks).

import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { codingerEnv } from './oldenv.ts'
import { DATA } from './store.ts'

export type Card = { name: string; port: number; data: string; checkout: string; job?: string; pid: number; started: number }
type Ctx = {
  name: string; port: number; checkout: string
  // Start the doctor's session; its id.
  doctor(o: { cwd: string; title: string; prompt: string }): string
  alert(text: string): void
}

const DIR = codingerEnv('DESKS') || path.join(os.homedir(), '.config', 'codinger', 'desks')
const TRIES = path.join(DATA, 'start.tries')
const TICK = 60_000
export const DOWN_AFTER = 5  // ticks with no answer: longer than a restart with a build
const idOf = (data: string) => createHash('sha1').update(path.resolve(data)).digest('hex').slice(0, 12)
const ME = idOf(DATA)
const cardFile = (id: string) => path.join(DIR, `${id}.json`)
const claimFile = (id: string) => path.join(DIR, `${id}.doctor`)

// The server stopped because it was asked to: not a failed start.
export function stopped() { fs.rmSync(TRIES, { force: true }) }

// deploy/mac/install.sh copies run.sh to the data folder once, so a desk would keep the one it
// was installed with. A copy that is a version this repo shipped (and nobody changed) is
// replaced by the checkout's; launchd runs it at the next start.
const SHIPPED_RUN_SH = ['37856057590847cc4cd1c050d26aa2e3eeff225f482df2bc69c94e33a8987f6a']
export function refreshRunSh(checkout: string, data = DATA): boolean {
  try {
    const mine = fs.readFileSync(path.join(data, 'run.sh'))
    if (!SHIPPED_RUN_SH.includes(createHash('sha256').update(mine).digest('hex'))) return false
    fs.writeFileSync(path.join(data, 'run.sh'), fs.readFileSync(path.join(checkout, 'deploy', 'mac', 'run.sh')), { mode: 0o755 })
    console.log('[desks] run.sh in the data folder is now the one of this checkout')
    return true
  } catch { return false /* no run.sh: not installed by deploy/mac */ }
}

export function cards(dir = DIR): (Card & { id: string })[] {
  let files: string[] = []
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')) } catch { /* nobody wrote one */ }
  const out: (Card & { id: string })[] = []
  for (const f of files) {
    try {
      const c = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Card
      if (Number.isInteger(c.port) && typeof c.data === 'string') out.push({ ...c, id: f.slice(0, -5) })
    } catch { /* half written */ }
  }
  return out
}

// Any answer counts, also a refusal: the question is whether a server is there.
async function answers(port: number): Promise<boolean> {
  try { await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5000), redirect: 'manual' }); return true } catch { return false }
}

function tail(file: string, lines: number): string {
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const size = fs.fstatSync(fd).size, n = Math.min(size, 16_384), b = Buffer.alloc(n)
      fs.readSync(fd, b, 0, n, size - n)
      return b.toString('utf8').split('\n').filter((l) => l.trim()).slice(-lines).map((l) => l.slice(0, 400)).join('\n')
    } finally { fs.closeSync(fd) }
  } catch { return '' }
}

export function doctorPrompt(c: Card, o: { by: string; minutes: number; log: string; card: string }): string {
  return `[Codinger] The desk "${c.name}" on this machine has not answered on port ${c.port} for ${o.minutes} minutes. This desk (${o.by}) started you to find out why and to get it up again. Nobody asked for this session, so write your report for a person who reads it later with no context.

What is known:
- Port: ${c.port} (http://127.0.0.1:${c.port}/)
- Data folder: ${c.data} (start log: launchd.log; server log: server.log; settings: desk.env; start script: run.sh; lock: server.pid)
- Checkout: ${c.checkout}
- ${c.job ? `Supervisor job: ${c.job} (launchctl print gui/$(id -u)/${c.job} shows its runs and its last exit code)` : 'Supervisor job: not known'}
- It last started ${new Date(c.started).toISOString()} as pid ${c.pid}
- Its card: ${o.card}

The end of its start log:
${o.log ? o.log.split('\n').map((l) => `    ${l}`).join('\n') : '    (empty, or not readable)'}

Rules:
1. Look first: is the port answered now, does the process run, what do the logs and the supervisor say. If it answers again, say so and stop.
2. You may do a repair that can be undone and that touches only this desk: remove a lock that names a process that is not a Codinger server, start its supervisor job again, install its packages. Say exactly what you did.
3. Do not delete or change its data (sessions, transcripts, settings), do not change or reset its checkout, and do not stop other processes. If the repair needs that, or you are not sure, stop and ask.
4. If the desk was stopped or removed on purpose (its job is gone, its checkout is gone), repair nothing: say so, and offer to delete its card so that no desk asks about it again.
5. If the cause is a fault in Codinger itself, file it with the file_issue tool, with how to see it again. Keep names of people and other personal data out of the issue.

End with: what was wrong, what you did, whether the desk answers now, and what a person must still do.`
}

export function watchDesks(ctx: Ctx) {
  // A server that listens for a minute started well: run.sh's count ends.
  setTimeout(() => fs.rmSync(TRIES, { force: true }), 60_000).unref()
  // Only a desk that something keeps up: a dev server or a test comes and goes.
  if (codingerEnv('SUPERVISED') !== '1') return
  try {
    fs.mkdirSync(DIR, { recursive: true })
    const card: Card = { name: ctx.name, port: ctx.port, data: path.resolve(DATA), checkout: ctx.checkout, job: process.env.XPC_SERVICE_NAME || undefined, pid: process.pid, started: Date.now() }
    fs.writeFileSync(cardFile(ME), JSON.stringify(card, null, 1))
    fs.rmSync(claimFile(ME), { force: true })
  } catch (e) { console.warn('[desks] no card:', (e as Error).message); return }
  if (/^(off|0|false|no)$/i.test(codingerEnv('DOCTOR') ?? '')) return

  const silent = new Map<string, number>()
  let ticking = false
  setInterval(async () => {
    if (ticking) return
    ticking = true
    try {
      for (const c of cards()) {
        if (c.id === ME) continue
        if (await answers(c.port)) {
          // Up again: the next time it is down is a new case.
          silent.delete(c.id)
          fs.rmSync(claimFile(c.id), { force: true })
          continue
        }
        const n = (silent.get(c.id) ?? 0) + 1
        silent.set(c.id, n)
        if (n !== DOWN_AFTER) continue
        // wx: only the first desk to see it starts a doctor.
        try { fs.writeFileSync(claimFile(c.id), JSON.stringify({ by: ctx.name, at: Date.now() }), { flag: 'wx' }) } catch { continue }
        const minutes = Math.round(DOWN_AFTER * TICK / 60_000)
        try {
          const cwd = fs.existsSync(c.checkout) ? c.checkout : os.homedir()
          const sid = ctx.doctor({ cwd, title: `Doctor: ${c.name} does not answer`, prompt: doctorPrompt(c, { by: ctx.name, minutes, log: tail(path.join(c.data, 'launchd.log'), 25), card: cardFile(c.id) }) })
          console.log(`[desks] ${c.name} (port ${c.port}) is silent: doctor session ${sid}`)
          ctx.alert(`The desk ${c.name} has not answered for ${minutes} minutes. ${ctx.name} started a session to look at it: "Doctor: ${c.name} does not answer".`)
        } catch (e) {
          console.warn('[desks] no doctor:', (e as Error).message)
          ctx.alert(`The desk ${c.name} has not answered for ${minutes} minutes, and ${ctx.name} could not start a session to look at it.`)
        }
      }
    } finally { ticking = false }
  }, TICK).unref()
}
