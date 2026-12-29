// A Gemini session: Google's Antigravity CLI (`agy acp`), made to look like `claude -p` in
// stream-JSON mode, so a Session (server/session.ts) drives it as it drives Claude Code.
//
// This process speaks Claude Code's stream-JSON lines on its stdin and stdout, and the Agent
// Client Protocol (JSON-RPC lines) with an unmodified `agy acp` it starts. The sign-in stays
// with agy (`agy acp --login`): no token passes through here. Antigravity's terms allow a
// third-party UI over ACP, and forbid one plan for several people (CODINGER_GEMINI, server/agent.ts).
//
// It takes the flags of Claude Code that mean something here and drops the rest:
//   --model, --permission-mode, --session-id, --resume, --append-system-prompt-file,
//   --mcp-config, --add-dir, --allowedTools (only its MCP tools: mcp__<server>__<tool>)
//
//   CODINGER_AGY         the agy binary (unset: ~/.local/bin/agy if it is there, else agy)
//   CODINGER_AGY_TRACE   a file that gets every line to and from agy, for when a turn goes wrong

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'

const LOCAL = path.join(os.homedir(), '.local', 'bin', 'agy')
const AGY = process.env.CODINGER_AGY ?? (fs.existsSync(LOCAL) ? LOCAL : 'agy')
const TRACE = process.env.CODINGER_AGY_TRACE
const NOT_SIGNED_IN = 'Antigravity is not signed in on this machine. Run `agy acp --login` in a terminal there, then send the message again.'

// ---- flags ----------------------------------------------------------------

const VALUE = new Set(['--model', '--permission-mode', '--session-id', '--resume', '--append-system-prompt-file', '--mcp-config', '--add-dir', '--resume-session-at', '--allowedTools', '--disallowedTools', '--name'])
const opt: Record<string, string[]> = {}
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i]
  if (VALUE.has(a)) (opt[a] ??= []).push(process.argv[++i] ?? '')
}
const one = (k: string) => opt[k]?.at(-1)

// Codinger's permission modes, as agy names them. bypassPermissions has none: the bridge allows all.
const MODE: Record<string, string> = { auto: 'auto', default: 'default', acceptEdits: 'accept-edits', plan: 'plan', bypassPermissions: 'auto' }
let mode = one('--permission-mode') ?? 'auto'
let model = one('--model') ?? ''
let window = 0, used = 0
// The MCP tools Codinger approved ahead (its own set_title and the like): no card for these.
const allowed = new Set((opt['--allowedTools'] ?? []).flatMap((v) => v.split(',')).map((t) => t.trim()).filter((t) => t.startsWith('mcp__')))
const cwd = process.cwd()

// Claude Code's { mcpServers: { name: { type, url, command, ... } } }, as ACP lists them.
function mcpServers(): unknown[] {
  const list: unknown[] = []
  for (const raw of opt['--mcp-config'] ?? []) {
    let servers: Record<string, any> = {}
    try { servers = JSON.parse(raw).mcpServers ?? {} } catch { continue }
    for (const [name, s] of Object.entries(servers)) {
      const pairs = (o: Record<string, string> | undefined) => Object.entries(o ?? {}).map(([name, value]) => ({ name, value }))
      if (s.url) list.push({ type: s.type === 'sse' ? 'sse' : 'http', name, url: s.url, headers: pairs(s.headers) })
      else if (s.command) list.push({ name, command: s.command, args: s.args ?? [], env: pairs(s.env) })
    }
  }
  return list
}

// ---- the two wires --------------------------------------------------------

const out = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n')
const trace = (dir: string, line: string) => { if (TRACE) try { fs.appendFileSync(TRACE, `${new Date().toISOString()} ${dir} ${line}\n`) } catch { /* a trace must not stop a turn */ } }

