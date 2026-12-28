import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '../ui/Button'
import { downloadTdsFormat, loadTdsFormat, withTyped, type TdsFormatData, type TdsTyped } from '../../lib/tdsFormat'

/** 28 Dec: the TDS declaration format with this booking's invoice on it, to give to the customer. More than one invoice: one is picked. */
export function TdsFormatButton({ ff, booking, invoice, typed }: { ff?: string | null; booking?: string | null; invoice?: string | null; /** the figures of an open payment panel, not saved yet */ typed?: TdsTyped }) {
  const [d, setD] = useState<TdsFormatData | null>(null)
  const [pick, setPick] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => { let on = true; void loadTdsFormat({ ff, booking, invoice }).then((x) => { if (on) setD(x) }); return () => { on = false } }, [ff, booking, invoice])
  if (!d || d.invoices.length === 0) return null
  const one = d.invoices.find((i) => i.id === pick) ?? d.invoices[0]
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" className="max-sm:min-h-10" data-testid="tds-format" title="Word file for the customer's letterhead: they fill in the blanks, sign, stamp and send it back" onClick={() => void downloadTdsFormat(d, withTyped(one, typed)).catch(() => setErr('The format could not be made. Try again.'))}><Download size={13} aria-hidden /> Format for the customer</Button>
      {d.invoices.length > 1 && <select className="h-10 rounded border border-line bg-surface px-1.5 font-mono text-body sm:h-7" aria-label="Invoice on the format" value={one.id} onChange={(e) => setPick(e.target.value)}>{d.invoices.map((i) => <option key={i.id} value={i.id}>{i.no}</option>)}</select>}
      {err && <span className="text-red-600">{err}</span>}
    </span>
  )
}
