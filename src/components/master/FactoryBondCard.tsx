import { useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import { BOND, addBond, bondSeen, bondText, bondYears, notShown } from '../../lib/factoryBond'
import { fmtDate, istDay } from '../../lib/dates'
import { openInTab } from '../../lib/openFile'
import type { Party } from '../../lib/types'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { askText } from '../ui/askText'
import { Button } from '../ui/Button'
import { Card, CardHeader } from '../ui/Card'
import { toastOk } from '../ui/Toast'

/** Factory bond of a customer, one per year (Kinetic). Without the consignee's bond of the year no DO of an NVOCC import goes out. It is removed in the paper list below, like any other paper. */
export function FactoryBondCard({ party, canEdit }: { party: Party; canEdit: boolean }) {
  const { partyDocuments, getPartyDocumentUrl, fetchPartyChildren } = useDataStore(), admin = String(useCurrentUser()?.role) === 'admin'
  const years = bondYears(istDay(new Date().toISOString()))
  const [year, setYear] = useState(years[years.length - 1]), [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const pick = useRef<HTMLInputElement>(null)
  const bonds = partyDocuments.filter((d) => d.partyId === party.id && !d.fromPortal && d.docKind?.startsWith(BOND)), of = (y: number) => bonds.find((d) => d.docKind === BOND + y)
  const old = [...new Set(bonds.map((d) => Number(d.docKind!.slice(BOND.length))))].filter((y) => !years.includes(y)).sort((a, b) => b - a)

  const take = async (file: File) => {
    setErr('')
    if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) return setErr('Choose a PDF, JPG or PNG.')
    setBusy('Reading the file…')
    const seen = bondSeen(await bondText(file, setBusy), year, party.legalName), not = notShown(seen, year)
    let why: string | null = null
    if (not) {
      if (!admin) { setBusy(''); return setErr(`Not uploaded: the file does not show ${not}. Upload this customer's factory bond for ${year}. If it is the right paper, ask an Admin.`) }
      setBusy('')
      why = await askText(`The file does not show ${not}. Keep it as the factory bond for ${year}?`, { label: 'Reason', okLabel: 'Keep it' })
      if (!why) return setErr('Not uploaded.')
    }
    setBusy('Uploading…')
    const bad = await addBond(party.id, year, file, seen, why)
    setBusy('')
    if (bad) return setErr(bad)
    await fetchPartyChildren(party.id)
    toastOk(`Factory bond ${year} is in.`)
  }

  return (
    <Card>
      <CardHeader title="Factory bond" />
      <ul className="divide-y divide-line px-5" data-testid="factory-bonds">
        {[...years].reverse().concat(old).map((y) => {
          const d = of(y)
          return (
            <li key={y} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-[13px]">
              {d ? <Check size={16} aria-hidden="true" className="text-ok" /> : <X size={16} aria-hidden="true" className="text-er" />}
              <b className="font-semibold text-heading">{y}</b>
              {d ? <>
                <span className="text-body">Received {fmtDate(d.uploadedAt)}{d.uploadedBy ? `, ${d.uploadedBy}` : ''}</span>
                <button type="button" className="font-semibold text-link hover:underline max-sm:min-h-10" onClick={() => void openInTab(() => getPartyDocumentUrl(d.storagePath))}>Open<span className="sr-only"> factory bond {y}</span></button>
                {d.reviewNote && <span className="basis-full pl-7 text-xs text-muted">{d.reviewNote}</span>}
              </> : <span className="text-er">Not received</span>}
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap items-end gap-3 px-5 pb-4 pt-2">
        {canEdit && <>
          {years.length > 1 && <label className="block text-xs text-muted">For the year
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} disabled={!!busy} className="mt-1 block rounded-input border border-line bg-surface px-3 py-2 text-[16px] text-heading md:text-sm">
              {[...years].reverse().map((y) => <option key={y}>{y}</option>)}
            </select>
          </label>}
          <input ref={pick} type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" data-testid="bond-file" aria-label={`Factory bond ${year}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f) }} />
          <Button size="sm" disabled={!!busy} onClick={() => pick.current?.click()}>{busy || `Upload factory bond ${year}`}</Button>
        </>}
        <p className="min-w-0 flex-1 basis-64 text-xs text-muted">As consignee of an NVOCC import: no DO goes out without the bond of that year.</p>
      </div>
      {err && <p role="alert" className="px-5 pb-4 text-[13px] text-er">{err}</p>}
    </Card>
  )
}
