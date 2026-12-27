/**
 * kubeboard — the declaration. One record is one Job of the cluster, as the backend read it: it comes up
 * when it is given to the cluster and moves to the past ones when it ends. Nothing is written here.
 */
import './strings.js'
import { registerType } from 'racklist'
import { tr } from 'lilak-ui/i18n.jsx'
import { loadJobs, saveStars } from './api.js'
import { Inside } from './parts.jsx'
import { PRI, RANK, bytes, clock, cores, etaText, isOpen, took, whyWaits } from './words.js'

// Every field here is worked out, and the editor draws such a field by its type's Show: the field's `show`, or its value.
registerType('said', { Show: (p) => <span className="kb-text">{(p.field.show ? p.field.show(p.rec) : p.value) || '·'}</span> })
/** A field worked out from the record: `say` for the table, the search and the filter; `by` what it sorts by;
 *  `full` (else `say`) in the editor. */
const f = (k, say, { by, full, cell, ...more } = {}) => ({
  k, label: tr(`kb_f_${k}`), type: 'said', store: false, get: (r) => say(r) || '',
  ...(by ? { sort: (_, __, r) => by(r) } : {}), ...(cell ? { cell } : {}), show: full || say,
  when: (r) => !!(full || say)(r), ...more })     // a line with nothing on it is left out of the editor
const time = (k) => ({ by: (r) => r[k] || '' })
const num = (g) => ({ by: (r) => g(r) ?? -1 })
const st = (r) => tr(`kb_st_${r.state}`)
const now = { when: (t) => t?.id === 'now' }
const past = { when: (t) => t?.id !== 'now' }

const fields = [
  f('name', (r) => r.name, { col: { w: 210, min: 110 }, tone: 'ink', full: (r) => `${r.ns} / ${r.name}` }),
  f('state', st, { by: (r) => RANK[r.state], col: { w: 58, min: 50 },
    cell: (r) => <span className={`kb-st ${r.state}`} title={r.why}>{st(r)}</span>,
    full: (r) => [st(r), r.want > 1 && `${r.got}/${r.want}`].filter(Boolean).join(' · ') }),
  f('priority', (r) => tr(`kb_pri_${r.priority}`), { by: (r) => PRI[r.priority], col: { w: 50, min: 40 },
    cell: (r) => <span className={`kb-${r.priority}`}>{tr(`kb_pri_${r.priority}`)}</span> }),
  f('created', (r) => clock(r.created), { ...time('created'), col: { w: 108, min: 60 }, tone: 'dim' }),
  f('eta', etaText, { ...time('eta'), col: { w: 106, min: 60, ...now },
    cell: (r) => <span title={r.etaBy ? tr(`kb_by_${r.etaBy}`) : tr('kb_eta_none')}>{etaText(r) || '·'}</span>,
    full: (r) => (etaText(r) ? `${etaText(r)}${r.etaBy ? ` (${tr(`kb_by_${r.etaBy}`)})` : ''}` : r.expected && isOpen(r) && !r.started ? tr('kb_once', took(0, r.expected * 1000)) : '') }),
  f('ended', (r) => clock(r.ended), { ...time('ended'), col: { w: 108, min: 60, ...past }, tone: 'dim' }),
  f('took', (r) => (r.started ? took(r.started, r.ended || new Date()) : ''), {
    by: (r) => (r.started ? new Date(r.ended || Date.now()) - new Date(r.started) : -1), col: { w: 88, min: 50 }, tone: 'dim' }),
  // One that has no server yet says here what it waits for.
  f('servers', (r) => r.servers.join(', ') || (isOpen(r) ? whyWaits(r.why) : ''), { col: { w: 124, min: 50 },
    cell: (r) => (r.servers.length ? r.servers.join(', ') : <span className="rl-hint" title={r.why}>{(isOpen(r) && whyWaits(r.why)) || '·'}</span>),
    full: (r) => r.servers.join(', ') }),
  f('cpu', (r) => cores(r.cpu), { ...num((r) => r.cpu), col: { w: 54, min: 40, num: true, ...now },
    cell: (r) => <span title={tr('kb_cpu_hint', cores(r.cpuAsked))}>{cores(r.cpu) || '·'}</span>,
    full: (r) => [r.cpu !== null && tr('kb_uses', cores(r.cpu)), r.cpuAsked && tr('kb_asked', cores(r.cpuAsked))].filter(Boolean).join(' · ') }),
  f('mem', (r) => bytes(r.state === 'running' ? r.mem : r.memPeak), { ...num((r) => (r.state === 'running' ? r.mem : r.memPeak)), col: { w: 66, min: 44, num: true },
    cell: (r) => <span title={tr('kb_mem_hint', bytes(r.memPeak) || '·', bytes(r.memMax || null) || '·')}>{bytes(r.state === 'running' ? r.mem : r.memPeak) || '·'}</span>,
    full: (r) => [r.mem !== null && tr('kb_uses', bytes(r.mem)), r.memPeak && tr('kb_peak', bytes(r.memPeak)),
      r.memAsked && tr('kb_asked', bytes(r.memAsked)), r.memMax && tr('kb_limit', bytes(r.memMax))].filter(Boolean).join(' · ') }),
  f('out', (r) => bytes(r.outBytes), { ...num((r) => r.outBytes), col: { w: 60, min: 44, num: true } }),
  f('from', (r) => [r.from, r.user].filter(Boolean).join(' · '), { col: { w: 130, min: 60 } }),
  f('program', (r) => r.program || r.image, { col: { w: 100, min: 50 },
    cell: (r) => (r.program ? r.program : <span className="rl-hint" title={tr('kb_image')}>{r.image}</span>),
    full: (r) => [r.program, r.image].filter(Boolean).join(' · ') }),
  f('why', (r) => (isOpen(r) ? whyWaits(r.why) : r.why), { col: { w: 190, min: 60, ...past }, tone: 'dim', full: (r) => r.why,
    cell: (r) => <span title={r.why}>{(isOpen(r) ? whyWaits(r.why) : r.why) || '·'}</span> }),
  f('disk', (r) => (r.disk ? tr('kb_disk', bytes(r.disk[0]), bytes(r.disk[1])) : ''), { hint: tr('kb_disk_hint') }),
  f('file', (r) => [r.file, r.mode].filter(Boolean).join(' · ')),
  f('input', (r) => r.input),
  f('output', (r) => r.output),
  f('job', (r) => r.job),
  f('started', (r) => clock(r.started)),
]

