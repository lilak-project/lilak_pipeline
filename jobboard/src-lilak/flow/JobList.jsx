/**
 * The left side of the flow tab while the flow drawing is folded away: choose a project,
 * then one of its sub-projects (or all of it), and its jobs below, numbered in the order they
 * were submitted (#1 the first) and listed newest first. A click opens the job on the right.
 * The list folds to a strip; open, its right edge is dragged to set its width (remembered).
 * Many jobs of one recipe sent together fold into one row (bundleRows) that opens in place.
 */
import { useRef, useState } from 'react'
import { tr } from 'lilak-ui/i18n.jsx'
import Select from 'lilak-ui/components/Select.jsx'
import { projectWears } from 'racklist/tags.js'
import { projectTree, listGraph, bundleRows, bundleName } from './graph.js'
import * as data from './data.js'

const MIN = 220
const STATES = ['done', 'running', 'queued', 'waiting', 'failed', 'stopped']
const LANES = 6, LW = 8   // the lines' column: up to LANES lanes LW apart, as wide as the lanes this list uses

/** One row's slice of the lines: each trunk passing it, its stub into the row, a dot where it meets.
 *  A folded bundle is rows i..to drawn as one: a trunk that starts or ends among them starts or
 *  ends at its middle, and one that touches any of them reaches into it. `through`: an open
 *  bundle's head, above its first job — only the lines running down past it. */
function Lines({ i, to = i, through = false, trunks, rowOf, anchor, GW }) {
  const a = rowOf.get(anchor)
  const cut = []
  let dot = false, hot = false
  for (const t of trunks) {
    if (to < t.top || i > t.bot || (through && t.top >= i)) continue
    const x = GW - 6 - t.lane * LW
    const mine = t.parent === anchor
    const kid = !mine && t.kids.includes(anchor)
    const lo = Math.min(a ?? -1, rowOf.get(t.parent)), hi = Math.max(a ?? -1, rowOf.get(t.parent))
    const dark = mine || (kid && to >= lo && i <= hi)
    const cls = dark ? 'on' : ''
    cut.push(<line key={`v${t.parent}`} className={cls} x1={x} x2={x} y1={t.top >= i ? '50%' : '0%'} y2={!through && t.bot <= to ? '50%' : '100%'} />)
    const met = through ? [] : [...t.members].filter((m) => m >= i && m <= to)
    if (met.length) {
      const stubDark = mine || (kid && met.some((m) => m === a || m === rowOf.get(t.parent)))
      cut.push(<line key={`h${t.parent}`} className={stubDark ? 'on' : ''} x1={x} x2={GW} y1="50%" y2="50%" />)
      dot = true
      hot ||= stubDark
    }
  }
  return (
    <svg className="fb-list-lines" width={GW} aria-hidden="true">
      {cut}
      {dot && <circle className={hot ? 'on' : ''} cx={GW - 2} cy="50%" r="2.5" />}
    </svg>
  )
}

/** {job id: its number in the project}: #1 the first submitted, stable as new jobs come. */
export function jobNumbers(project, tasks) {
  const mine = project ? (tasks || []).filter((t) => projectWears(project, t.record?.tags)) : []
  return new Map([...mine].sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))).map((t, i) => [t.id, i + 1]))
}

