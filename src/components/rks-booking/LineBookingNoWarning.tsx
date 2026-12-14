import { Link } from 'react-router-dom'
import { useLineBookingNoClash } from '../../lib/lineBookingNo'

/**
 * Part E (final decisions): "warn when a line booking number is already on another booking". Put it right under the Line booking no.
 * field: <LineBookingNoWarning value={lineBookingNo} exclude={dbId} />. Shows nothing while the number is new (or before SQL 1183).
 * Part B owns the booking form (RksBookingWizard.tsx, ShipmentView.tsx) and places it there.
 */
export function LineBookingNoWarning({ value, exclude }: { value: string | null | undefined; exclude?: string | null }) {
  const rows = useLineBookingNoClash(value, exclude)
  if (rows.length === 0) return null
  return (
    <p className="mt-1 text-[11px] text-warning" role="status">
      Already on {rows.map((r, i) => <span key={r.id}>{i > 0 ? ', ' : ''}<Link to={`/freight/${r.id}`} className="font-semibold underline">{r.ref}</Link>{r.stage ? ` (${r.stage})` : ''}</span>)}. Check the number before saving.
    </p>
  )
}