const free = (k, show, by, w = 110) => ({ k, label: tr(`kb_n_${k}`), type: 'said', get: (n) => show(n) || '', sort: (_, __, n) => by(n), when: (n) => !!show(n),
  col: { w, min: 60 } })
const ofAll = (a, b) => tr('kb_of', a, b)

export default {
  name: 'kubeboard', title: tr('kb_title'), unit: tr('kb_unit'), key: 'kb',
  source: { load: loadJobs, save: saveStars },
  trash: false,
  item: {
    key: 'jobs', noun: tr('kb_noun'), tabId: 'now', label: 'name', tags: false,
    order: { k: 'created', dir: -1 },
    lock: () => true, clone: false, canAdd: () => false,
    findHint: tr('kb_find'),
    // The suspended ones have a tab only while there are any: left there, they are neither waiting nor over.
    tabs: (doc) => [
      { id: 'now', label: tr('kb_tab_now'), keep: isOpen },
      { id: 'past', label: tr('kb_tab_past'), keep: (r) => !isOpen(r) && r.state !== 'suspended' },
      ...(doc?.jobs.some((r) => r.state === 'suspended') ? [{ id: 'held', label: tr('kb_tab_held'), keep: (r) => r.state === 'suspended' }] : []),
    ],
    fields: [...fields, { k: 'inside', label: tr('kb_f_inside'), type: 'text', store: false, search: false, edit: (p) => <Inside rec={p.rec} /> }],
  },
  classes: [{
    k: 'nodes', label: tr('kb_tab_nodes'), noun: tr('kb_node'), unit: tr('kb_node_unit'), count: false,
    fields: [
      { ...free('name', (n) => n.name, (n) => n.name, 120), tone: 'ink' },
      free('ready', (n) => tr(n.ready ? 'kb_ready' : 'kb_not_ready'), (n) => Number(n.ready), 90),
      free('jobs', (n) => String(n.jobs), (n) => n.jobs, 80),
      free('cpuFree', (n) => ofAll(String(Math.floor(n.cpuFree * 10) / 10), cores(n.cpu)), (n) => n.cpuFree, 130),
      free('memFree', (n) => ofAll(bytes(n.memFree), bytes(n.mem)), (n) => n.memFree, 130),
      free('cpuUsed', (n) => cores(n.cpuUsed), (n) => n.cpuUsed ?? -1),
      free('memUsed', (n) => bytes(n.memUsed), (n) => n.memUsed ?? -1),
      free('error', (n) => n.error, (n) => n.error || '', 260),
    ],
  }],
}
