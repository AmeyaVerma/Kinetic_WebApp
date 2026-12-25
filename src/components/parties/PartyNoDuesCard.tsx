import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import { Pill } from '../ui/Pill'
import { fmtDay } from '../ui/format'
import { openInTab } from '../../lib/openFile'
import { NO_DUES_CHASE_DAYS, NO_DUES_EVENT, NO_DUES_TONE, fetchNoDuesForParty, noDuesFileUrl, type NoDuesPartyYear } from '../../lib/noDues'

/**
 * Change 3 (19 Dec 2026): the party's no-dues certificate status for every financial year it had an invoice or a bill in.
 * Shown only to Admin and people with the No-dues "see" box (the database returns nothing to anyone else, so nothing shows).
 * Marking asked or received is done on Finance > No-dues certificates.
 */
export function PartyNoDuesCard({ partyId }: { partyId: string }) {
  const [years, setYears] = useState<NoDuesPartyYear[] | null>(null)
  const load = useCallback(async () => setYears(await fetchNoDuesForParty(partyId)), [partyId])
  useEffect(() => {
    void load()
    const again = () => { void load() }
    window.addEventListener(NO_DUES_EVENT, again)
    return () => window.removeEventListener(NO_DUES_EVENT, again)
  }, [load])
  if (!years || years.length === 0) return null
  return (
    <section data-testid="party-no-dues">
      <h4 className="mb-2 text-sm font-semibold text-text">No-dues certificates</h4>
      <ul className="divide-y divide-border rounded-card border border-border bg-surface">
        {years.map((y) => (
          <li key={y.fyCode} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-[13px]">
            <span className="w-28 font-medium text-text">{y.label}</span>
            <Pill tone={y.chase ? 'er' : NO_DUES_TONE[y.status]}>{y.status}</Pill>
            <span className="text-text-2">
              {y.status === 'Asked on mail' && y.askedOn && <>on {fmtDay(y.askedOn)}{y.askedBy ? ` by ${y.askedBy}` : ''}{y.chase ? `, not received after ${NO_DUES_CHASE_DAYS} days` : ''}</>}
              {y.status === 'Received' && <>on {y.receivedOn ? fmtDay(y.receivedOn) : ''}{y.receivedBy ? ` by ${y.receivedBy}` : ''}</>}
            </span>
            {y.status === 'Received' && y.filePath && (
              <button type="button" className="inline-flex items-center gap-1 text-accent hover:underline" onClick={() => void openInTab(() => noDuesFileUrl(y.filePath!))}>
                {y.fileName || 'Certificate'}<ExternalLink size={11} />
              </button>
            )}
            <Link to={`/finance/no-dues?fy=${y.fyCode}`} className="ml-auto text-[12px] text-accent hover:underline">Open the year's list</Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
