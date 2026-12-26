import { useState } from 'react'
import { Link } from 'react-router-dom'
import { plural } from './format'

/**
 * "7 open bookings with no ETA at POD not checked yet" on the due-date cards (RKS audit F143). The note named no booking and led nowhere, so nobody
 * filled the ETA; now it opens to the bookings, each one a link to where its ETA is typed.
 */
export function NoEtaNote({ ships, one, to = (s) => `/freight/${s.id}?tab=shipment` }: { ships: { id: string; ref: string }[] | undefined; one: string; /** where the ETA is typed */ to?: (s: { id: string; ref: string }) => string }) {
  const [open, setOpen] = useState(false)
  if (!ships?.length) return null
  return (
    <span data-testid="no-eta" className="block">
      <button type="button" className="rkc-link !ml-0 min-h-10 text-left sm:min-h-0" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {plural(ships.length, one)} with no ETA at POD, not checked yet
      </button>
      {open && (
        <span className="mt-1 flex flex-wrap gap-1.5">
          {ships.map((s) => <Link key={s.id} to={to(s)} title={`Enter the ETA of ${s.ref}`} className="rkc-pill rkc-pill-warn inline-flex min-h-10 items-center sm:min-h-0">{s.ref}</Link>)}
        </span>
      )}
    </span>
  )
}
