// Gemini models, as Antigravity lists them (`agy models`; server/agent.ts geminiModels), and the
// value a model menu uses for one: 'agy' (Antigravity's own default) or 'agy:<model id>'. Other
// values are Claude Code's aliases; '' is Claude Code's default. Settings.newSessionModel keeps one.

export type GeminiModel = { id: string; name: string }
export type GeminiFamily = { id: string; name: string; levels: { id: string; name: string }[] }

export const CLAUDE_MODELS = ['opus', 'sonnet', 'haiku', 'fable']
export const isGemini = (value: string) => value === 'agy' || value.startsWith('agy:')
export const geminiId = (value: string) => value.startsWith('agy:') ? value.slice(4) : ''
export const isModelValue = (v: unknown): v is string => typeof v === 'string' && (v === '' || CLAUDE_MODELS.includes(v) || /^agy(:[\w.-]{1,80})?$/.test(v))

// What a menu's value asks the server for (POST /api/sessions).
export const modelRequest = (value: string): { model: string | null; engine?: 'agy' } =>
  isGemini(value) ? { model: geminiId(value) || null, engine: 'agy' } : { model: value || null }

// `agy models`: an id, a tab, a name on each line. Its Claude models stay out: sessions with Claude run on Claude Code.
export const parseGeminiModels = (out: string): GeminiModel[] => out.split('\n').flatMap((l) => {
  const [id, name] = l.split('\t').map((x) => x.trim())
  return id && name && /^[\w.-]+$/.test(id) && !id.startsWith('claude-') ? [{ id, name }] : []
})

const LEVEL = /-(none|low|medium|high|xhigh|max)$/
const ORDER = ['none', 'low', 'medium', 'high', 'xhigh', 'max']
export const familyOf = (id: string) => id.replace(LEVEL, '')
export const levelOf = (id: string) => LEVEL.exec(id)?.[1] ?? ''

// One entry for each model, with its thinking levels from low to high.
export function geminiFamilies(models: GeminiModel[]): GeminiFamily[] {
  const all = new Map<string, GeminiFamily>()
  for (const m of models) {
    const id = familyOf(m.id), level = levelOf(m.id)
    const f = all.get(id) ?? { id, name: level ? m.name.replace(/\s*\([^)]*\)$/, '') : m.name, levels: [] }
    if (level) f.levels.push({ id: m.id, name: /\(([^)]*)\)$/.exec(m.name)?.[1] ?? level })
    all.set(id, f)
  }
  for (const f of all.values()) f.levels.sort((a, b) => ORDER.indexOf(levelOf(a.id)) - ORDER.indexOf(levelOf(b.id)))
  return [...all.values()]
}

// The model id for another family: the same thinking level if it has it, else high, else its first.
export function pickInFamily(f: GeminiFamily, level: string): string {
  const at = (l: string) => f.levels.find((x) => levelOf(x.id) === l)?.id
  return at(level) ?? at('high') ?? f.levels[0]?.id ?? f.id
}
