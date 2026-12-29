// npm test. Desks that look after each other (server/desks.ts): the cards, the doctor's
// prompt, the start script that follows the checkout, and the lock a dead server left.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// desks.ts reads the data folder (server/store.ts) when it loads: a temporary one.
const HOME = process.env.CODINGER_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'desks-test-'))
process.env.CODINGER_DESKS = path.join(HOME, 'desks')
const { cards, doctorPrompt, refreshRunSh, stopped } = await import('./desks.ts')
const ROOT = path.resolve(import.meta.dirname, '..')

test('cards: reads the whole ones, skips the rest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desks-cards-'))
  fs.writeFileSync(path.join(dir, 'aaa.json'), JSON.stringify({ name: 'Ada', port: 4545, data: '/d/a', checkout: '/c/a', pid: 1, started: 1 }))
  fs.writeFileSync(path.join(dir, 'bbb.json'), '{"name": "half')
  fs.writeFileSync(path.join(dir, 'ccc.json'), JSON.stringify({ name: 'No port', data: '/d/c' }))
  fs.writeFileSync(path.join(dir, 'aaa.doctor'), '{}')
  assert.deepEqual(cards(dir).map((c) => [c.id, c.name, c.port]), [['aaa', 'Ada', 4545]])
  assert.deepEqual(cards(path.join(dir, 'none')), [])
})

test('doctorPrompt: names the desk, its port, its folders and the log', () => {
  const p = doctorPrompt({ name: 'Ada', port: 4545, data: '/d/a', checkout: '/c/a', job: 'app.codinger.desk', pid: 7, started: 0 }, { by: 'Grace', minutes: 5, log: 'Another Codinger server (pid 756)', card: '/desks/aaa.json' })
  for (const part of ['"Ada"', 'port 4545', '/d/a', '/c/a', 'app.codinger.desk', '5 minutes', '(Grace)', '/desks/aaa.json', '    Another Codinger server (pid 756)']) assert.ok(p.includes(part), part)
  assert.ok(doctorPrompt({ name: 'Ada', port: 1, data: '/d', checkout: '/c', pid: 7, started: 0 }, { by: 'G', minutes: 5, log: '', card: '/x' }).includes('(empty, or not readable)'))
})

test('refreshRunSh: replaces a run.sh this repo shipped, keeps one that somebody changed', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'desks-run-'))
  assert.equal(refreshRunSh(ROOT, data), false)  // none: not installed by deploy/mac
  fs.writeFileSync(path.join(data, 'run.sh'), '#!/bin/bash\n# mine\n')
  assert.equal(refreshRunSh(ROOT, data), false)
  assert.equal(fs.readFileSync(path.join(data, 'run.sh'), 'utf8'), '#!/bin/bash\n# mine\n')
  // The one before start.tries, from git.
  let old: Buffer
  try { old = execFileSync('git', ['-C', ROOT, 'show', '1f4f360:deploy/mac/run.sh'], { stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return /* a shallow clone */ }
  fs.writeFileSync(path.join(data, 'run.sh'), old)
  assert.equal(refreshRunSh(ROOT, data), true)
  assert.deepEqual(fs.readFileSync(path.join(data, 'run.sh')), fs.readFileSync(path.join(ROOT, 'deploy/mac/run.sh')))
  assert.equal(refreshRunSh(ROOT, data), false)  // already the checkout's
})

test('stopped: ends the count of failed starts', () => {
  fs.writeFileSync(path.join(HOME, 'start.tries'), '1\n2\n')
  stopped()
  assert.ok(!fs.existsSync(path.join(HOME, 'start.tries')))
})

// store.ts in a process of its own, with a lock that names pid.
function startsWith(pid: number): Promise<number | null> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'desks-lock-'))
  fs.writeFileSync(path.join(data, 'server.pid'), String(pid))
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(path.join(ROOT, 'server/store.ts'))})`], { env: { ...process.env, CODINGER_HOME: data }, stdio: 'ignore' })
    p.on('exit', resolve)
  })
}

test('the lock: a pid that is some other program does not hold it', { skip: process.platform === 'win32' }, async () => {
  const other = spawn('sleep', ['30'])
  try { assert.equal(await startsWith(other.pid!), 0) } finally { other.kill() }
})

test('the lock: a node process holds it', { timeout: 30_000 }, async () => {
  const node = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'])
  try { assert.equal(await startsWith(node.pid!), 1) } finally { node.kill() }
})
