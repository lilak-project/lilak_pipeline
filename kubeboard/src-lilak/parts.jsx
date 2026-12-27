import './strings.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { tr } from 'lilak-ui/i18n.jsx'
import { loadInside } from './api.js'

const EVERY = 10000               // the backend's own beat (cluster.py INTERVAL)

/** In the title bar: reads the list again while the page is looked at, and says so when the cluster is not answering. */
export function Fresh({ api }) {
  const now = useRef(api.reload)
  now.current = api.reload
  useEffect(() => {
    const look = () => { if (!document.hidden) now.current?.() }
    const t = setInterval(look, EVERY)
    document.addEventListener('visibilitychange', look)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [])
  const { error, readAt } = api.doc || {}
  if (!api.doc || (!error && readAt)) return null
  return <span className="kb-lost" title={error}>{!error ? tr('kb_first') : readAt ? tr('kb_lost', Math.round((Date.now() / 1000 - readAt) / 60)) : tr('kb_never')}</span>
}

/** The command line and the end of the log, for the job's owner and managers. */
export function Inside({ rec }) {
  const [got, setGot] = useState(null)
  const [bad, setBad] = useState('')
  const box = useRef(null)
  const atEnd = useRef(true)
  useEffect(() => {
    if (!rec.mine) return undefined
    let off = false
    const look = () => loadInside(rec.id).then((x) => { if (!off) { setGot(x); setBad('') } }).catch((e) => { if (!off) setBad(e.message) })
    look()
    const t = rec.state === 'running' ? setInterval(() => { if (!document.hidden) look() }, EVERY) : 0
    return () => { off = true; clearInterval(t) }
  }, [rec.id, rec.mine, rec.state])
  useLayoutEffect(() => { if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight }, [got])
  if (!rec.mine) return <span className="rl-hint">{tr('kb_not_yours')}</span>
  if (bad) return <span className="rl-warn">{bad}</span>
  if (!got) return <span className="rl-hint">…</span>
  return (
    <div className="kb-in">
      <pre className="kb-cmd">{got.command || tr('kb_no_command')}</pre>
      {got.log
        ? <pre className="kb-log" ref={box} onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}>{got.log}</pre>
        : <span className="rl-hint">{tr('kb_no_log')}</span>}
    </div>
  )
}
