/**
 * Settings tab (a manager's): which projects' jobs this jobboard takes in from jobrun.
 * By default its share set's project_manager projects (pull_stark.pull_scope); a list
 * typed here (settings.pullProjects) says instead, and "set's" goes back. Jobs already
 * on the board stay whatever is chosen — only new ones are filtered.
 */
import { useEffect, useState } from 'react'
import { tr } from 'lilak-ui/i18n.jsx'
import { RackField } from 'racklist'
import { PORTAL_BASE, authHeaders } from 'racklist/portal.js'

export default function PullScope({ api }) {
  const [scope, setScope] = useState(null)
  const own = api.doc?.settings?.pullProjects
  const [text, setText] = useState('')
  const sig = JSON.stringify(own ?? null)
  useEffect(() => {
    setText(Array.isArray(own) ? own.join(' ') : '')
    fetch(`${PORTAL_BASE}/api/pull-scope`, { headers: authHeaders() }).then((r) => (r.ok ? r.json() : null)).then(setScope).catch(() => setScope(null))
  }, [sig])   // eslint-disable-line react-hooks/exhaustive-deps
  const list = text.split(/[\s,]+/).filter(Boolean)
  const save = (v) => {
    const settings = { ...(api.doc?.settings || {}) }
    if (v) settings.pullProjects = v
    else delete settings.pullProjects
    api.commit({ settings }, tr('jb_scope_saved'))
  }
  const from = scope?.source === 'settings' ? tr('jb_scope_from_settings')
    : scope?.source === 'set' ? tr('jb_scope_from_set', scope.place) : tr('jb_scope_from_none')
  return (
    <div className="rl-rec">
      <RackField label={tr('jb_scope')}>
        <div className="rl-rows">
          <span>{scope ? (scope.tags.length ? scope.tags.join(' · ') : tr('jb_scope_nothing')) : '…'}</span>
          <span className="rl-hint">{from}</span>
          <div className="rl-mcp-line">
            <input className="rl-in" value={text} placeholder={tr('jb_scope_ph')} aria-label={tr('jb_scope')}
              onChange={(e) => setText(e.target.value)} />
            <button type="button" className="rl-btn" disabled={!list.length || list.join(' ') === (own || []).join(' ')}
              onClick={() => save(list)}>save</button>
            <button type="button" className="rl-btn" disabled={!Array.isArray(own)} onClick={() => save(null)}>{tr('jb_scope_use_set')}</button>
          </div>
          <span className="rl-hint">{tr('jb_scope_hint')}</span>
        </div>
      </RackField>
    </div>
  )
}
