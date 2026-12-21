// The screen of this machine, for a desk on a shared computer in a room: people reach the desk
// from their own computers, and the machine's screen is one that everyone in the room sees.
// "Put up on the screen" (a button on an artifact, and the show_on_screen tool) shows a page
// there, full screen.
//
// What shows is a page of the desk's own, the stage (/screen): a browser on this machine opens
// it once, as a full-screen window with no bars, and it follows the desk from then on (server-sent
// events): the desk tells it what to frame, and to close. A stage that someone opened by hand,
// in any browser that reaches the desk (a TV's), serves as well.

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import type http from 'node:http'
import path from 'node:path'
import type { ScreenShow, ScreenState } from '../shared/artifacts.ts'
import { codingerEnv } from './oldenv.ts'

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin'
// CODINGER_SCREEN=1: there is a screen, whatever the machine says (a TV behind an adapter).
const FORCED = codingerEnv('SCREEN') === '1'
// The screen setting: this desk is on a shared machine in a room. Off, the desk offers nothing
// for the screen (a laptop has one too, and it is its owner's).
let on: () => boolean = () => false

let file: string | null = null
let profile = ''
let showing: ScreenShow | null = null
let found: { screen: boolean; name?: string; locked?: boolean; idleAt?: number } = { screen: false }
let heard: number | undefined
const stages = new Set<http.ServerResponse>()

const run = (cmd: string, args: string[]) => new Promise<string | null>((res) =>
  execFile(cmd, args, { timeout: 3000, windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => res(err ? null : String(out))))

// Is a screen plugged in, is it locked, and when did someone last touch the machine? A Mac with
// no screen still has a display of its own making (for Screen Sharing): only a real one has
// DisplayAttributes in the registry.
async function look() {
  if (MAC) {
    const [disp, hid, root] = await Promise.all([
      run('/usr/sbin/ioreg', ['-r', '-k', 'DisplayAttributes', '-d', '1']),
      run('/usr/sbin/ioreg', ['-c', 'IOHIDSystem', '-d', '4']),
      run('/usr/sbin/ioreg', ['-n', 'Root', '-d', '1']),
    ])
    const idle = hid?.match(/"HIDIdleTime" = (\d+)/)
    const users = root?.match(/"IOConsoleUsers" = \((.*)\)/)?.[1]
    found = {
      screen: !!disp?.includes('DisplayAttributes'),
      name: disp?.match(/"ProductName"="([^"]+)"/)?.[1],
      locked: users == null ? undefined : /CGSSessionScreenIsLocked"?=Yes/.test(users) || !/kCGSSessionOnConsoleKey"?=Yes/.test(users),
      idleAt: idle ? Date.now() - Number(idle[1]) / 1e6 : undefined,
    }
  } else if (!WIN) {
    // Linux: a connector with a screen on it, and a desktop to open a window on.
    let screen = false
    try { screen = fs.readdirSync('/sys/class/drm').some((c) => { try { return fs.readFileSync(`/sys/class/drm/${c}/status`, 'utf8').trim() === 'connected' } catch { return false } }) } catch { /* none */ }
    found = { screen: screen && !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY) }
  }
  if (FORCED) found.screen = true
}

// index.ts names the file that keeps what shows (a stage outlives a restart of the desk) and the
// folder of the stage's browser profile.
export function startScreen(o: { file: string; profile: string; on(): boolean }) {
  on = o.on
  file = o.file
  profile = o.profile
  try { showing = JSON.parse(fs.readFileSync(o.file, 'utf8')).showing ?? null } catch { /* nothing shows */ }
  void look()
  setInterval(() => void look(), 60_000).unref()
}

export const hasScreen = () => on() && (found.screen || stages.size > 0)
export const screenState = (): ScreenState => ({
  screen: hasScreen(), name: found.name, locked: found.locked,
  idle: found.idleAt == null ? undefined : Math.max(0, Math.round((Date.now() - found.idleAt) / 1000)),
  heard, showing, stages: stages.size,
})
// The listener heard speech: someone is in the room.
export function roomHeard(at: number) { heard = Math.max(heard ?? 0, Math.min(at, Date.now())) }

