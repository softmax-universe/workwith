// File an issue for the improvement loop (server/loop.ts): a bug, a rough edge, an idea.
// The loop builds tiny ones and ships them to main by itself, and prototypes the rest.
// The dialog takes a screenshot of the whole page as it opens (issue #5), and files it with
// the issue unless the box is cleared.

import { useEffect, useState } from 'react'
import { useEscape } from '../escape.ts'
import { api } from '../store.ts'
import { XIcon } from './Icons.tsx'

// The page as a PNG (a data: URL), without the dialog itself. Drawn from the DOM (no screen
// capture prompt), at 1 pixel per CSS pixel to keep it small; scrolled lists stay where they are.
async function shootPage(): Promise<string> {
  const { domToPng } = await import('modern-screenshot')
  return domToPng(document.body, {
    scale: 1, width: window.innerWidth, height: window.innerHeight,
    backgroundColor: getComputedStyle(document.body).backgroundColor,
    features: { restoreScrollPosition: true },
    style: { margin: '0' },
    filter: (n) => !(n instanceof Element && n.hasAttribute('data-noshot')),
  })
}

export function ReportDialog({ onClose }: { onClose(): void }) {
  useEscape(onClose)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [url, setUrl] = useState<string | null>(null)
  // The screenshot: undefined while it is taken, null when it failed.
  const [shot, setShot] = useState<string | null | undefined>(undefined)
  const [attach, setAttach] = useState(true)
  const [big, setBig] = useState(false)
  useEffect(() => {
    let on = true
    shootPage().then((s) => { if (on) setShot(s) }, (e) => { console.warn('screenshot:', e); if (on) setShot(null) })
    return () => { on = false }
  }, [])
  const file = async () => {
    setBusy(true); setErr(null)
    try { setUrl((await api<{ url: string }>('/api/issues', 'POST', { title, body, ...(attach && shot ? { shot } : {}) })).url) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  return (
    <div className="modal-back" data-noshot onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal report-modal" data-pid="report-dialog">
        <div className="files-head">
          <h2>Report an issue or idea</h2>
          <button className="icon-btn" title="Close" onClick={onClose}><XIcon size={14} /></button>
        </div>
        {url ? <>
          <p>Filed: <a href={url} target="_blank" rel="noreferrer">{url.replace(/^https:\/\/github\.com\//, '')}</a>. The loop picks it up within a minute.</p>
          <div className="modal-actions"><button className="primary" onClick={onClose}>Close</button></div>
        </> : <>
          <p className="muted">A bug, a rough edge or an idea for this app. Small, clear ones get built and shipped by themselves; larger ones get a prototype. Keep personal data out.</p>
          <input autoFocus placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} data-pid="report-title" />
          <textarea rows={7} placeholder="What is wrong or wanted, where, and how to see it" value={body} onChange={(e) => setBody(e.target.value)} data-pid="report-body"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && title.trim()) void file() }} />
          <div className="report-shot" data-pid="report-shot">
            {shot === undefined ? <span className="muted">Taking a screenshot of the page…</span>
              : shot === null ? <span className="muted">Could not take a screenshot of the page.</span>
              : <>
                <button className="report-thumb" title="Look at the screenshot" onClick={() => setBig(true)}><img src={shot} alt="Screenshot of the page" /></button>
                <label><input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} data-pid="report-attach" /> Attach this screenshot of the page
                  <span className="muted">It shows all that is on the page now: session names and text too. Clear the box to leave it out.</span></label>
              </>}
          </div>
          {err && <div className="notice error">{err}</div>}
          <div className="modal-actions">
            <button onClick={onClose}>Cancel</button>
            <button className="primary" disabled={!title.trim() || busy} onClick={() => void file()} data-pid="report-file">{busy ? 'Filing…' : 'File issue'}</button>
          </div>
        </>}
      </div>
      {big && shot && <div className="report-big" onClick={() => setBig(false)} title="Close"><img src={shot} alt="Screenshot of the page" /></div>}
    </div>
  )
}
