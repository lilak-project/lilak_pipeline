import { useEffect, useRef, useState } from 'react'
import { tr } from 'lilak-ui/i18n.jsx'
import { authHeaders, linkProject, openInService } from 'racklist/portal.js'
import { splitRefs, jobFigures } from './notelinks.js'
import { jobHash } from './find.js'

/**
 * jobboard ↔ note. Read from the browser, through the portal's proxy, as the person on the page: the
 * portal checks their right to the note project, and only this set's note project is read
 * (linkProject('note')) — another project's notes never come here. Nothing is copied: a note's
 * picture is shown from the note's own address.
 */
const NOTE = () => (linkProject('note') ? `/pp/note/${encodeURIComponent(linkProject('note'))}` : '')
const get = (path) => fetch(NOTE() + path, { headers: authHeaders(), credentials: 'include' })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))

let titlesOnce = null
/** title → note id, for every note of this set's project (asked once a page). */
function useNoteTitles() {
  const [titles, setTitles] = useState(() => new Map())
  useEffect(() => {
    if (!NOTE()) return
    titlesOnce = titlesOnce || get('/api/notes').then((d) => new Map((d?.notes || []).map((n) => [String(n.title || '').trim(), n.id])))
      .catch(() => new Map())
    titlesOnce.then(setTitles)
  }, [])
  return titles
}

const byHash = new Map()   // hash → Promise<[{ id, title, figures }]>
/** The notes that write this job (`::<hash>`), each with the pictures it tags `#job/<hash>/…`. */
function useNotesOf(hash) {
  const [notes, setNotes] = useState(null)
  useEffect(() => {
    if (!NOTE() || !hash) { setNotes([]); return undefined }
    let alive = true
    if (!byHash.has(hash)) {
      byHash.set(hash, get(`/api/search?q=${encodeURIComponent(`::${hash}`)}`)
        .then((d) => Promise.all((d?.hits || []).map((h) => get(`/api/notes/${encodeURIComponent(h.id)}`)
          .then((n) => ({ id: h.id, title: h.title, figures: jobFigures(n?.body, hash) }))
          .catch(() => ({ id: h.id, title: h.title, figures: [] })))))
        .catch(() => []))
    }
    byHash.get(hash).then((x) => alive && setNotes(x))
    return () => { alive = false }
  }, [hash])
  return notes
}

/** A note opens beside, as an editor tab (the frame's own page takes the message: racklist service.jsx rackOpen);
 *  ⌘ (Ctrl) pressed with it, over in the note service. */
const openNote = (id, label, e) => {
  const at = { svc: 'note', proj: linkProject('note'), id, label }
  if (e.metaKey || e.ctrlKey) openInService(at.svc, at.proj, id)
  else window.postMessage({ rackOpen: at }, window.location.origin)
}

/** Written text with its references live: `::<hash>` moves to that job (the detail's own task link),
 *  `[[title]]` or "title" of an existing note opens it in note. */
export function LinkedText({ text, allJobs = [] }) {
  const titles = useNoteTitles()
  const ids = new Map(allJobs.map((t) => [jobHash(t), t.id]))
  return splitRefs(text, (h) => ids.get(h), titles).map((p, i) => (
    // a job: the board opens it, as a row of the list does (App listens for jb-open-job)
    p.t === 'job' ? <button key={i} type="button" className="fb-ref job" title={tr('go_hint')}
      onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('jb-open-job', { detail: p.id })) }}>{p.v}</button>
      : p.t === 'note' ? <button key={i} type="button" className="fb-ref note" title={tr('nl_open_note')} onClick={(e) => openNote(p.id, p.v, e)}>{p.v}</button>
        : <span key={i}>{p.v}</span>
  ))
}

/** "Notes that use this job": every note of the set that writes `::<hash>`, and the pictures those notes
 *  tag with this job, shown from the note (a click opens the note). */
export function NotesOfJob({ task }) {
  const hash = jobHash(task)
  const notes = useNotesOf(hash)
  if (!NOTE()) return null
  const figs = (notes || []).flatMap((n) => n.figures.map((f) => ({ ...f, note: n })))
  return (
    <>
      <div className="fb-sub">{tr('nl_notes')}</div>
      {notes === null ? <div className="fb-item note"><span className="fb-item-k" /><span className="fb-item-v fb-muted">{tr('live_loading')}</span><span /></div>
        : notes.length === 0 ? <div className="fb-item note"><span className="fb-item-k" /><span className="fb-item-v fb-muted">{tr('nl_none', `::${hash}`)}</span><span /></div>
          : notes.map((n) => (
            <div key={n.id} className="fb-item">
              <span className="fb-item-k">{tr('nl_note')}</span>
              <span className="fb-item-v"><button type="button" className="fb-ref note" onClick={(e) => openNote(n.id, n.title, e)}>{n.title}</button></span>
              <span />
            </div>
          ))}
      {figs.length > 0 && <div className="fb-sub">{tr('nl_figures', figs.length)}</div>}
      {figs.length > 0 && <div className="fb-pics">{figs.map((f) => <NoteFigure key={`${f.note.id}/${f.name}`} f={f} />)}</div>}
    </>
  )
}

/** In a full-size picture ← / → step to the job's previous / next picture (wrapping); Esc closes. */
export function stepPicture(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.currentTarget.close(); return }   // the page's own Esc handling swallows the dialog's
  const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!d) return
  e.preventDefault()
  const all = [...e.currentTarget.closest('.fb-pics').querySelectorAll('dialog.fb-bigpic')]
  const next = all[(all.indexOf(e.currentTarget) + d + all.length) % all.length]
  if (next && next !== e.currentTarget) { e.currentTarget.close(); next.showModal(); next.focus() }
}

/** A note's picture of this job, drawn as the job's own pictures are (Detail's Picture): a click enlarges
 *  it in the same .fb-bigpic dialog. The way to the note is its name beside the caption. */
function NoteFigure({ f }) {
  const big = useRef(null)
  const src = `${NOTE()}/api/file/${encodeURIComponent(f.name)}?note=${encodeURIComponent(f.note.id)}`
  return (
    <figure className="fb-pic">
      <img src={src} alt={f.name} loading="lazy" title={tr('pic_zoom')} style={{ cursor: 'zoom-in' }} onClick={() => { big.current?.showModal(); big.current?.focus() }} />
      <figcaption className="mono"><span className="fb-fig-name">{f.n != null && <span className="fb-fig-no">{String(f.n).padStart(2, '0')}</span>}{f.name}</span></figcaption>
      <div className="fb-file-note">{f.caption ? `${f.caption} · ` : ''}<button type="button" className="fb-ref note" title={tr('nl_open_note')} onClick={(e) => openNote(f.note.id, f.note.title, e)}>{f.note.title}</button></div>
      <dialog ref={big} className="fb-bigpic" data-nofocus tabIndex={-1} aria-label={f.name} onClick={() => big.current?.close()} onKeyDown={stepPicture}>
        <img src={src} alt={f.name} />
        <div className="fb-bigpic-name mono">{f.name}</div>
      </dialog>
    </figure>
  )
}
