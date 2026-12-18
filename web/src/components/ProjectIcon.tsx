// A session's face in the sidebar: its project's icon (server/projecticons.ts), an image or an emoji.
// An accent arc turns around the icon while the session works (styles.css: proj-ring),
// and wears the critter's badge when the session waits on you, finished unseen, or failed; a starred
// one glows. With no icon (none yet, or 'none' set by hand) it is the critter.

import { useEffect, useRef, useState } from 'react'
import type { SessionMeta } from '../../../shared/types.ts'
import { api, changed, machineOf, media, state, useStore } from '../store.ts'
import { fatigue, uploadImage } from '../util.ts'
import { badgeOf, Mascot } from './Mascot.tsx'
import { FolderIcon } from './Icons.tsx'
import { EmojiPicker } from './EmojiPicker.tsx'

// Each folder's icon URL (null: none), by machine, folder and quick; asked of the server in batches.
// quick: the folder picker's rows (a shorter walk on the server, and never a new emoji).
type Icon = { url: string } | { emoji: string } | null
const known = new Map<string, Icon>()
// When each was last asked: found icons are asked again after two minutes, so a project that gets
// a logo (or a better one) wears it without a reload; the old one shows until the answer comes.
const askedAt = new Map<string, number>()
const AGAIN = 120_000
let wanted = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
// The icons set by hand that the answers in known came from, by machine.
const setFor = new Map<string, string>()

function ask(machine: string, cwd: string, quick: boolean) {
  const key = JSON.stringify([machine, cwd, quick])
  askedAt.set(key, Date.now())
  wanted.add(key)
  timer ??= setTimeout(() => {
    const asks = [...wanted].map((k) => JSON.parse(k) as [string, string, boolean])
    wanted = new Set()
    timer = undefined
    const by = new Map<string, string[]>()
    for (const [m, c, q] of asks) { const k = JSON.stringify([m, q]); by.set(k, [...(by.get(k) ?? []), c]) }
    for (const [k, all] of by) {
      const [m, q] = JSON.parse(k) as [string, boolean]
      // 40 folders an ask, so its address stays short.
      for (let i = 0; i < all.length; i += 40) {
        const cwds = all.slice(i, i + 40)
        void api<Record<string, Icon>>(`/api/project-icons?${q ? 'quick=1&' : ''}${cwds.map((c) => `cwd=${encodeURIComponent(c)}`).join('&')}`, 'GET', undefined, m)
          .then((r) => { for (const c of cwds) known.set(JSON.stringify([m, c, q]), r[c] ?? null); changed() })
          .catch(() => { for (const c of cwds) known.set(JSON.stringify([m, c, q]), null) })
      }
    }
  }, 30)
}

// on: false until the icon is wanted (a row scrolled into view), so nothing is asked before.
export function useProjectIcon(cwd: string, machine: string, quick = false, on = true): Icon {
  const st = useStore()
  // Icons set by hand, or emoji Claude picked, changed: ask again for every folder.
  const ms = st.machines[machine]?.settings
  const set = JSON.stringify([ms?.projectIcons ?? {}, ms?.projectEmoji ?? {}])
  if (set !== setFor.get(machine)) {
    setFor.set(machine, set)
    for (const k of known.keys()) if ((JSON.parse(k) as string[])[0] === machine) known.delete(k)
  }
  const key = JSON.stringify([machine, cwd, quick])
  const url = known.get(key)
  const stale = url !== undefined && Date.now() - (askedAt.get(key) ?? 0) > AGAIN
  useEffect(() => { if (on && cwd && (url === undefined || stale)) ask(machine, cwd, quick) }, [key, url, on, stale])
  return url && 'url' in url ? { url: media(url.url, machine) } : url ?? null
}

// A folder's icon in the folder picker: its project's icon or emoji when one is known, else the
// folder glyph. Asked for only once its row is in view.
export function DirIcon({ path, machine, size = 14 }: { path: string; machine: string; size?: number }) {
  const ref = useRef<HTMLSpanElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  const icon = useProjectIcon(path, machine, true, seen)
  const [broken, setBroken] = useState(false)
  return (
    <span ref={ref} className="dir-icon" style={{ width: size, height: size }}>
      {icon && 'url' in icon && !broken ? <img src={icon.url} alt="" draggable={false} onError={() => setBroken(true)} />
        : icon && 'emoji' in icon ? <span style={{ fontSize: size * 0.9 }}>{icon.emoji}</span>
        : <FolderIcon size={size - 1} />}
    </span>
  )
}

type Props = { s: SessionMeta; size: number; title?: string }

export function SessionFace({ s, size, title }: Props) {
  const machine = machineOf(s.id)
  const icon = useProjectIcon(s.cwd, machine)
  const [broken, setBroken] = useState<string | null>(null)
  if (!icon || ('url' in icon && broken === icon.url)) {
    return <Mascot status={s.status} look={s.look} fatigue={fatigue(s.context.used, s.context.window)} size={size} title={title} child={!!s.parentId} review={!!s.pendingReviews} done={!!s.taskDone} starred={s.starred} />
  }
  const badge = badgeOf(s.status, !!s.pendingReviews, !!s.taskDone)
  return (
    <span className={`proj-face st-${s.status}${s.starred ? ' starred' : ''}`} style={{ width: size, height: size * 20 / 18 }} title={title} role="img" aria-label={title ?? s.status}>
      {'url' in icon
        ? <img className="proj-icon" src={icon.url} alt="" draggable={false} onError={() => setBroken(icon.url)} />
        : <span className="proj-icon proj-emoji" style={{ fontSize: size * 0.72 }}>{icon.emoji}</span>}
      {badge && <span className="proj-badge" style={{ background: badge.bg, color: badge.fg }}>{badge.ch}</span>}
    </span>
  )
}

