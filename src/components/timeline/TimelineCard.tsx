import { portShown } from '../../lib/portDisplay'
import { timelineRows, type Timeline } from '../../lib/timeline'
import { Card } from '../ops/ui'
import { fmtDay } from '../ops/format'
import { MdNote, MdWait } from '../md/MdRow'
import { AdminOnlyTag, useIsAdminView } from '../ui/AdminOnlyTag'
import { useTimeline, type Which } from './useTimeline'
import './timeline.css'

/** [{type: "20GP", n: 17}] of an enquiry as 17x20'GP */
const boxes = (v: unknown) => (Array.isArray(v) ? v : []).map((x: { type?: string; n?: number | string }) => `${x.n || ''}${x.n ? 'x' : ''}${String(x.type ?? '').replace(/^(\d{2})/, "$1'")}`).filter(Boolean).join(' + ')

/** January change 9: when the enquiry came, when the booking went out and was given, every change and delay with its reason. Admins only, in the database too. */
export function TimelineCard({ again, ...which }: Which & { again?: unknown }) {
  const admin = useIsAdminView(), t = useTimeline<Timeline>('booking_timeline', which, admin, again)
  if (!admin) return null
  const rows = t ? timelineRows(t, boxes, portShown) : []
  return (
    <Card title="Timeline" right={<AdminOnlyTag />}>
      <div data-testid="booking-timeline">
        {t === undefined ? <MdWait /> : t === null ? <MdNote bad>The timeline could not be read just now.</MdNote> : !rows.length ? <MdNote>Nothing on the timeline yet. It fills from the lifecycle.</MdNote>
          : <ol className="tl">{rows.map((r) => <li key={r.id} className={r.tone} data-kind={r.tone}><time>{r.on ? fmtDay(r.on) : 'No date'}</time><div><b>{r.title}</b>{r.detail && <span>{r.detail}</span>}</div></li>)}</ol>}
      </div>
    </Card>
  )
}
