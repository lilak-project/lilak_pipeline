/**
 * The line above the flow drawing (when it is drawn, App FLOW): room for the board's
 * controls in the middle, the wide view on the right. One jobboard is one project, so
 * there is no board to choose.
 */
import { tr } from 'lilak-ui/i18n.jsx'
import { Ico } from 'racklist/iconbutton.jsx'

export const ZOOMS = [1, 0.75, 0.5, 0.35]

export function BoardBar({ wide, onWide, zoom = 1, onZoom }) {
  const i = ZOOMS.indexOf(zoom)
  return (
    <div className="fb-bbar" data-nofocus>
      <div className="fb-bbar-mid" />
      {wide && onZoom && <>
        <button type="button" className="rl-btn rl-key" title={tr('zoom_out')} aria-label={tr('zoom_out')} disabled={i === ZOOMS.length - 1} onClick={() => onZoom(ZOOMS[i + 1])}><Ico name="minus" /></button>
        <button type="button" className="fb-bbar-wide" title={tr('zoom_reset')} onClick={() => onZoom(1)}>{Math.round(zoom * 100)}%</button>
        <button type="button" className="rl-btn rl-key" title={tr('zoom_in')} aria-label={tr('zoom_in')} disabled={i === 0} onClick={() => onZoom(ZOOMS[i - 1])}><Ico name="plus" /></button>
      </>}
      <button type="button" className="fb-bbar-wide" aria-pressed={wide} onClick={onWide}>{tr(wide ? 'board_narrow' : 'board_wide')}</button>
    </div>
  )
}
