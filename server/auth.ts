// Signing Claude Code in, from the browser. Sessions run on your Claude Code
// login; when it is missing or has expired, `claude auth login` runs here. It
// opens the sign-in page itself and finishes on its own; if that fails, the
// page it prints shows a code, which you paste into Codinger and we pass on.

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import os from 'node:os'
import type { AuthState } from '../shared/types.ts'
import { alert } from './alert.ts'
import { noLogin, planEnv, signedIn as backOnPlan } from './billing.ts'
import { codingerEnv } from './oldenv.ts'

// The Claude Code binary.
export const CLAUDE = codingerEnv('CLAUDE') ?? 'claude'
// Errors that mean the login is gone, as Claude Code words them.
export const AUTH_ERROR = /Failed to authenticate|OAuth (session|token)|not logged in|Please run \/login|Invalid API key|authentication_failed|invalid_grant/i
// A sign-in that just worked and failed again at once would loop; then wait for the button.
const LOOP_MS = 60_000
// While the login does not work, how often to check whether someone signed in another way
// (`claude auth login` in a terminal): sessions then run again with no click here.
const PROBE_MS = 2 * 60_000
// On the plan, with no API key in the env (childEnv), the API's "no credit" answer means the
// login has gone stale: the server no longer ties it to the subscription, and bills a $0
// API balance. Sign in again, and say so in place of the bare error.
export const STALE_LOGIN = /Credit balance is too low/i
export const STALE_LOGIN_TEXT = "Claude Code's login on this desk no longer bills to your plan: the API answered \"Credit balance is too low\". Sign in again from the bar at the top; the message then goes again."

let auth: AuthState = { state: 'ok' }
let proc: ChildProcess | null = null
let lastSignIn = 0
let onChange: (a: AuthState) => void = () => {}
let onSignedIn: () => number = () => 0
let probeTimer: NodeJS.Timeout | null = null
// The login stopped working, and no alert has said it works again.
let down = false

// failed: sessions whose last turn failed for want of a login (maybe before this start). A
// stale login still says it is logged in, so then a small call finds out if it works now.
export function initAuth(o: { change(a: AuthState): void; signedIn(): number; failed(): boolean }) {
  onChange = o.change
  onSignedIn = o.signedIn
  execFile(CLAUDE, ['auth', 'status'], { env: planEnv(childEnv()), timeout: 20_000, windowsHide: true }, (_err, out) => {
    let loggedIn = true
    try { loggedIn = JSON.parse(out).loggedIn !== false } catch { /* unknown: assume fine */ }
    if (!loggedIn) { noLogin(); needed() }
    else if (o.failed()) probe()
  })
}

export const authState = () => auth

function set(a: AuthState) {
  auth = a
  onChange(a)
  if (a.state === 'ok') { if (probeTimer) clearInterval(probeTimer); probeTimer = null }
  else probeTimer ??= setInterval(probe, PROBE_MS)
}

// One small call on the plan: does the login work? Works: sessions that failed go again.
// Fails for want of a login: sign in. Fails some other way (no network): try again later.
let probing = false
export function probe() {
  if (probing) return
  probing = true
  execFile(CLAUDE, ['-p', 'Reply with the word ok.', '--model', 'haiku', '--no-session-persistence', '--strict-mcp-config'],
    { env: planEnv(childEnv()), cwd: os.tmpdir(), timeout: 60_000, windowsHide: true }, (err, out, errOut) => {
      probing = false
      const text = `${out}\n${errOut}`
      if (!err) { signedIn(); return }
      if (STALE_LOGIN.test(text)) needed('stale')
      else if (AUTH_ERROR.test(text)) needed()
    })
}

// The login works (again): the desk on the plan, and what failed goes again.
function signedIn() {
  if (proc) { const p = proc; proc = null; p.kill('SIGTERM') }
  backOnPlan()
  if (auth.state !== 'ok') set({ state: 'ok' })
  const n = onSignedIn()
  if (down) {
    down = false
    alert(`Claude Code's login works again.${n ? ` ${n} session${n === 1 ? '' : 's'} that failed for want of it run${n === 1 ? 's' : ''} again.` : ''}`, { tags: 'white_check_mark' })
  }
}

export function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  // Never bill per token: without these, claude uses your subscription login.
  delete env.ANTHROPIC_API_KEY
  delete env.ANTHROPIC_AUTH_TOKEN
  // Don't let the child think it is nested inside another Claude Code.
  delete env.CLAUDECODE
  delete env.CLAUDE_CODE_ENTRYPOINT
  // The desk's own settings stay with the desk: a dev server or a test that a session
  // starts must not find this desk's data folder (CODINGER_HOME) and sweep its sessions,
  // nor take its PORT.
  for (const k of Object.keys(env)) if (/^CODIN(G)?ER_/.test(k)) delete env[k]
  delete env.PORT
  return env
}

// The login is missing at start, or a turn failed for want of it: sign in.
// Nothing else starts a sign-in by itself. stale: the login is there, but bills $0 credits.
export function needed(why: 'missing' | 'stale' = 'missing') {
  if (!down) {
    down = true
    alert(why === 'stale'
      ? `Claude Code's login on this desk is stale: the API bills its requests to a $0 credit balance ("Credit balance is too low"), not the plan. Sessions can't run. Sign in again on the desk.`
      : `Claude Code is signed out on this desk, so sessions can't run. Sign in again on the desk.`, { priority: 'high', tags: 'warning' })
  }
  if (proc) return
  if (Date.now() - lastSignIn < LOOP_MS) { set({ state: 'needed' }); return }
  startLogin()
}

export function startLogin() {
  if (proc) return
  const p = spawn(CLAUDE, ['auth', 'login'], { env: planEnv(childEnv()), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  proc = p
  let out = ''
  set({ state: 'pending' })
  const read = (d: Buffer) => {
    out = (out + d.toString('utf8')).slice(-8000)
    // The link comes wrapped in a terminal hyperlink escape; take the bare URL.
    const url = /https:\/\/[^\s\x07\x1b]+/.exec(out)?.[0]
    if (url && url !== auth.url && auth.state === 'pending') set({ state: 'pending', url })
  }
  p.stdout!.on('data', read)
  p.stderr!.on('data', read)
  p.stdin!.on('error', () => {})
  p.on('error', (e) => { proc = null; set({ state: 'failed', error: e.message }) })
  p.on('exit', (code) => {
    if (proc !== p) return
    proc = null
    if (code === 0) { lastSignIn = Date.now(); signedIn() }
    else if (auth.state === 'pending') {
      const tail = out.replace(/\x1b\][^\x07]*\x07|\x1b\[[\d;]*m/g, '').trim().split('\n').filter((l) => !/Paste code|browser|visit:/i.test(l)).slice(-3).join(' ')
      set({ state: 'failed', error: tail || `claude auth login exited with code ${code}` })
    }
  })
}

export function submitCode(code: string) {
  if (!proc) throw new Error('No sign-in is running')
  proc.stdin!.write(code.trim() + '\n')
}

export function cancelLogin() {
  const p = proc
  proc = null
  p?.kill('SIGTERM')
  set({ state: 'needed' })
}