const agy = spawn(AGY, ['acp', '--process-per-session', ...(opt['--add-dir'] ?? []).flatMap((d) => ['--add-dir', d])], { cwd, stdio: ['pipe', 'pipe', 'inherit'] })
let rpcId = 0
const waiting = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void }>()
const write = (m: unknown) => { const line = JSON.stringify(m); trace('>', line); agy.stdin.write(line + '\n') }
const call = (method: string, params: unknown) => new Promise<any>((resolve, reject) => {
  const id = ++rpcId
  waiting.set(id, { resolve, reject })
  write({ jsonrpc: '2.0', id, method, params })
})

// ---- the turn -------------------------------------------------------------

let sessionId = ''
let outstanding = 0        // prompts sent to agy and not yet answered
let turnStart = 0
let text = '', thought = '', streaming = false, msgN = 0
const tools = new Set<string>()      // tool calls shown as tool_use
const done = new Set<string>()       // tool calls whose result went out
// Permission requests that wait for the person: agy's request id and its options, by our request id.
const asking = new Map<string, { id: unknown; options: { optionId: string; kind?: string }[] }>()
let initRequest: string | null = null
let commands: { name: string; description: string; argumentHint: string }[] | null = null

const usage = () => ({ input_tokens: used, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 })
const assistant = (content: unknown[]) => out({ type: 'assistant', message: { id: `agy-${sessionId.slice(0, 8)}-${Date.now().toString(36)}-${++msgN}`, role: 'assistant', model, content, usage: usage() } })

// What was said so far goes out as one message: before a tool call, and when the turn ends.
function flush() {
  const content: unknown[] = []
  if (thought.trim()) content.push({ type: 'thinking', thinking: thought.trim() })
  if (text.trim()) content.push({ type: 'text', text })
  text = thought = ''
  streaming = false
  if (content.length) assistant(content)
}

function say(chunk: string) {
  if (!streaming) { streaming = true; out({ type: 'stream_event', event: { type: 'message_start' } }) }
  text += chunk
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: chunk } } })
}

function toolUse(u: any) {
  if (tools.has(u.toolCallId)) return
  tools.add(u.toolCallId)
  flush()
  assistant([{ type: 'tool_use', id: u.toolCallId, name: u.name ?? u.title ?? u.kind ?? 'tool', input: u.rawInput ?? u.args ?? {} }])
}

function resultText(u: any): string {
  const parts: string[] = []
  for (const c of u.content ?? []) {
    if (c.type === 'content' && c.content?.type === 'text') parts.push(c.content.text)
    else if (c.type === 'diff') parts.push(`${c.oldText == null ? 'Wrote' : 'Edited'} ${c.path}`)
    else if (c.type === 'content') parts.push(`[${c.content?.type}]`)
  }
  if (parts.length) return parts.join('\n').replace(/\r\n/g, '\n')
  const raw = u.rawOutput
  if (raw == null || (typeof raw === 'object' && !Object.keys(raw).length)) return ''
  return typeof raw === 'string' ? raw : typeof raw.output === 'string' ? raw.output : JSON.stringify(raw)
}

function update(u: any) {
  switch (u.sessionUpdate) {
    case 'agent_message_chunk':
      if (u.content?.type === 'text') say(u.content.text)
      return
    case 'agent_thought_chunk':
      // A thought after text starts the next message.
      if (text) flush()
      if (u.content?.type === 'text') thought += u.content.text
      return
    case 'tool_call':
    case 'tool_call_update':
      toolUse(u)
      if ((u.status === 'completed' || u.status === 'failed') && !done.has(u.toolCallId)) {
        done.add(u.toolCallId)
        out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: u.toolCallId, content: resultText(u), is_error: u.status === 'failed' }] } })
      }
      return
    case 'usage_update':
      if (typeof u.used === 'number') used = u.used
      if (typeof u.size === 'number') window = u.size
      return
    case 'available_commands_update':
      commands = (u.availableCommands ?? []).map((c: any) => ({ name: String(c.name), description: String(c.description ?? ''), argumentHint: String(c.input?.hint ?? '') }))
      sayCommands()
      return
    case 'current_mode_update':
      return
  }
}

