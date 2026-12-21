import { useState } from 'react'
import { Receipt } from 'lucide-react'
import { Button } from '../ui/Button'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { reportRenderError } from '../../lib/errorTracking'
import { logExport } from '../../lib/exportLog'

/**
 * "Make Receipt" (Ameya 20 Dec 2026, SQL 2060): downloads the Payment Receipt of a Tax Invoice. Shown only on RKS, only for a
 * Tax Invoice whose status is Paid, to the people who get the invoice PDF (Admin or the Invoices view tick), and placed to the right
 * of Paid ("button should be at the right of paid"). The database checks the same again and gives the receipt its number.
 */
export function MakeReceiptButton({ invoiceId, docKind, status, compact = false }: { invoiceId: string; docKind: string | null | undefined; status: string | null | undefined; compact?: boolean }) {
  const rks = useCompanyKind() !== 'fedrex' // Kinetic too (21 Dec; SQL 2600 gives it KLR receipt numbers)
  const access = useAccess(); const adminView = useIsAdminView()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!rks || docKind !== 'Tax Invoice' || status !== 'Paid' || !(adminView || access.can('acc.invoices.view'))) return null
  const run = async () => {
    setBusy(true); setErr('')
    try {
      const [{ loadRksReceiptDoc }, { rksReceiptBlob }, { loadInvoiceFonts }] = await Promise.all([
        import('../../lib/pdf/rksReceipt'), import('../../lib/pdf/templates/RksReceiptDocument'), import('../../lib/pdf/templates/InvoiceDocument'),
      ])
      const [d, fonts] = await Promise.all([loadRksReceiptDoc(invoiceId), loadInvoiceFonts()])
      const blob = await rksReceiptBlob(d, fonts)
      const name = `Receipt-${d.receiptNo.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`
      logExport('pdf', name)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (e) {
      const named = e instanceof Error && (e.name === 'ReceiptRefused' || e.name === 'TdsLetterBlock')
      if (named) setErr((e as Error).message)
      else {
        reportRenderError(e instanceof Error ? e : new Error(String(e)), `Receipt PDF ${invoiceId}`)
        setErr('The receipt could not be made. Press the button again to retry; if it keeps failing, tell your Admin (it has been logged).')
      }
    }
    setBusy(false)
  }
  return (
    <span className="inline-flex items-center gap-2">
      {compact
        ? <button type="button" data-testid="make-receipt" className="font-semibold text-link hover:underline disabled:opacity-50" disabled={busy} onClick={() => void run()}>{busy ? 'Making…' : 'Make Receipt'}</button>
        : <Button size="sm" variant="secondary" data-testid="make-receipt" disabled={busy} onClick={() => void run()}><Receipt size={13} /> {busy ? 'Making…' : 'Make Receipt'}</Button>}
      {err && <span className="text-xs text-red-600">{err}</span>}
    </span>
  )
}
