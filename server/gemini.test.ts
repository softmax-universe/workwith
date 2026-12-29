import { test } from 'node:test'
import assert from 'node:assert/strict'
import { geminiFamilies, isModelValue, modelRequest, parseGeminiModels, pickInFamily } from '../shared/gemini.ts'

const OUT = 'Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\ngemini-4-neon-xhigh\tGemini Neon (XHigh)\ngemini-4-neon-low\tGemini Neon (Low)\ngemini-4-carbon-medium\tGemini Carbon (Medium)\ngemini-pro-orchestrator-neon\tOrchestrator (Neon)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\n'

test('agy models become families with thinking levels, without its Claude models', () => {
  const f = geminiFamilies(parseGeminiModels(OUT))
  assert.deepEqual(f.map((x) => [x.id, x.name, x.levels.map((l) => l.name)]), [
    ['gemini-4-neon', 'Gemini Neon', ['Low', 'High', 'XHigh']],
    ['gemini-4-carbon', 'Gemini Carbon', ['Medium']],
    ['gemini-pro-orchestrator-neon', 'Orchestrator (Neon)', []],
  ])
  assert.equal(pickInFamily(f[0], 'low'), 'gemini-4-neon-low')
  assert.equal(pickInFamily(f[0], 'medium'), 'gemini-4-neon-high')
  assert.equal(pickInFamily(f[1], 'high'), 'gemini-4-carbon-medium')
  assert.equal(pickInFamily(f[2], 'high'), 'gemini-pro-orchestrator-neon')
})

test('a menu value names the engine and the model', () => {
  assert.deepEqual(modelRequest(''), { model: null })
  assert.deepEqual(modelRequest('opus'), { model: 'opus' })
  assert.deepEqual(modelRequest('agy'), { model: null, engine: 'agy' })
  assert.deepEqual(modelRequest('agy:gemini-4-neon-low'), { model: 'gemini-4-neon-low', engine: 'agy' })
  assert.ok(isModelValue('') && isModelValue('agy') && isModelValue('agy:gemini-4-neon-low'))
  assert.ok(!isModelValue('agy:') && !isModelValue('gpt') && !isModelValue('agy:a b') && !isModelValue(null))
})
