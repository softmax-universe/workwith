// File an issue for the improvement loop (server/loop.ts): a bug, a rough edge, an idea.
// The loop builds tiny ones and ships them to main by itself, and prototypes the rest.

import { useEffect, useState } from 'react'
import { useEscape } from '../escape.ts'
import { api } from '../store.ts'
import { XIcon } from './Icons.tsx'

// A PNG of the page as it shows now, without this dialog over it, as a data
// URL; null when the browser can't draw it in time. The library draws the DOM again in an
// SVG, so it needs no permission, unlike a capture of the screen; what a frame from another
// origin or a video shows stays blank.
async function shootPage(): Promise<string | null> {
  try {
    const { domToPng } = await import('modern-screenshot')
    const shot = domToPng(document.body, {
      width: window.innerWidth, height: window.innerHeight, scale: Math.min(window.devicePixelRatio || 1, 1.5),
      backgroundColor: getComputedStyle(document.body).backgroundColor, timeout: 4000,
      filter: (n) => !(n instanceof Element && n.classList.contains('report-back')),
      features: { restoreScrollPosition: true }, style: { margin: '0' },
    })
    const url = await Promise.race([shot, new Promise<null>((r) => setTimeout(r, 10_000, null))])
    return url?.startsWith('data:image/png;base64,') ? url : null
  } catch { return null }
}

export function ReportDialog({ onClose }: { onClose(): void }) {
  useEscape(onClose)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  // The screenshot: undefined while the page is drawn, null when that failed.
  const [shot, setShot] = useState<string | null | undefined>(undefined)
  const [attach, setAttach] = useState(true)
  const [big, setBig] = useState(false)
  const [lost, setLost] = useState(false)
  useEffect(() => { let on = true; void shootPage().then((s) => { if (on) setShot(s) }); return () => { on = false } }, [])
  const waits = attach && shot === undefined
  const file = async () => {
    if (waits || busy) return
    setBusy(true); setErr(null)
    try {
      const r = await api<{ url: string; shot: boolean }>('/api/issues', 'POST', { title, body, ...(attach && shot ? { shot } : {}) })
      setLost(!!(attach && shot) && !r.shot); setUrl(r.url)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="modal-back report-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal report-modal" data-pid="report-dialog">
        <div className="files-head">
          <h2>Report an issue or idea</h2>
          <button className="icon-btn" title="Close" onClick={onClose}><XIcon size={14} /></button>
        </div>
        {url ? <>
          <p>Filed: <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https:\/\/github\.com\//, '')}</a>. The loop picks it up within a minute.{lost && ' The screenshot did not go up: the issue has the text only.'}</p>
          <div className="modal-actions"><button className="primary" onClick={onClose}>Close</button></div>
        </> : <>
          <p className="muted">A bug, a rough edge or an idea for this app. Small, clear ones get built and shipped by themselves; larger ones get a prototype. Keep personal data out.</p>
          <input autoFocus placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} data-pid="report-title" />
          <textarea rows={7} placeholder="What is wrong or wanted, where, and how to see it" value={body} onChange={(e) => setBody(e.target.value)} data-pid="report-body"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && title.trim()) void file() }} />
          <div className="report-shot" data-pid="report-shot">
            {shot === undefined && <span className="muted">Taking a screenshot of the page…</span>}
            {shot === null && <span className="muted">This browser could not take a screenshot of the page.</span>}
            {shot && attach && <>
              <span className={`report-shot-box${big ? ' big' : ''}`}>
                <button className="report-shot-thumb" title={big ? 'Make it small' : 'Look at it'} onClick={() => setBig(!big)} data-pid="report-shot-thumb"><img src={shot} alt="The screenshot of the page" /></button>
                <button className="report-shot-x" title="Leave the screenshot out" onClick={() => setAttach(false)} data-pid="report-shot-remove"><XIcon size={12} /></button>
              </span>
              <span className="muted">This screenshot of the page goes with the issue. It shows the text of the open session. Press its × to leave it out.</span>
            </>}
            {shot && !attach && <span className="muted">No screenshot goes with the issue. <button className="link" onClick={() => setAttach(true)} data-pid="report-shot-add">Add it again</button></span>}
          </div>
          {err && <div className="notice error">{err}</div>}
          <div className="modal-actions">
            <button onClick={onClose}>Cancel</button>
            <button className="primary" disabled={!title.trim() || busy || waits} onClick={() => void file()} data-pid="report-file">{busy ? 'Filing…' : 'File issue'}</button>
          </div>
        </>}
      </div>
    </div>
  )
}
