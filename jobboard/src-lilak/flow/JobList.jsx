/**
 * The left side of the flow tab while the flow drawing is folded away: every job of this
 * jobboard (one jobboard is one project), numbered in the order they were submitted (#1 the
 * first) and listed newest first. A click opens the job on the right.
 * The list folds to a strip; open, its right edge is dragged to set its width (remembered).
 * By aim (the switch at the top; aims.js): one row an aim, its tries under it when opened, then the
 * jobs with no aim. While finding, every aim that holds a match is open.
 * Many jobs of one recipe sent together fold into one row (bundleRows) that opens in place.
 */
import { useRef, useState } from 'react'
import { tr } from 'lilak-ui/i18n.jsx'
import { listGraph, bundleRows, bundleName, jobNumbers } from './graph.js'
import { jobHash, jobMatches } from './find.js'
import { groupByAim, tryName } from './aims.js'
import { aimState } from './Aim.jsx'
import * as data from './data.js'
import { Ico } from 'racklist/iconbutton.jsx'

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

export default function JobList({ tasks, aims = [], aimOf = new Map(), anchor, stateOf, onOpen, onEvidence, evOpen, query = '' }) {
  const [open, setOpen] = useState(data.listOpen)
  const [width, setWidth] = useState(data.listWidth)
  const [unfolded, setUnfolded] = useState(() => new Set())
  const [byAim, setByAim] = useState(data.listByAim)
  const box = useRef(null)
  const fold = (v) => { setOpen(v); data.saveListOpen(v) }

  // Numbers follow submission (stable as new jobs come); the list shows the newest first.
  const no = jobNumbers(tasks)
  // The find box (the frame's, at the foot) narrows the list: a job's words, or its short id (::326bbd).
  const listed = (tasks || []).filter((t) => no.has(t.id) && jobMatches(t, query)).sort((a, b) => no.get(b.id) - no.get(a.id))
  const flip = (key) => setUnfolded((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n })
  const known = new Set((tasks || []).map((t) => t.id))
  const used = new Map(aims.map((a) => [a.current, a]))
  const { groups, rest } = byAim ? groupByAim(listed, aims, aimOf) : { groups: [], rest: listed }

  // The rows of one list of jobs (an aim's, or all of them), with the lines between them.
  const rowsOf = (jobs, inAim = false) => {
    // Lines from each parent to its children (inputs); a failed job's retry is moved beside it.
    // Under an aim a parent on this board but in another aim is not "outside".
    const { rows, trunks, more, outside } = listGraph(byAim ? jobs.map((t) => ({ ...t, inputs: (t.inputs || []).filter((p) => !known.has(p) || jobs.some((x) => x.id === p)) })) : jobs, LANES)
    // only the lanes in use: no empty column when the list has few or no lines
    const GW = trunks.length ? Math.max(...trunks.map((t) => t.lane + 1)) * LW + 6 : 0
    const rowOf = new Map(rows.map((t, i) => [t.id, i]))
    const shown = inAim ? rows.map((t, i) => ({ t, i })) : bundleRows(rows)   // an aim's tries are bundle enough
    const lined = new Set(trunks.flatMap((t) => [...t.members]))

    // One job's row (inBundle: shown under its open bundle).
    const row = (t, i, inBundle = false) => {
      const state = stateOf(t.id) || t.state
      return (
        <div key={t.id} role="button" tabIndex={0} className={`fb-list-row${t.id === anchor ? ' on' : ''}${inBundle || inAim ? ' fb-list-in' : ''}`}
          title={t.record?.goal || t.record?.title || undefined}
          onClick={() => onOpen(t.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(t.id) } }}>
          {/* its short id first (what a note writes as ::<6hex>), then its number */}
          <span className="fb-list-hash" title={tr('job_no', no.get(t.id))}>::{jobHash(t)}</span>
          <span className="fb-list-no">{no.get(t.id)}</span>
          {GW > 0 && <Lines i={i} trunks={trunks} rowOf={rowOf} anchor={anchor} GW={GW} />}
          {/* the state is the name's colour: green done, red failed, blue running, grey waiting */}
          <span className={`fb-list-name s-${state}`} title={tr(`state_${state}`)}>{used.has(t.id) && <><Ico name="star" weight="fill" />{' '}</>}{tryName(t)}</span>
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
          <span className="fb-list-no"><Ico name={open ? 'caret-down' : 'caret-right'} /></span>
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

    return shown.map((x) => (x.items ? bundle(x) : row(x.t, x.i)))
  }

  // An aim: its title, state, how many tries, and the job whose result is used now.
  const aimRow = ({ aim, items }) => {
    if (query && !items.length) return null
    const open = !!query || unfolded.has(aim.id)
    const cur = aim.current && known.has(aim.current) ? aim.current : null
    return [
      <div key={aim.id} role="button" tabIndex={0} aria-expanded={open} title={[aim.title, aim.done, aim.outcome].filter(Boolean).join('\n')}
        className={`fb-list-row fb-list-bundle fb-list-aim${open ? ' open' : ''}${!open && items.some((t) => t.id === anchor) ? ' on' : ''}`}
        onClick={() => flip(aim.id)} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); flip(aim.id) } }}>
        <span className="fb-list-no"><Ico name={open ? 'caret-down' : 'caret-right'} /></span>
        <span className="fb-list-name">{aim.title}</span>
        {cur && <button type="button" className="fb-list-use" title={`::${cur.slice(-6)} · ${tr('aim_current_hint')}`} aria-label={`::${cur.slice(-6)} · ${tr('aim_current_hint')}`} onClick={(e) => { e.stopPropagation(); onOpen(cur) }}><Ico name="star" weight="fill" /></button>}
        <span className="fb-list-at" title={tr('aim_tries', items.length)}>{`${aimState(aim)} · ${items.length}`}</span>
      </div>,
      ...(open ? rowsOf(items, true) : []),
    ]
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
        <button type="button" className="fb-list-fold" title={tr('list_open')} aria-label={tr('list_open')} onClick={() => fold(true)}><Ico name="caret-right" /></button>
      </section>
    )
  }
  return (
    <section className="fb-list" ref={box} style={{ width }} data-nofocus>
      <div className="fb-bbar">
        <span className="fb-list-count">{tr('list_count', listed.length)}</span>
        <div className="fb-bbar-mid" />
        <button type="button" className={`fb-bbar-wide${byAim ? ' on' : ''}`} aria-pressed={byAim} onClick={() => { data.saveListByAim(!byAim); setByAim(!byAim) }} title={tr('list_by_aim_hint')}>{tr('list_by_aim')}</button>
        <button type="button" className={`fb-bbar-wide${evOpen ? ' on' : ''}`} aria-pressed={evOpen} onClick={onEvidence} title={tr('evl_hint')}>{tr('evl_title')}</button>
        <button type="button" className="fb-bbar-wide" title={tr('list_fold')} aria-label={tr('list_fold')} onClick={() => fold(false)}><Ico name="caret-left" /></button>
      </div>
      <div className="fb-list-rows">
        {listed.length === 0 && <p className="fb-pick-hint">{tasks ? tr('no_tasks') : tr('loading')}</p>}
        {groups.map(aimRow)}
        {groups.length > 0 && rest.length > 0 && <div className="fb-list-rest">{tr('aim_rest', rest.length)}</div>}
        {rowsOf(rest)}
      </div>
      <div className="fb-list-grip" role="separator" aria-orientation="vertical" aria-label={tr('list_width')} onPointerDown={drag} />
    </section>
  )
}
