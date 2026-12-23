// A job's short id and the find box (`::326bbd`): kept free of React so find.check.mjs can run it.

/** The end of a job's id (jobrun's `YYYYMMDD-HHMMSS-xxxxxx`): the `xxxxxx` a note writes as `::xxxxxx`. */
export const jobHash = (t) => String(t?.record?.jobId || t?.jobId || t?.id || '').split('-').pop().slice(-6).toLowerCase()

/** A find that names a job by its short id: `326bbd`, `::326bbd`, `#326bbd` or `#job/326bbd`
 *  (3–6 hex), as that hex; null for any other words. */
export const hashQuery = (q) => {
  const m = /^(?:::|#(?:job\/)?)?([0-9a-f]{3,6})$/i.exec(String(q || '').trim())
  return m ? m[1].toLowerCase() : null
}

/** Does the find box keep this job? Its short id (from its end), else its words (title, name,
 *  recipe, run, label, goal, change, tags — what the find box's hint names). An empty find keeps every job. */
export function jobMatches(t, q) {
  const s = String(q || '').trim().toLowerCase()
  if (!s) return true
  const h = hashQuery(s)
  if (h && jobHash(t).endsWith(h)) return true
  const r = t?.record || {}
  return [r.title, t?.name, t?.recipe, r.recipe, r.run, t?.run, r.label, r.jobId, r.goal, r.change, ...(r.tags || [])]
    .some((v) => v != null && String(v).toLowerCase().includes(s))
}
