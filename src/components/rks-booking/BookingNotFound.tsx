import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { otherCompanyOf } from '../../lib/otherCompanyRef'

/** A booking link that finds nothing. When the number belongs to another company the person works in, the page says so and opens it there (F88). */
export function BookingNotFound({ id, kinetic }: { id: string; kinetic: boolean }) {
  const companies = useAuthStore((s) => s.companies)
  const active = useAuthStore((s) => s.activeCompanyId)
  const setActiveCompany = useAuthStore((s) => s.setActiveCompany)
  const [busy, setBusy] = useState(false)
  const here = companies.find((c) => c.id === active)?.name ?? ''
  const other = otherCompanyOf(id, here, companies.filter((c) => c.id !== active))
  const back = <Link to="/freight" className="bk-link">{kinetic ? 'Back to freight jobs' : 'Back to Bookings'}</Link>
  if (!other) return <p className="bk-muted py-16 text-center text-[13px]">{kinetic ? 'Freight job not found.' : 'Booking not found.'} {back}</p>
  return (
    <div className="space-y-3 py-16 text-center text-[14px]" data-testid="booking-other-company">
      <p style={{ color: 'var(--bk-text)' }}><b>{id}</b> is a {other.word} booking. You are in {here}.</p>
      {other.company && (
        <button type="button" className="bk-btn bk-btn-primary" disabled={busy}
          onClick={() => { setBusy(true); void setActiveCompany(other.company!.id).then(() => window.location.assign(`${other.path}/${encodeURIComponent(id)}`), () => setBusy(false)) }}>{busy ? 'Opening…' : `Open it in ${other.company.name}`}</button>
      )}
      <p>{back}</p>
    </div>
  )
}