// What a right click on a session offers for its project's icon.
export function iconItems(s: SessionMeta): { label: string; run(): unknown }[] {
  const machine = machineOf(s.id)
  const icons = state.machines[machine]?.settings?.projectIcons ?? {}
  // Set here, it holds for this folder and those under it (server/projecticons.ts).
  const put = (icon: string | null) => api('/api/project-icons', 'PUT', { cwd: s.cwd, icon }, machine)
  const choose = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (f) await put((await uploadImage(f, machine)).url)
    }
    input.click()
  }
  return [
    { label: 'Choose project icon…', run: choose },
    { label: 'Choose project emoji…', run: () => { const e = prompt('An emoji for this folder:'); if (e?.trim()) void put(e.trim()) } },
    ...(icons[s.cwd] !== 'none' ? [{ label: 'Show the critter, not an icon', run: () => put('none') }] : []),
    ...(icons[s.cwd] ? [{ label: "Use the repository's icon", run: () => put(null) }] : []),
  ]
}


// The icon in a session's header. A click gives the folder its next icon: what it wears by itself,
// the other images found in it, its emoji, the critter (server/projecticons.ts: iconOptions). A right
// click opens a picker with all of these, an image of your own, and every emoji.
type Option = { icon: string | null; show: Icon; label: string }
const options = new Map<string, { at: number; list: Promise<Option[]> }>()
function optionsOf(machine: string, cwd: string): Promise<Option[]> {
  const key = JSON.stringify([machine, cwd])
  const hit = options.get(key)
  if (hit && Date.now() - hit.at < 30_000) return hit.list
  const list = api<Option[]>(`/api/project-icon-options?cwd=${encodeURIComponent(cwd)}`, 'GET', undefined, machine)
  options.set(key, { at: Date.now(), list })
  list.catch(() => options.delete(key))
  return list
}

export function IconButton({ s, onPointerDown, children }: { s: SessionMeta; onPointerDown?(e: React.PointerEvent): void; children(open: boolean): React.ReactNode }) {
  const st = useStore()
  const machine = machineOf(s.id)
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<Option[]>([])
  const box = useRef<HTMLSpanElement>(null)
  const down = useRef<[number, number]>([0, 0])
  // What the last click set, until the settings say so too: fast clicks each go one further.
  const last = useRef<{ icon: string | null; at: number } | null>(null)
  const set = st.machines[machine]?.settings?.projectIcons?.[s.cwd] ?? null
  const now = last.current && Date.now() - last.current.at < 3000 ? last.current.icon : set
  const put = (icon: string | null) => {
    last.current = { icon, at: Date.now() }
    return api('/api/project-icons', 'PUT', { cwd: s.cwd, icon }, machine)
  }
  // One of your own (an image, an emoji) joins the cycle, so the options are asked for again.
  const own = async (icon: string) => { await put(icon); options.delete(JSON.stringify([machine, s.cwd])); setOpen(false) }
  const next = async (e: React.MouseEvent) => {
    // The end of a drag to a group is not a click.
    if (open || Math.hypot(e.clientX - down.current[0], e.clientY - down.current[1]) > 5) return
    const all = await optionsOf(machine, s.cwd).catch(() => [] as Option[])
    if (all.length < 2) return
    void put(all[(all.findIndex((o) => o.icon === now) + 1) % all.length].icon)
  }
  useEffect(() => {
    if (!open) return
    void optionsOf(machine, s.cwd).then(setList, () => setList([]))
    // The icon's tip would cover the picker: tooltip.ts keeps it in data-tip, and hides it on a scroll.
    box.current?.querySelectorAll('[data-tip]').forEach((el) => el.removeAttribute('data-tip'))
    document.dispatchEvent(new Event('scroll'))
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', out)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', key) }
  }, [open, machine, s.cwd])
  const upload = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.onchange = async () => {
      const f = input.files?.[0]
      if (f) await own((await uploadImage(f, machine)).url)
    }
    input.click()
  }
  return (
    <span className="head-critter head-icon" ref={box}>
      <span className="head-icon-face" onPointerDown={(e) => { down.current = [e.clientX, e.clientY]; onPointerDown?.(e) }} onClick={next}
        onContextMenu={(e) => { e.preventDefault(); setOpen((o) => !o) }}>{children(open)}</span>
      {open && (
        <div className="icon-picker" role="dialog" aria-label="Icon for this folder">
          <div className="icon-picker-head">Icon for <b>{s.cwd.split(/[\\/]/).filter(Boolean).pop() ?? s.cwd}</b> and the folders in it</div>
          <div className="icon-options">
            {list.map((o) => (
              <button key={o.icon ?? ''} className={o.icon === now ? 'on' : ''} data-tip={o.label} onClick={() => { void put(o.icon); setOpen(false) }}>
                {o.show && 'url' in o.show ? <img src={media(o.show.url, machine)} alt={o.label} draggable={false} />
                  : o.show ? <span className="icon-option-emoji">{o.show.emoji}</span>
                  : <Mascot status="idle" look={s.look} fatigue={0} size={26} />}
                {o.icon === null && <span className="icon-option-auto">auto</span>}
              </button>
            ))}
            <button className="icon-option-upload" onClick={upload}>Your image…</button>
          </div>
          <EmojiPicker inline onPick={(e) => void own(e)} onClose={() => setOpen(false)} />
        </div>
      )}
    </span>
  )
}
