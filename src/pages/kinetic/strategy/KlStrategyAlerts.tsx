import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../../../components/ops/ui'
import { AdminOnlyTag } from '../../../components/ui/AdminOnlyTag'
import { customerRhythm, fleetByPortBoard, istToday, strategyAlerts, tradeImbalance } from './klStrategy'
import { useStrategy } from './StrategyUi'

/**
 * Admin home alerts (19 Dec): customers past 1.5 times their usual booking gap, an agent whose confirmation time doubled against the
 * 3 months before, a lane whose win rate fell 20 points, a customer whose share of their boxes with us fell, a port whose idle boxes
 * pass the limit in Settings (default 20 boxes idle 15 days or more) and boxes with no move for 30 days or more. Admin only.
 */
export function KlStrategyAlerts() {
  const { data } = useStrategy(true)
  const today = istToday()
  const alerts = useMemo(() => {
    if (!data) return null
    const agentName = new Map(data.agents.map((a) => [a.id, a.name]))
    return strategyAlerts({
      rhythm: customerRhythm(data.bookings, today), rows: data.bookings, enq: data.enquiries, capacity: data.capacity,
      fleet: fleetByPortBoard(data.boxes, data.idleNow, data.turns, tradeImbalance(data.bookings), today, data.idleLimit.days),
      boxes: data.boxes, idleLimit: data.idleLimit, today, agentName: (id) => agentName.get(id) ?? 'An agent',
    })
  }, [data, today])
  return (
    <Card title={<span className="flex items-center gap-2">Strategy alerts <AdminOnlyTag /></span>} right={<Link to="/reports?view=nvocc" className="ops-link text-[12px]">Strategy dashboard</Link>}>
      {!alerts ? <p className="px-5 pb-4 text-[12px] text-text-muted">Reading…</p>
        : !alerts.length ? <p className="px-5 pb-4 text-[12px] text-text-muted">Nothing to flag today.</p>
          : (
            <ul className="divide-y divide-border">
              {alerts.map((a, i) => (
                <li key={i} className="px-5 py-2 text-[13px] text-text">
                  {a.link ? <Link className="hover:underline" to={a.link}>{a.text}</Link> : a.text}
                </li>
              ))}
            </ul>
          )}
    </Card>
  )
}
