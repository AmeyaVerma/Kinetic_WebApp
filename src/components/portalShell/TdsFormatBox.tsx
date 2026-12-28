import { useEffect, useState } from 'react'
import { BTN, LABEL } from './PortalShell'
import { blankInvoice, downloadTdsFormat, loadTdsFormat, type TdsFormatData } from '../../lib/tdsFormat'

/** 28 Dec: the customer gets the TDS declaration ready with their invoice on it, prints it on their letterhead, fills it in, signs, stamps and sends it back. */
export function TdsFormatBox({ shipment }: { shipment?: string | null }) {
  const [d, setD] = useState<TdsFormatData | null>(null)
  const [pick, setPick] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => { let on = true; void loadTdsFormat({ ref: shipment || null }).then((x) => { if (on) setD(x) }); return () => { on = false } }, [shipment])
  if (!d) return null
  const one = pick === 'blank' ? blankInvoice(d) : d.invoices.find((i) => i.id === pick) ?? d.invoices[0] ?? blankInvoice(d)
  return (
    <div className="rounded-lg border border-row-line bg-surface-head p-3 text-[13px]" data-testid="tds-format-box">
      <p className="font-medium">Use our TDS declaration format</p>
      <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-text-muted"><li>Download it.{one.id ? ' Your invoice is already on it.' : ' Type your invoice number, date and amounts on it.'}</li><li>Type in the blanks and print it on your letterhead.</li><li>Sign, stamp, scan and send it here.</li></ol>
      {d.invoices.length > 0 && <label className={`mt-2 block ${LABEL}`}>Invoice<select className="ops-input mt-1 block w-full" value={one.id || 'blank'} onChange={(e) => setPick(e.target.value)}>{d.invoices.map((i) => <option key={i.id} value={i.id}>{i.no}</option>)}<option value="blank">Not in this list</option></select></label>}
      <button type="button" className={`mt-2 ${BTN}`} onClick={() => void downloadTdsFormat(d, one).catch(() => setErr('The format could not be made. Try again.'))}>Download the format (Word)</button>
      {err && <p className="mt-1 text-danger" role="alert">{err}</p>}
    </div>
  )
}
