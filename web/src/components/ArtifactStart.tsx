import { useEffect, useRef, useState } from 'react'
import { artifactsBase, frameOrigin, LOCAL, state } from '../store.ts'
import { NewSession } from './NewSession.tsx'

// An artifact's page asks to start a session: codinger.startSession({cwd, title, prompt}) in the
// page (server/artifacts.ts) posts here. The page can't start one itself (the desk's API answers
// its own page only), so this shows the New session dialog, filled in, with a line that says which
// artifact asks. Nothing starts until a person presses the button there, and they can change it first.
const MAX = { cwd: 1000, title: 200, prompt: 50_000 }
type Ask = { n: number; frame: HTMLIFrameElement; artifact: string; cwd: string; title: string; prompt: string }

export function ArtifactStart() {
  const [ask, setAsk] = useState<Ask | null>(null)
  const open = useRef(false)
  open.current = !!ask
  const answer = (a: Pick<Ask, 'n' | 'frame'>, m: { id?: string; error?: string }) =>
    a.frame.contentWindow?.postMessage({ codinger: 'start-session', n: a.n, ...m }, frameOrigin(a.frame.src))
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const d = e.data
      const base = artifactsBase(state.artifactsPort)
      if (d?.codinger !== 'start-session' || typeof d.n !== 'number' || !base) return
      // Only an artifact's page in a frame on view: not the hidden copy that checks a page for
      // errors (.artifact-check), and not another site's page in the preview pane.
      const frame = [...document.querySelectorAll('iframe')].find((f) => f.contentWindow === e.source && f.src.startsWith(base + '/') && !f.classList.contains('artifact-check'))
      if (!frame) return
      const artifact = decodeURIComponent(frame.src.slice(base.length + 1).split(/[/?]/)[0]).split('@')[0]
      const s = (k: keyof typeof MAX) => typeof d[k] === 'string' ? d[k] as string : ''
      const a = { n: d.n as number, frame, artifact, cwd: s('cwd').trim(), title: s('title').trim(), prompt: s('prompt') }
      // One at a time: a page can't stack dialogs, or swap the one you are reading.
      if (open.current) return answer(a, { error: 'The desk shows a request to start a session already.' })
      if (!a.cwd) return answer(a, { error: 'startSession needs cwd: the folder the session works in.' })
      for (const k of ['cwd', 'title', 'prompt'] as const) if (a[k].length > MAX[k]) return answer(a, { error: `startSession: ${k} is longer than ${MAX[k]} characters.` })
      open.current = true
      setAsk(a)
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [])
  // The artifacts are this machine's, so the folder is too.
  const done = useRef(false)
  if (!ask) return null
  return <NewSession key={ask.n} cwd={ask.cwd} machine={LOCAL} title={ask.title} prompt={ask.prompt} from={ask.artifact}
    onCreated={(id) => { done.current = true; answer(ask, { id }) }}
    onClose={() => { if (!done.current) answer(ask, {}); done.current = false; setAsk(null) }} />
}
