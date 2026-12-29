// The model menu of a new session, and of the desk's default (Settings): Claude Code's aliases and,
// for a person who can use Gemini here, Antigravity's models with a second menu for the thinking level.

import { useEffect, useState } from 'react'
import { CLAUDE_MODELS, familyOf, geminiFamilies, geminiId, isGemini, levelOf, pickInFamily, type GeminiModel } from '../../../shared/gemini.ts'
import { api, LOCAL } from '../store.ts'

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
// "Gemini Neon, High", for the closed Advanced settings. From the id: the list may not be here yet.
export function modelLabel(value: string): string {
  if (!isGemini(value)) return value ? cap(value) : "Claude Code's default"
  const id = geminiId(value), level = levelOf(id)
  if (!id) return 'Gemini'
  return familyOf(id).split('-').filter((w) => !/^\d/.test(w)).map(cap).join(' ') + (level ? `, ${cap(level)}` : '')
}

let kept: GeminiModel[] | null = null
export function ModelSelect({ value, onChange, gemini }: { value: string; onChange(v: string): void; gemini: boolean }) {
  const [models, setModels] = useState<GeminiModel[]>(kept ?? [])
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!gemini) return
    let live = true
    void api<{ models: GeminiModel[]; error?: string }>('/api/gemini-models', 'GET', undefined, LOCAL)
      .then((r) => { if (r.models.length) kept = r.models; if (live) { if (r.models.length) setModels(r.models); setErr(r.error ?? '') } })
      .catch((e) => { if (live) setErr(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [gemini])
  const id = geminiId(value), family = familyOf(id)
  const families = geminiFamilies(models)
  const now = families.find((f) => f.id === family)
  const pick = (v: string) => {
    const f = v.startsWith('agy:') ? families.find((x) => x.id === v.slice(4)) : undefined
    onChange(f ? `agy:${pickInFamily(f, levelOf(id))}` : v)
  }
  return (
    <span className="model-select">
      <select aria-label="Model" value={id ? `agy:${family}` : value} onChange={(e) => pick(e.target.value)}>
        <option value="">Claude Code's default</option>
        {CLAUDE_MODELS.map((m) => <option key={m} value={m}>{cap(m)}</option>)}
        {gemini && <optgroup label="Gemini (Antigravity)">
          <option value="agy">Antigravity's default</option>
          {id && !now && <option value={`agy:${family}`}>{modelLabel(`agy:${family}`)}</option>}
          {families.map((f) => <option key={f.id} value={`agy:${f.id}`}>{f.name}</option>)}
        </optgroup>}
      </select>
      {now && now.levels.length > 1 && <select aria-label="Thinking level" title="Thinking level" value={id} onChange={(e) => onChange(`agy:${e.target.value}`)}>
        {now.levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>}
      {gemini && err && <span className="muted">Can't list the Gemini models: {err}</span>}
    </span>
  )
}