function set(s: ScreenShow | null) {
  showing = s
  if (file) fs.writeFileSync(file, JSON.stringify({ showing }))
  tell()
}

// ---- the stage ----------------------------------------------------------------------

const line = (artifactsPort: number) => `data: ${JSON.stringify({ showing, port: artifactsPort })}\n\n`
let port = 0
function tell() { for (const r of stages) r.write(line(port)) }

// GET /api/screen/events: a stage follows the desk.
export function followScreen(req: http.IncomingMessage, res: http.ServerResponse, artifactsPort: number) {
  port = artifactsPort
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
  res.write(line(artifactsPort))
  stages.add(res)
  const beat = setInterval(() => res.write(': here\n\n'), 25_000)
  req.on('close', () => { clearInterval(beat); stages.delete(res) })
}

// The stage's page. It frames what the desk names; told that nothing shows, it closes (a window
// the desk opened) or goes dark (a tab someone opened: a script can't close that one).
export const stagePage = (base: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>On the screen</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  html, body { margin: 0; height: 100%; background: #111; color: #999; font: 16px/1.5 system-ui, sans-serif; overflow: hidden; }
  iframe { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; }
  #idle { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; text-align: center; padding: 24px; }
  #by { position: fixed; right: 10px; bottom: 8px; padding: 2px 9px; border-radius: 10px; background: rgba(0, 0, 0, .55); color: #eee; font-size: 12px; pointer-events: none; transition: opacity 1s; }
</style></head><body>
<div id="idle">Nothing is on the screen. Put an artifact up from the desk.</div>
<div id="by" hidden></div>
<script>
const BASE = ${JSON.stringify(base)}
const LOOPBACK = /^(localhost|127\\.\\d+\\.\\d+\\.\\d+|\\[::1\\])$/
let frame = null, key = '', shown = false, gone = 0
function show(m) {
  const s = m.showing
  if (!s) {
    if (frame) frame.remove()
    frame = null; key = ''
    document.getElementById('by').hidden = true
    // Only a stage that showed something closes: one just opened by hand waits for its first page.
    if (shown) window.close()
    return
  }
  shown = true
  const t = s.target
  const src = t.url ?? ((LOOPBACK.test(location.hostname) ? 'http://127.0.0.1:' + m.port : location.origin + BASE + '/_artifacts')
    + '/' + encodeURIComponent(t.artifact) + (t.v != null ? '@' + t.v : '') + '/?t=' + s.at)
  if (src === key) return
  key = src
  if (frame) frame.remove()
  frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-forms allow-modals')
  frame.src = src
  document.body.insertBefore(frame, document.getElementById('by'))
  document.title = s.title
  // Who put it up, for a few seconds.
  const by = document.getElementById('by')
  by.textContent = s.by ? s.title + ' · put up by ' + s.by : s.title
  by.hidden = false; by.style.opacity = 1
  clearTimeout(gone); gone = setTimeout(() => { by.style.opacity = 0 }, 8000)
}
const es = new EventSource(BASE + '/api/screen/events')
es.onmessage = (e) => show(JSON.parse(e.data))
</script></body></html>`

// ---- a window on this machine's screen ----------------------------------------------

// A browser that can open one page as a full-screen window with no bars.
function kioskBrowser(): string | null {
  const at = MAC ? ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`)
    : WIN ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].flatMap((d) => d ? [`${d}\\Google\\Chrome\\Application\\chrome.exe`, `${d}\\Microsoft\\Edge\\Application\\msedge.exe`] : [])
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap((n) => (process.env.PATH ?? '').split(':').map((d) => path.join(d, n)))
  return at.find((f) => fs.existsSync(f)) ?? null
}

// The browser this server started for the stage. On a Mac it runs on with no window after the
// stage closes: it quits then.
let kiosk: ChildProcess | null = null

