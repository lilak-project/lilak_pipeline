// Which aim each job is a try at, and the list grouped by it: free of React so aims.check.mjs can run it.

/** {job id: aim id}: the job's own `aim`, else the one of the job it was built from (main input first).
 *  "none" stops the inheritance; an aim that is gone counts as not said. */
export function aimsOf(tasks, aims) {
  const byId = new Map((tasks || []).map((t) => [t.id, t]))
  const known = new Set((aims || []).map((a) => a.id))
  const out = new Map()
  const find = (id, on) => {
    if (out.has(id)) return out.get(id)
    const t = byId.get(id)
    if (!t || on.has(id)) return null
    const own = t.record?.aim
    let aim = own === 'none' ? null : known.has(own) ? own : undefined
    if (aim === undefined) {
      on.add(id)
      aim = null
      for (const p of t.inputs || []) { aim = find(p, on); if (aim) break }
      on.delete(id)
    }
    out.set(id, aim)
    return aim
  }
  for (const id of byId.keys()) find(id, new Set())
  return out
}

/** The listed jobs (newest first) under their aims, the aim worked on last first; the rest apart. */
export function groupByAim(listed, aims, aimOf) {
  const of = new Map((aims || []).map((a) => [a.id, { aim: a, items: [] }]))
  const rest = []
  for (const t of listed) (of.get(aimOf.get(t.id))?.items || rest).push(t)
  const at = (g) => g.items[0]?.at || ''
  return { groups: [...of.values()].sort((a, b) => at(b).localeCompare(at(a))), rest }
}

const line = (s) => String(s || '').trim().split('\n')[0]

/** What a job is called in the list: what it changed, else (a job with no recipe of its own) what it is for. */
export const tryName = (t) => line(t.record?.change) || (t.recipe === 'remote' && line(t.record?.goal)) || t.name || t.recipe
