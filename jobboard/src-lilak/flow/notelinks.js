// jobboard ↔ note, kept free of React so notelinks.check.mjs can run it.
// A job is written `::326bbd` in a note (note's JobTicket); its pictures there carry `#job/326bbd/NN`
// on the embed's line or the line above it (`![[name.png]]`, note's own spelling).

const HASH = /::([0-9a-f]{6})\b/g
const WIKI = /\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g
const QUOTED = /["“]([^"”\n]{2,160})["”]/g

/** A written text as pieces: plain text, a job (`::326bbd`, kept only when `jobOf(hash)` knows it), or a
 *  note (`[[title]]`, or "title" in quotes when a note of exactly that title exists in `titles`). */
export function splitRefs(text, jobOf = () => null, titles = new Map()) {
  const s = String(text || '')
  const marks = []
  for (const m of s.matchAll(HASH)) { const id = jobOf(m[1]); if (id) marks.push({ at: m.index, end: m.index + m[0].length, t: 'job', v: m[0], id }) }
  for (const m of s.matchAll(WIKI)) { const id = titles.get(m[1].trim()); if (id) marks.push({ at: m.index, end: m.index + m[0].length, t: 'note', v: m[1].trim(), id }) }
  for (const m of s.matchAll(QUOTED)) { const id = titles.get(m[1].trim()); if (id) marks.push({ at: m.index, end: m.index + m[0].length, t: 'note', v: m[0], id }) }
  marks.sort((a, b) => a.at - b.at)
  const out = []
  let at = 0
  for (const k of marks) {
    if (k.at < at) continue                       // overlapping: the first one wins
    if (k.at > at) out.push({ t: 'text', v: s.slice(at, k.at) })
    out.push(k)
    at = k.end
  }
  if (at < s.length) out.push({ t: 'text', v: s.slice(at) })
  return out
}

/** The pictures of job `hash` in a note's body: an embed (`![[name]]` or `![](name)`) whose own line or
 *  the line above it says `#job/<hash>` (`/NN` numbers it). [{ name, caption, n }] in the note's order. */
export function jobFigures(body, hash) {
  const lines = String(body || '').split('\n')
  const tag = new RegExp(`#job/${hash}(?:/(\\d+))?`)
  const out = []
  lines.forEach((ln, i) => {
    for (const m of ln.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const name = (m[1] || m[2] || '').trim()
      let j = i - 1
      while (j >= 0 && !lines[j].trim()) j--
      const here = tag.exec(ln) || (j >= 0 && tag.exec(lines[j]))
      if (!here || !name || /^https?:|^\//.test(name)) continue   // only the note's own files
      out.push({ name, caption: (j >= 0 && tag.test(lines[j]) ? lines[j] : ln).replace(m[0], '').trim(), n: here[1] ? Number(here[1]) : null })
    }
  })
  return out.sort((a, b) => (a.n ?? 1e9) - (b.n ?? 1e9))
}

/** What a note writes to show one of this job's output files without copying it: `![](address)`. */
export const jobFileMarkdown = (base, jobId, name) =>
  `![${name.replace(/[[\]()\\]/g, '\\$&')}](${base}/api/jobrun/${encodeURIComponent(jobId)}/file/${encodeURIComponent(name).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))})`