export default function JobList({ projects, project, tasks, anchor, stateOf, onChoose, onOpen, onManage, managing, onEvidence, evOpen }) {
  const [open, setOpen] = useState(data.listOpen)
  const [width, setWidth] = useState(data.listWidth)
  const [unfolded, setUnfolded] = useState(() => new Set())
  const box = useRef(null)
  const tree = projectTree(projects || [])
  const parent = new Map(tree.map((x) => [x.p.id, x.parent]))
  const rootOf = (p) => { let q = p; while (q && parent.get(q.id)) q = parent.get(q.id); return q }
  const top = rootOf(project)
  const subs = tree.filter((x) => x.depth > 0 && rootOf(x.p)?.id === top?.id)
  const fold = (v) => { setOpen(v); data.saveListOpen(v) }

  // Numbers follow submission (stable as new jobs come); the list shows the newest first.
  const no = jobNumbers(project, tasks)
  const listed = (tasks || []).filter((t) => no.has(t.id)).sort((a, b) => no.get(b.id) - no.get(a.id))
  // Lines from each parent to its children (inputs); a failed job's retry is moved beside it.
  const { rows, trunks, more, outside } = listGraph(listed, LANES)
  // only the lanes in use: no empty column when the list has few or no lines
  const GW = trunks.length ? Math.max(...trunks.map((t) => t.lane + 1)) * LW + 6 : 0
  const rowOf = new Map(rows.map((t, i) => [t.id, i]))
  const shown = bundleRows(rows)
  const lined = new Set(trunks.flatMap((t) => [...t.members]))
  const flip = (key) => setUnfolded((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n })

  // One job's row (inBundle: shown under its open bundle).
  const row = (t, i, inBundle = false) => {
    const state = stateOf(t.id) || t.state
    return (
      <div key={t.id} role="button" tabIndex={0} className={`fb-list-row${t.id === anchor ? ' on' : ''}${inBundle ? ' fb-list-in' : ''}`}
        title={t.record?.goal || t.record?.title || undefined}
        onClick={() => onOpen(t.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(t.id) } }}>
        <span className="fb-list-no">{no.get(t.id)}</span>
        {GW > 0 && <Lines i={i} trunks={trunks} rowOf={rowOf} anchor={anchor} GW={GW} />}
        {/* the state is the name's colour: green done, red failed, blue running, grey waiting */}
        <span className={`fb-list-name s-${state}`} title={tr(`state_${state}`)}>{t.name || t.recipe}</span>
        {outside.get(t.id) > 0 && <span className="fb-list-off" title={tr('list_outside_hint', outside.get(t.id))}>{tr('list_outside', outside.get(t.id))}</span>}
        {more.get(t.id) > 0 && <span className="fb-list-off" title={tr('list_more_hint', more.get(t.id))}>{tr('list_more', more.get(t.id))}</span>}
        <span className="fb-list-at">{t.record?.date?.slice(5) || ''}</span>
      </div>
    )
  }

  // A bundle: one row with its jobs counted by state; open (or holding the chosen job), its jobs below.
  const bundle = (x) => {
    const open = unfolded.has(x.key) || x.items.some(({ t }) => t.id === anchor)
    const count = new Map()
    for (const { t } of x.items) { const s = stateOf(t.id) || t.state; count.set(s, (count.get(s) || 0) + 1) }
    const nos = x.items.map(({ t }) => no.get(t.id))
    // how many of its jobs are on a line (a parent or a child, here or outside): shown folded, drawn open
    const tied = x.items.filter(({ t, i }) => lined.has(i) || outside.get(t.id) > 0 || more.get(t.id) > 0).length
    const first = x.items[0].i, last = x.items[x.items.length - 1].i
    const head = (
      <div key={x.key} role="button" tabIndex={0} aria-expanded={open} className={`fb-list-row fb-list-bundle${open ? ' open' : ''}`}
        title={tr('list_bundle_hint', x.items.length, x.recipe)}
        onClick={() => flip(x.key)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(x.key) } }}>
        <span className="fb-list-no">{open ? '▾' : '▸'}</span>
        {GW > 0 && <Lines i={first} to={open ? first : last} through={open} trunks={trunks} rowOf={rowOf} anchor={anchor} GW={GW} />}
        <span className="fb-list-name">{tr('list_bundle', bundleName(x.items), x.items.length)}</span>
        {!open && tied > 0 && <span className="fb-list-off" title={tr('list_bundle_tied_hint', tied)}>{tr('list_bundle_tied', tied)}</span>}
        <span className="fb-list-states">
          {[...count].sort((a, b) => STATES.indexOf(a[0]) - STATES.indexOf(b[0])).map(([s, n]) => (
            <span key={s} className={`s-${s}`}>{`${tr(`state_${s}`)} ${n}`}</span>
          ))}
        </span>
        <span className="fb-list-at">{`#${Math.min(...nos)}–${Math.max(...nos)}`}</span>
      </div>
    )
    return open ? [head, ...x.items.map(({ t, i }) => row(t, i, true))] : head
  }

  const drag = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const left = box.current.getBoundingClientRect().left
    const max = () => Math.max(MIN, (box.current.parentElement?.clientWidth || 1200) * 0.7)
    let w = width
    const move = (ev) => { w = Math.round(Math.min(max(), Math.max(MIN, ev.clientX - left))); setWidth(w) }
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); data.saveListWidth(w) }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }

  if (!open) {
    return (
      <section className="fb-list folded" data-nofocus>
        <button type="button" className="fb-list-fold" title={tr('list_open')} aria-label={tr('list_open')} onClick={() => fold(true)}>›</button>
      </section>
    )
  }
  return (
    <section className="fb-list" ref={box} style={{ width }} data-nofocus>
      <div className="fb-bbar">
        <Select className="rl-btn rl-pick fb-list-pick" value={top?.id || ''} aria-label={tr('list_project')} onChange={(e) => onChoose(e.target.value)}>
          {tree.filter((x) => x.depth === 0).map(({ p }) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <div className="fb-bbar-mid" />
        <button type="button" className={`fb-bbar-wide${evOpen ? ' on' : ''}`} aria-pressed={evOpen} onClick={onEvidence} title={tr('evl_hint')}>{tr('evl_title')}</button>
        <button type="button" className={`fb-bbar-wide${managing ? ' on' : ''}`} aria-pressed={managing} onClick={onManage}>{tr('list_manage')}</button>
        <button type="button" className="fb-bbar-wide" title={tr('list_fold')} aria-label={tr('list_fold')} onClick={() => fold(false)}>‹</button>
      </div>
      {subs.length > 0 && (
        <div className="fb-bbar">
          <Select className="rl-btn rl-pick fb-list-pick" value={project?.id === top?.id ? '' : project?.id || ''} aria-label={tr('list_sub')}
            onChange={(e) => onChoose(e.target.value || top.id)}>
            <option value="">{tr('list_all_subs', top?.name || '')}</option>
            {subs.map(({ p, depth }) => <option key={p.id} value={p.id}>{`${'  '.repeat(depth - 1)}${p.name}`}</option>)}
          </Select>
        </div>
      )}
      <div className="fb-list-rows">
        {rows.length === 0 && <p className="fb-pick-hint">{projects ? tr('board_empty') : tr('loading')}</p>}
        {shown.map((x) => (x.items ? bundle(x) : row(x.t, x.i)))}
      </div>
      <div className="fb-list-grip" role="separator" aria-orientation="vertical" aria-label={tr('list_width')} onPointerDown={drag} />
    </section>
  )
}
