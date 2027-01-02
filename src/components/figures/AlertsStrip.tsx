import { Link } from 'react-router-dom'
import type { CompanyFigures } from '../../lib/companyFigures'
import { plural } from '../ops/format'
import { useAlerts } from './useAlerts'
import './alerts.css'

/** On an Admin's Home (January change 34): how much is out of line, and the way to the Alerts page. */
export function AlertsStrip({ d }: { d: CompanyFigures | null | undefined }) {
  const { a } = useAlerts(d)
  const parts = a ? [a.below.length && `${plural(a.below.length, 'booking')} below the margin floor`, a.idle.length && `${plural(a.idle.length, 'customer')} with no booking in 30 days`, a.credit.length && `${plural(a.credit.length, 'customer')} over the credit limit`, a.over.length && `${plural(a.over.length, 'line invoice')} above buy + rebate`].filter(Boolean) : []
  return <Link to="/alerts" className={`al-strip ${a?.n ? 'on' : ''}`} data-testid="alerts-strip" aria-busy={a === undefined}>
    <b>Alerts</b><span>{a === undefined ? 'Reading' : a === null ? 'Could not be read just now' : parts.length ? parts.join(' · ') : 'Nothing is out of line'}</span><span className="cf-open">Open alerts ›</span>
  </Link>
}