function sayCommands() {
  if (!initRequest || !commands) return
  out({ type: 'control_response', response: { subtype: 'success', request_id: initRequest, response: { commands } } })
  initRequest = null
}

function askPermission(id: unknown, p: any) {
  const options: { optionId: string; kind?: string }[] = p.options ?? []
  const pick = (...kinds: string[]) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean) ?? options[0]
  const raw = p.toolCall?.rawInput ?? p.toolCall?.args ?? {}
  const ahead = p.toolCall?.name === 'call_mcp_tool' && (allowed.has(`mcp__${raw.ServerName}__${raw.ToolName}`) || allowed.has(`mcp__${raw.ServerName}`))
  if (mode === 'bypassPermissions' || ahead) return write({ jsonrpc: '2.0', id, result: { outcome: { outcome: 'selected', optionId: pick('allow_once', 'allow_always').optionId } } })
  const t = p.toolCall ?? {}
  toolUse(t)
  const requestId = `agy-${String(id)}-${Date.now().toString(36)}`
  asking.set(requestId, { id, options })
  out({
    type: 'control_request', request_id: requestId,
    request: {
      subtype: 'can_use_tool', tool_name: t.name ?? t.kind ?? 'tool', input: t.rawInput ?? t.args ?? {}, tool_use_id: t.toolCallId, description: t.title,
      permission_suggestions: options.some((o) => o.kind === 'allow_always') ? [{ type: 'addRules' }] : [],
    },
  })
}

function answerPermission(requestId: string, r: any) {
  const a = asking.get(requestId)
  if (!a) return
  asking.delete(requestId)
  const pick = (...kinds: string[]) => kinds.map((k) => a.options.find((o) => o.kind === k)).find(Boolean)
  const o = r?.behavior === 'allow'
    ? (r.updatedPermissions?.length ? pick('allow_always', 'allow_once') : pick('allow_once', 'allow_always'))
    : pick('reject_once', 'reject_always')
  write({ jsonrpc: '2.0', id: a.id, result: { outcome: o ? { outcome: 'selected', optionId: o.optionId } : { outcome: 'cancelled' } } })
}

function result(error: string | null, subtype = error ? 'error_during_execution' : 'success') {
  flush()
  // agy drops its permission requests when a turn ends; so does the page.
  for (const id of asking.keys()) out({ type: 'control_cancel_request', request_id: id })
  asking.clear()
  out({
    type: 'result', subtype, is_error: !!error, num_turns: 1, duration_ms: Date.now() - turnStart, result: error ?? '',
    ...(window ? { modelUsage: { [model]: { contextWindow: window } } } : {}),
  })
}

// ---- start: sign-in check, the session, its model and mode ----------------

const ready: Promise<string | null> = (async () => {
  try {
    await call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'workwith', version: '0.1.0' } })
    const file = one('--append-system-prompt-file')
    const append = file ? fs.readFileSync(file, 'utf8') : ''
    const params = { cwd, mcpServers: mcpServers(), ...(append ? { _meta: { antigravity: { systemPrompt: { append } } } } : {}) }
    const resume = one('--resume')
    if (one('--resume-session-at')) throw new Error('A Gemini session cannot go back to an earlier message.')
    const s = resume ? await call('session/resume', { sessionId: resume, ...params }) : await call('session/new', params)
    sessionId = s.sessionId ?? resume
    if (model && model !== s.models?.currentModelId) await call('session/set_model', { sessionId, modelId: model })
    else model = s.models?.currentModelId ?? model
    if (MODE[mode] && MODE[mode] !== s.modes?.currentModeId) await call('session/set_mode', { sessionId, modeId: MODE[mode] })
    out({ type: 'system', subtype: 'init', session_id: sessionId, model, apiKeySource: 'none' })
    return null
  } catch (e) {
    const msg = (e as Error).message
    return /Authentication required/i.test(msg) ? NOT_SIGNED_IN : `Antigravity: ${msg}`
  }
})()