// Open the stage on this machine. A profile of its own: the window is apart from the browser of
// whoever uses the machine, and starts with no questions.
function openStage(url: string): string | null {
  // The display wakes (it does not unlock).
  if (MAC) spawn('/usr/bin/caffeinate', ['-u', '-t', '5'], { stdio: 'ignore', detached: true }).unref()
  const browser = kioskBrowser()
  try {
    if (browser) (kiosk = spawn(browser, ['--kiosk', `--app=${url}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-session-crashed-bubble', '--autoplay-policy=no-user-gesture-required'], { stdio: 'ignore', detached: true })).unref()
    else if (MAC) spawn('/usr/bin/open', [url], { stdio: 'ignore', detached: true }).unref()
    else if (WIN) spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true, windowsHide: true }).unref()
    else spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref()
  } catch (e) { return (e as Error).message }
  return null
}

const waitFor = async (ok: () => boolean, ms: number) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 150)); return ok() }

// Put a page on the screen. stageUrl: the stage's address on this machine. The answer says
// what happened, in words for the person or the agent that asked.
export async function putOnScreen(show: ScreenShow, stageUrl: string): Promise<{ ok: boolean; text: string }> {
  if (!on()) return { ok: false, text: 'The screen is off for this desk: turn on "A shared machine with a screen in the room" in Settings.' }
  await look()
  const had = stages.size > 0
  if (!had && !found.screen) return { ok: false, text: 'This machine has no screen plugged in, and no stage is open.' }
  set(show)
  if (!had) {
    const err = openStage(stageUrl)
    if (err) { set(null); return { ok: false, text: `The window could not open on the screen: ${err}` } }
    if (!await waitFor(() => stages.size > 0, 12_000)) return { ok: false, text: `A browser was asked to open ${stageUrl} on this machine, but the page has not answered in 12 s. It shows "${show.title}" when it loads.` }
  }
  return { ok: true, text: `"${show.title}" is on the screen${found.name ? ` (${found.name})` : ''}${kioskBrowser() || had ? '' : ', in a window of the default browser (not full screen: no Chrome, Edge or Brave on this machine)'}.${found.locked ? ' But the screen is locked: nobody sees it until someone unlocks the machine.' : ''}` }
}

// Take it off: the stage closes (or goes dark).
export function clearScreen() {
  set(null)
  const k = kiosk
  if (k) setTimeout(() => { if (!showing && !stages.size && kiosk === k) { k.kill(); kiosk = null } }, 3000)
}

const dur = (s: number) => s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`

// For an agent: what shows, and the signs that someone is in the room to see it.
export function roomText(): string {
  const s = screenState()
  const out = [s.showing ? `The screen shows "${s.showing.title}"${s.showing.by ? `, put up by ${s.showing.by}` : ''}, ${dur((Date.now() - s.showing.at) / 1000)} ago.` : 'The screen shows nothing from this desk.']
  const signs: string[] = []
  if (s.locked != null) signs.push(s.locked ? 'the screen is locked (nobody sees a page on it until someone unlocks the machine)' : 'the screen is unlocked')
  if (s.idle != null) signs.push(`last keyboard or mouse input at the machine ${dur(s.idle)} ago`)
  signs.push(s.heard ? `speech last heard in the room ${dur((Date.now() - s.heard) / 1000)} ago` : 'no speech heard in the room since the desk started (a listener may not run)')
  out.push(`Signs of someone in the room: ${signs.join('; ')}.`)
  return out.join(' ')
}

// For a worker's system prompt, on a desk with a screen.
export const screenPrompt = () => `

## This machine has a screen in the room
This desk runs on a shared machine with a screen${found.name ? ` (${found.name})` : ''} that the people near it can see. The user who
writes to you may sit at another computer, in the room or far away. The show_on_screen tool puts
an artifact (\`name\`) or a page that a server on this machine serves (\`url\`) on that screen, full
screen; \`off: true\` takes it down. With no arguments it says what the screen shows now, and the
signs that someone is in the room: speech heard, keyboard or mouse input, the lock.
- Put a result on the screen when the people in the room will want to look at it together: when
  speech from the room comes into this session, when the user says they are in the room, or when
  they ask for it. Then say in your message that it is on the screen.
- When you are not sure that someone is in the room, call the tool with no arguments first. With
  no sign of anyone, leave the screen as it is.
- Everyone who walks past can read the screen. Do not put up something private (personal data,
  secrets, money) unless the user asks for that.
- The tool says what another session put up. Replace it only when yours is what the room wants now.`
