// A record's values as they are shown.
import './strings.js'
import { tr } from 'lilak-ui/i18n.jsx'

const pad = (n) => String(n).padStart(2, '0')
/** 14:32 today, 12-27 14:32 another day; in this browser's own zone. */
export function clock(iso, now = new Date()) {
  const d = new Date(iso || NaN)
  if (Number.isNaN(d.getTime())) return ''
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return d.toDateString() === now.toDateString() ? hm : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`
}
export function took(a, b) {
  const s = Math.round((new Date(b) - new Date(a)) / 1000)
  if (!(s >= 0)) return ''
  if (s < 60) return tr('kb_sec', s)
  if (s < 3600) return tr('kb_min', Math.floor(s / 60), s % 60)
  return tr('kb_hour', Math.floor(s / 3600), Math.floor((s % 3600) / 60))
}
export function bytes(n) {
  if (n === null || n === undefined) return ''
  const u = ['B', 'K', 'M', 'G', 'T']
  let i = 0
  while (n >= 1024 && i < 4) { n /= 1024; i += 1 }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)}${u[i]}`
}
export const cores = (n) => (n === null || n === undefined ? '' : n.toFixed(n < 10 ? 1 : 0))

export const isOpen = (r) => ['waiting', 'starting', 'running'].includes(r.state)
export const RANK = { running: 0, starting: 1, waiting: 2, suspended: 3, failed: 4, error: 5, deleted: 6, done: 7 }
export const PRI = { high: 2, normal: 1, low: 0 }

/** Kubernetes' reason a job has no place, in a few words; what is not known here stays as it said it. */
export function whyWaits(why) {
  const said = [[/Insufficient cpu/, 'kb_no_cpu'], [/Insufficient memory/, 'kb_no_mem'],
    [/node affinity|node selector|nodeSelector/, 'kb_no_node'], [/ErrImagePull|ImagePullBackOff|ErrImageNeverPull/, 'kb_no_image'],
    [/^ContainerCreating|^PodInitializing/, 'kb_making']].filter(([re]) => re.test(why)).map(([, k]) => tr(k))
  return said.length ? said.join(' · ') : why
}
export const etaText = (r) => (r.eta ? `${clock(r.eta)}${r.progress ? ` · ${Math.floor(r.progress * 100)}%` : ''}` : r.progress && r.state === 'running' ? `${Math.floor(r.progress * 100)}%` : '')
