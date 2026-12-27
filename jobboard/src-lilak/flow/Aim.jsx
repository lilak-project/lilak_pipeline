/**
 * The aim a job is a try at (Decision tab): which one, what this try changed, and the aim itself —
 * when it is reached, its state, the job whose result is used now, one line on how it ended.
 * A field is saved when it is left.
 */
import { useState } from 'react'
import Select from 'lilak-ui/components/Select.jsx'
import { tr } from 'lilak-ui/i18n.jsx'
import { Ico } from 'racklist/iconbutton.jsx'

const STATE = { 진행: 'aim_open', 달성: 'aim_met', 중단: 'aim_dropped' }   // stored in Korean, shown translated
export const aimState = (a) => tr(STATE[a.state] || 'aim_open')

function Field({ label, value, hint, onSave }) {
  return (
    <label className="fb-aim-f"><span>{label}</span>
      <input key={value || ''} defaultValue={value || ''} placeholder={hint}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }}
        onBlur={(e) => { const v = e.target.value.trim(); if (v !== (value || '')) onSave(v) }} />
    </label>
  )
}

export default function Aim({ task, aims, aimOf, onSave, onOpen }) {
  const [making, setMaking] = useState(false)
  const aim = aims.find((a) => a.id === aimOf.get(task.id))
  const own = task.record?.aim
  const pick = (v) => {
    if (v === 'new') { setMaking(true); return }
    setMaking(false)
    if (v === 'none') onSave({ job: task.id, aim: 'none' })
    else if (v === 'follow') onSave({ job: task.id, aim: '' })
    else onSave({ id: v, jobs: [task.id] })
  }
  const value = making ? 'new' : own === 'none' ? 'none' : aim && own === aim.id ? own : 'follow'
  return (
    <div className="fb-aim">
      <label className="fb-aim-f"><span>{tr('aim_of')}</span>
        <Select value={value} onChange={(e) => pick(e.target.value)}>
          <option value="follow">{aim && own !== aim.id ? tr('aim_follow', aim.title) : tr('aim_unset')}</option>
          <option value="none">{tr('aim_none')}</option>
          {aims.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
          <option value="new">{tr('aim_new')}</option>
        </Select>
      </label>
      {making && <Field label={tr('aim_title')} hint={tr('aim_title_hint')} onSave={(title) => { if (title) { setMaking(false); onSave({ title, jobs: [task.id] }) } }} />}
      <Field label={tr('aim_change')} value={task.record?.change} hint={tr('aim_change_hint')} onSave={(change) => onSave({ job: task.id, change })} />
      {aim && !making && (
        <>
          <Field label={tr('aim_title')} value={aim.title} onSave={(title) => title && onSave({ id: aim.id, title })} />
          <Field label={tr('aim_done')} value={aim.done} hint={tr('aim_done_hint')} onSave={(done) => onSave({ id: aim.id, done })} />
          <label className="fb-aim-f"><span>{tr('f_state')}</span>
            <Select value={aim.state || '진행'} onChange={(e) => onSave({ id: aim.id, state: e.target.value })}>
              {Object.keys(STATE).map((s) => <option key={s} value={s}>{tr(STATE[s])}</option>)}
            </Select>
          </label>
          <div className="fb-aim-f"><span>{tr('aim_current')}</span>
            {aim.current === task.id ? <b><Ico name="star" weight="fill" /> {tr('f_this')}</b> : <>
              {aim.current && <button type="button" className="rl-btn" onClick={() => onOpen(aim.current)}>★ ::{aim.current.slice(-6)}</button>}
              <button type="button" className="rl-btn" onClick={() => onSave({ id: aim.id, current: task.id })}>{tr('aim_use')}</button></>}
          </div>
          <Field label={tr('aim_outcome')} value={aim.outcome} hint={tr('aim_outcome_hint')} onSave={(outcome) => onSave({ id: aim.id, outcome })} />
        </>
      )}
    </div>
  )
}