readline.createInterface({ input: agy.stdout }).on('line', (line) => {
  trace('<', line)
  let m: any
  try { m = JSON.parse(line) } catch { return }
  if (m.method === 'session/update') return update(m.params?.update ?? {})
  if (m.method === 'session/request_permission') return askPermission(m.id, m.params ?? {})
  if (m.method && m.id != null) return write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } })
  const w = m.id != null ? waiting.get(m.id) : undefined
  if (!w) return
  waiting.delete(m.id)
  if (m.error) w.reject(new Error(String(m.error.message ?? 'error') + (m.error.data ? `: ${typeof m.error.data === 'string' ? m.error.data : JSON.stringify(m.error.data)}` : '')))
  else w.resolve(m.result)
})

agy.on('error', (e) => { out({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, duration_ms: 0, result: `Could not start ${AGY}: ${e.message}. Is the Antigravity CLI installed?` }); process.exit(0) })
agy.on('exit', (code) => {
  if (outstanding) result(`Antigravity stopped mid-turn${code ? ` (code ${code})` : ''}.`)
  process.exit(code ?? 0)
})
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(sig, () => { agy.kill('SIGTERM'); setTimeout(() => process.exit(0), 2000).unref() })

// ---- Codinger's side ------------------------------------------------------

async function prompt(content: any) {
  const problem = await ready
  if (!outstanding) turnStart = Date.now()
  if (problem) { result(problem); return process.exit(0) }
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? []).flatMap((b: any) =>
    b.type === 'text' ? [{ type: 'text', text: b.text }]
      : b.type === 'image' && b.source?.data ? [{ type: 'image', mimeType: b.source.media_type, data: b.source.data }] : [])
  outstanding++
  let error: string | null = null, subtype: string | undefined
  try {
    const r = await call('session/prompt', { sessionId, prompt: blocks })
    if (r?.stopReason === 'cancelled') { error = 'Interrupted'; subtype = 'error_during_execution' }
    else if (r?.stopReason === 'refusal') error = 'The model refused this request.'
    else if (r?.stopReason === 'max_tokens') error = 'The model reached its output limit.'
  } catch (e) {
    const msg = (e as Error).message
    error = /Authentication required/i.test(msg) ? NOT_SIGNED_IN : `Antigravity: ${msg}`
  }
  outstanding--
  // A message sent mid-turn steers the turn: one result when all of them are answered.
  if (!outstanding) result(error, subtype)
}

async function control(requestId: string, r: any) {
  const ok = (response: unknown = {}) => out({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } })
  try {
    if (r.subtype === 'initialize') { initRequest = requestId; return sayCommands() }
    if (await ready) return ok()
    if (r.subtype === 'interrupt') { write({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } }); return ok() }
    if (r.subtype === 'set_permission_mode') {
      mode = String(r.mode)
      if (MODE[mode]) await call('session/set_mode', { sessionId, modeId: MODE[mode] })
      return ok()
    }
    // agy takes its MCP servers when the session starts; the ones turned on later need a new process.
    if (r.subtype === 'mcp_set_servers') return ok({ errors: Object.fromEntries(Object.keys(r.servers ?? {}).filter((n) => n !== 'codinger').map((n) => [n, 'a Gemini session gets the MCP servers it started with'])) })
    out({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: `A Gemini session does not handle ${r.subtype}` } })
  } catch (e) {
    out({ type: 'control_response', response: { subtype: 'error', request_id: requestId, error: (e as Error).message } })
  }
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return
  let m: any
  try { m = JSON.parse(line) } catch { return }
  if (m.type === 'user') void prompt(m.message?.content)
  else if (m.type === 'control_request') void control(m.request_id, m.request ?? {})
  else if (m.type === 'control_response') answerPermission(m.response?.request_id, m.response?.response)
})
// Its input ended (Codinger holds the pipe open, so this is a run by hand): nothing more can come.
process.stdin.on('end', () => { agy.kill('SIGTERM'); setTimeout(() => process.exit(0), 2000).unref() })
