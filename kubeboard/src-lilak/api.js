// The board is the cluster's, read by the backend: nothing here is saved to it. A star is this browser's own.
import { FAV, PORTAL_BASE, authHeaders, load, projectKey, save, uniqueTags } from 'racklist'
import { currentLang } from 'lilak-ui/i18n.jsx'

async function ask(path) {
  const r = await fetch(`${PORTAL_BASE}/api/${path}?lang=${currentLang()}`, { headers: { ...authHeaders(), 'X-Lang': currentLang() } })
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(body.detail || `${r.status}`)
  return body
}

const STARS = projectKey('kb', 'stars')
const starred = (doc) => {
  const on = new Set(load(STARS, []))
  return { ...doc, settings: {}, jobs: doc.jobs.map((j) => (on.has(j.id) ? { ...j, tags: uniqueTags([FAV]) } : j)) }
}
export const loadJobs = async () => starred(await ask('jobs'))
export async function saveStars(next, doc) {
  save(STARS, next.jobs.filter((j) => (j.tags || []).includes(FAV)).map((j) => j.id))
  return { doc: starred({ ...doc, jobs: doc.jobs.map(({ tags: _, ...j }) => j) }) }
}
/** { command, log, pods } — its owner's and managers' (403 for others). */
export const loadInside = (id) => ask(`jobs/${encodeURIComponent(id)}`)
