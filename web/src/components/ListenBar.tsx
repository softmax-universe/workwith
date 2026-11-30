// Listen (server/listen.ts): above the composer of a session, when the listen setting is on.
// Listen here points the listener at this session; what it hears shows in the timeline, and
// goes to Claude with your next message, or now with Send.

import { useEffect, useState } from 'react'
import { api, localId, machineOf, useStore } from '../store.ts'
import { unheard } from '../../../shared/listen.ts'
import type { SessionMeta } from '../../../shared/types.ts'
import { MicIcon } from './Icons.tsx'

// A listener that asked within this long still runs: it asks every 1.5 s.
const ALIVE_MS = 10_000

export function ListenBar({ m }: { m: SessionMeta }) {
  const st = useStore()
  const M = st.machines[machineOf(m.id)]
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 3000); return () => clearInterval(t) }, [])
  if (!M?.settings.listen) return null
  const status = M.listen ?? { target: null }
  const here = status.target === localId(m.id)
  const other = status.target && !here ? st.sessions.find((s) => localId(s.id) === status.target && machineOf(s.id) === machineOf(m.id)) : null
  const alive = !!status.worker && now - status.worker.seen < ALIVE_MS
  const waiting = unheard(st.events[m.id] ?? []).length
  const target = (t: string | null) => void api('/api/listen/target', 'POST', { target: t }, machineOf(m.id))
  if (!here && !waiting) return (
    <div className="listen-bar" data-pid="listen-bar">
      <button className="link" onClick={() => target(localId(m.id))}><MicIcon size={13} /> Listen here</button>
      {other && <span className="muted">The listener now listens in “{other.title}”.</span>}
      {!alive && <span className="muted">No listener runs. Start live/listen.py on the computer in the room.</span>}
    </div>
  )
  return (
    <div className={`listen-bar${here ? ' on' : ''}`} data-pid="listen-bar">
      {here
        ? <span className="listen-dot" title={alive ? `The listener on ${status.worker!.name} hears this session` : 'No listener runs'}><MicIcon size={13} /> {alive ? 'Listening' : 'Listening, but no listener runs'}</span>
        : <button className="link" onClick={() => target(localId(m.id))}><MicIcon size={13} /> Listen here</button>}
      {waiting > 0 && <span className="muted">{waiting} {waiting === 1 ? 'line goes' : 'lines go'} to Claude with your next message</span>}
      {waiting > 0 && <button className="link" onClick={() => void api(`/api/sessions/${m.id}/speech`, 'POST', {})}>Send now</button>}
      {here && <button className="link" onClick={() => target(null)}>Stop</button>}
    </div>
  )
}

// The speech of the room in the timeline: one line each, under the time it was said.
export function SpeechLine({ e }: { e: { t0: number; text: string; speaker?: string } }) {
  return (
    <div className="speech-line" title={new Date(e.t0).toLocaleString()}>
      <span className="speech-time">{new Date(e.t0).toTimeString().slice(0, 5)}</span>
      {e.speaker && <b>{e.speaker}: </b>}{e.text}
    </div>
  )
}

