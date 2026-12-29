// Listen (server/listen.ts): above the composer of a session, when the listen setting is on.
// Listen here points the listener at this session; what it hears shows in the timeline, and
// goes to Claude with your next message, or now with Send. Frames of the whiteboard from a
// camera show there too, and go to Claude the same way. Auto: Claude takes a turn with it on
// its own, at a tempo of minutes or words (meta.listenAuto, shared/listen.ts).

import { useEffect, useState, type KeyboardEvent } from 'react'
import { api, localId, machineOf, media, useStore } from '../store.ts'
import { AUTO_MAX_MINUTES, AUTO_MAX_WORDS, AUTO_MIN_MINUTES, AUTO_MIN_WORDS, autoLabel, speakerOf, speechText, unheard, unseen, voiceNumbers, type ListenAuto } from '../../../shared/listen.ts'
import type { Event, SessionMeta } from '../../../shared/types.ts'
import { ImageIcon, MicIcon } from './Icons.tsx'

// A listener that asked within this long still runs: it asks every 1.5 s.
const ALIVE_MS = 10_000
// Lines came in for this session within this long: a listener sends here, whatever the desk's target is.
const SENT_MS = 120_000
// A listener asked within this long while Listen is off: say so.
const KNOCK_MS = 30_000
// This many voices with no name, and no room: ask who is here.
const LOOSE = 6

export function ListenBar({ m }: { m: SessionMeta }) {
  const st = useStore()
  const M = st.machines[machineOf(m.id)]
  const [now, setNow] = useState(Date.now())
  const [room, setRoom] = useState(false)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 3000); return () => clearInterval(t) }, [])
  if (!M) return null
  const status = M.listen ?? { target: null }
  // Listen is off, and a listener tries to reach the desk: its lines go nowhere until it is on.
  if (!M.settings.listen) return status.knock && now - status.knock.seen < KNOCK_MS ? (
    <div className="listen-bar" data-pid="listen-bar">
      <span className="muted"><MicIcon size={13} /> A listener{status.knock.name ? ` (${status.knock.name})` : ''} tries to reach this desk, but Listen is off: its lines go nowhere.</span>
      <button className="link" data-pid="listen-turn-on" onClick={() => void api('/api/settings', 'PUT', { listen: true }, machineOf(m.id))}>Turn Listen on</button>
    </div>
  ) : null
  const here = status.target === localId(m.id)
  const other = status.target && !here ? st.sessions.find((s) => localId(s.id) === status.target && machineOf(s.id) === machineOf(m.id)) : null
  const alive = !!status.worker && now - status.worker.seen < ALIVE_MS
  const waiting = unheard(st.events[m.id] ?? []).length, frames = unseen(st.events[m.id] ?? []).length
  const count = (n: number, one: string, many: string) => n ? [`${n} ${n === 1 ? one : many}`] : []
  // Many voices with no name, and nobody said who is here: the listener splits people. The room's
  // count and names stop that.
  const loose = !m.room?.count && !m.room?.names?.length ? [...voicesOf(st.events[m.id] ?? []).keys()].filter((c) => !m.speakers?.[c]).length : 0
  const target = (t: string | null) => void api('/api/listen/target', 'POST', { target: t }, machineOf(m.id))
  // Stop and Plug ears are two things: Stop asks the listener to stop recording; plugged ears
  // drop what any listener posts here, also one that chose this session itself and records on.
  const plugged = !!m.plugged
  const spoken = (st.events[m.id] ?? []).some((e) => e.t === 'speech' || e.t === 'frame')
  const ears = (p: boolean) => void api(`/api/sessions/${m.id}/ears`, 'POST', { plugged: p })
  // A listener that chose this session itself sends lines here, and the desk's target is not this
  // session: "Listen here" alone would look as if nothing listens.
  const sent = status.sent?.[localId(m.id)]
  const sending = !here && !plugged && !!sent && now - sent.at < SENT_MS
  return (
    <div className={`listen-bar${(here || sending) && !plugged ? ' on' : ''}`} data-pid="listen-bar">
      {sending
        ? <span className="listen-dot" data-pid="listen-sent" title="A listener that chose this session itself sends its lines here. Plug the ears to keep them out"><MicIcon size={13} /> Listening{sent!.name ? ` (sent by ${sent!.name})` : ' (a listener sends lines here)'}</span>
        : here
        ? <span className="listen-dot" title={alive ? `The listener on ${status.worker!.name} hears this session` : 'No listener runs'}><MicIcon size={13} /> {plugged ? 'The listener records, but the ears are plugged' : alive ? 'Listening' : 'Listening, but no listener runs'}</span>
        : <button className="link" title={plugged ? 'Unplugs the ears, and asks the listener to record for this session' : 'Asks the listener to record for this session'} onClick={() => target(localId(m.id))}><MicIcon size={13} /> Listen here</button>}
      {!here && other && <span className="muted">The listener now listens in “{other.title}”.</span>}
      {!here && !alive && !spoken && <span className="muted">No listener runs. Start one on the computer in the room: <a href="https://github.com/softmax-universe/workwith/blob/main/docs/listener.md" target="_blank" rel="noreferrer">how to build a listener</a>.</span>}
      {!here && plugged && <span className="muted">Ears plugged: this session takes no speech and no frames.</span>}
      {waiting + frames > 0 && <span className="muted" data-pid="listen-waiting">{[...count(waiting, 'line', 'lines'), ...count(frames, 'frame of the whiteboard', 'frames of the whiteboard')].join(' and ')} {waiting + frames === 1 ? 'goes' : 'go'} to Claude with your next message{m.listenAuto ? ', or on its own' : ''}</span>}
      {waiting + frames > 0 && <button className="link" onClick={() => void api(`/api/sessions/${m.id}/speech`, 'POST', {})}>Send now</button>}
      {(here || spoken || m.listenAuto) && <AutoTurns m={m} />}
      {here && (room
        ? <RoomEdit m={m} onDone={() => setRoom(false)} />
        : <button className={`link${loose >= LOOSE ? ' listen-loose' : ''}`} title="How many people are in the room, and who" onClick={() => setRoom(true)}>{loose >= LOOSE ? `${loose} voices with no name. Who is here?` : roomLabel(m)}</button>)}
      {here && <button className="link" data-pid="listen-stop" title="Asks the listener to stop recording. A listener that chose this session itself can go on: plug the ears to keep its lines out" onClick={() => target(null)}>Stop the listener</button>}
      {plugged
        ? <button className="link" data-pid="listen-unplug" title="This session takes speech again" onClick={() => ears(false)}>Unplug ears</button>
        : (here || spoken) && <button className="link" data-pid="listen-plug" title="This session takes no more speech and no more frames of the whiteboard, whatever a listener does. The listener can go on recording" onClick={() => ears(true)}>Plug ears</button>}
    </div>
  )
}

// The numbers of a session's voices, made once for each new list of events.
const numbered = new WeakMap<Event[], Map<string, number>>()
function voicesOf(events: Event[]) {
  let voices = numbered.get(events)
  if (!voices) numbered.set(events, voices = voiceNumbers(events))
  return voices
}

// The speech of the room in the timeline: one line each, with the time and who spoke. A click on
// the name gives the voice a name (or another one): it goes to the earlier lines of that voice
// too, and the listener uses it from then on.
export function SpeechLine({ sid, e }: { sid: string; e: Extract<Event, { t: 'speech' }> }) {
  const st = useStore()
  const m = st.sessions.find((x) => x.id === sid)
  const who = speakerOf(e, m, voicesOf(st.events[sid] ?? []))
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  // Enter or "Every line": the name of the voice. "Only this line": this line's, and the listener
  // moves its voice to that person, to split a voice that took two people.
  const save = (line = false) => {
    setEditing(false)
    if (line) { if (name.trim() !== (m?.speechWho?.[e.seq] ?? '')) void api(`/api/sessions/${sid}/speakers`, 'POST', { seq: e.seq, cluster: e.cluster, name: name.trim() }) }
    else if (e.cluster && name.trim() !== (m?.speakers?.[e.cluster] ?? '')) void api(`/api/sessions/${sid}/speakers`, 'POST', { cluster: e.cluster, name: name.trim() })
  }
  const lineNamed = !!m?.speechWho?.[e.seq]
  const known = [...new Set([...(m?.room?.names ?? []), ...Object.values(m?.speakers ?? {})])]
  // A click on the text fixes what the listener misheard; Claude gets the fixed text.
  const text = speechText(e, m?.speechFixes)
  const [fixing, setFixing] = useState(false)
  const [fix, setFix] = useState('')
  const saveFix = () => {
    setFixing(false)
    if (fix.trim() !== text) void api(`/api/sessions/${sid}/speech-fix`, 'POST', { seq: e.seq, text: fix.trim() })
  }
  return (
    <div className="speech-line" title={new Date(e.t0).toLocaleString()}>
      <span className="speech-time">{new Date(e.t0).toTimeString().slice(0, 5)}</span>
      {editing
        ? <span className="speech-name-box" onBlur={(x) => { if (!x.currentTarget.contains(x.relatedTarget as Node)) setEditing(false) }}>
            <input className="speech-name-edit" autoFocus list={`speakers-${sid}`} value={name} placeholder="Name" onChange={(x) => setName(x.target.value)}
              onKeyDown={(x) => { if (x.key === 'Enter') save(x.shiftKey); if (x.key === 'Escape') setEditing(false) }} />
            <datalist id={`speakers-${sid}`}>{known.map((n) => <option key={n} value={n} />)}</datalist>
            <button className="link" title="Enter" onClick={() => save(false)}>Every line of this voice</button>
            <button className="link" title="Shift+Enter: this line goes to that person, and the listener learns its voice" onClick={() => save(true)}>Only this line</button>
          </span>
        : who && (e.cluster
          ? <button className={`speech-name${(e.cluster && m?.speakers?.[e.cluster]) || lineNamed ? ' named' : ''}${lineNamed ? ' line' : ''}`} title={lineNamed ? 'Named for this line only' : 'Name this voice'} onClick={() => { setName(m?.speechWho?.[e.seq] ?? m?.speakers?.[e.cluster!] ?? e.speaker?.replace(/\?$/, '') ?? ''); setEditing(true) }}>{who}</button>
          : <b className="speech-name">{who}</b>)}
      {' '}{fixing
        ? <textarea className="speech-fix-edit" autoFocus rows={2} value={fix} onChange={(x) => setFix(x.target.value)} onBlur={saveFix}
            onKeyDown={(x) => { if (x.key === 'Enter' && !x.shiftKey) { x.preventDefault(); saveFix() } if (x.key === 'Escape') setFixing(false) }} />
        : <span className={`speech-text${text !== e.text ? ' fixed' : ''}`} title={text !== e.text ? `Heard: ${e.text}` : 'Click to fix what the listener heard'} onClick={() => { setFix(text); setFixing(true) }}>{text}</span>}
    </div>
  )
}

// A frame of the whiteboard in the timeline: its time, what the camera's program says about it,
// and the picture, small. A click opens the picture.
export function FrameLine({ e }: { e: Extract<Event, { t: 'frame' }> }) {
  return (
    <div className="speech-line frame-line" title={new Date(e.t0).toLocaleString()}>
      <span className="speech-time">{new Date(e.t0).toTimeString().slice(0, 5)}</span>
      <ImageIcon size={13} /> Whiteboard{e.note ? `: ${e.note}` : ''}
      <a href={media(e.url)} target="_blank" rel="noreferrer"><img src={media(e.url)} alt="Frame of the whiteboard" loading="lazy" /></a>
    </div>
  )
}

// Who is in the room: how many people, and their names. The listener makes no more voices than
// that many, and matches voice-prints only of those names.
function RoomEdit({ m, onDone }: { m: SessionMeta; onDone: () => void }) {
  const [count, setCount] = useState(m.room?.count ? String(m.room.count) : '')
  const [names, setNames] = useState((m.room?.names ?? []).join(', '))
  const save = () => {
    void api(`/api/sessions/${m.id}/room`, 'POST', { count: Number(count) || undefined, names: names.split(',').map((n) => n.trim()).filter(Boolean) })
    onDone()
  }
  return (
    <span className="listen-room">
      <label>People <input type="number" min={1} max={50} value={count} onChange={(e) => setCount(e.target.value)} /></label>
      <label>Names <input value={names} placeholder="Alex, Sam" onChange={(e) => setNames(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} /></label>
      <button className="link" onClick={save}>Save</button>
      <button className="link" onClick={onDone}>Cancel</button>
    </span>
  )
}

const roomLabel = (m: SessionMeta) => {
  const r = m.room
  if (!r?.count && !r?.names?.length) return 'Who is here?'
  const n = r.count ?? r.names!.length
  return `${n} ${n === 1 ? 'person' : 'people'}${r.names?.length ? `: ${r.names.join(', ')}` : ''}`
}

// Auto, next to Send now: Claude takes a turn on its own with the speech it has not heard, every
// so many minutes or words, whichever comes first. A few tempos, or your own.
const TEMPOS: ListenAuto[] = [{ minutes: 2 }, { minutes: 5 }, { minutes: 10 }, { words: 200 }, { words: 500 }, { minutes: 5, words: 500 }]
const DEFAULT_TEMPO: ListenAuto = { minutes: 5, words: 500 }
const LAST_TEMPO = 'listen-auto-tempo'
const same = (a?: ListenAuto, b?: ListenAuto) => (a?.minutes ?? 0) === (b?.minutes ?? 0) && (a?.words ?? 0) === (b?.words ?? 0)

function AutoTurns({ m }: { m: SessionMeta }) {
  const [custom, setCustom] = useState(false)
  const [err, setErr] = useState('')
  const set = async (a: ListenAuto | null) => {
    setErr('')
    try {
      await api(`/api/sessions/${m.id}/listen-auto`, 'POST', a ?? { minutes: 0, words: 0 })
      if (a) localStorage.setItem(LAST_TEMPO, JSON.stringify(a))
      return true
    } catch (e) { setErr((e as Error).message); return false }
  }
  const last = (): ListenAuto => { try { return JSON.parse(localStorage.getItem(LAST_TEMPO) ?? '') } catch { return DEFAULT_TEMPO } }
  const on = !!m.listenAuto
  const preset = on && TEMPOS.findIndex((t) => same(t, m.listenAuto))
  return (
    <span className="listen-auto">
      <button className={`link${on ? ' on' : ''}`} aria-pressed={on}
        title={on ? 'Claude takes a turn on its own with the speech, at this tempo. Click to stop.' : 'Claude takes a turn on its own with the speech, every so many minutes or words, with no Send'}
        onClick={() => { setCustom(false); void set(on ? null : last()) }}>Auto{on ? ':' : ''}</button>
      {on && !custom && (
        <select value={preset === false || preset < 0 ? 'mine' : String(preset)} title="How often Claude takes a turn on its own, whichever comes first"
          onChange={(e) => { if (e.target.value === 'custom') setCustom(true); else if (e.target.value !== 'mine') void set(TEMPOS[Number(e.target.value)]) }}>
          {TEMPOS.map((t, i) => <option key={i} value={i}>every {autoLabel(t)}</option>)}
          {preset === -1 && <option value="mine">every {autoLabel(m.listenAuto!)}</option>}
          <option value="custom">Custom…</option>
        </select>
      )}
      {on && custom && <AutoCustom a={m.listenAuto!} onSave={async (a) => { if (await set(a)) setCustom(false) }} onDone={() => setCustom(false)} />}
      {err && <span className="listen-auto-err">{err}</span>}
    </span>
  )
}

function AutoCustom({ a, onSave, onDone }: { a: ListenAuto; onSave: (a: ListenAuto) => void; onDone: () => void }) {
  const [minutes, setMinutes] = useState(a.minutes ? String(a.minutes) : '')
  const [words, setWords] = useState(a.words ? String(a.words) : '')
  const save = () => { if (minutes || words) onSave({ minutes: Number(minutes) || 0, words: Number(words) || 0 }) }
  const key = (e: KeyboardEvent) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') onDone() }
  return (
    <span className="listen-room">
      <label>every <input type="number" min={AUTO_MIN_MINUTES} max={AUTO_MAX_MINUTES} step="any" value={minutes} placeholder="–" onChange={(e) => setMinutes(e.target.value)} onKeyDown={key} /> min</label>
      <label>or <input type="number" min={AUTO_MIN_WORDS} max={AUTO_MAX_WORDS} step={10} value={words} placeholder="–" onChange={(e) => setWords(e.target.value)} onKeyDown={key} /> words</label>
      <button className="link" onClick={save}>Save</button>
      <button className="link" onClick={onDone}>Cancel</button>
    </span>
  )
}
