import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { Button } from '../ui/Button'

/** Builds the invoice PDF in the browser from the saved, locked figures and opens it (REQ-173). */
export function InvoicePdfButton({ invoiceId, label = 'PDF' }: { invoiceId: string; label?: string }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const open = async () => {
    setBusy(true)
    setErr('')
    try {
      const [{ pdf }, { createElement }, { loadInvoiceSnapshot }, { InvoiceDocument, loadInvoiceFonts }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('react'),
        import('../../lib/pdf/invoiceSnapshot'),
        import('../../lib/pdf/templates/InvoiceDocument'),
      ])
      const [snap, fonts] = await Promise.all([loadInvoiceSnapshot(invoiceId), loadInvoiceFonts()])
      const blob = await pdf(createElement(InvoiceDocument, { s: snap, f: fonts }) as never).toBlob()
      window.open(URL.createObjectURL(blob), '_blank')
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not build the PDF')
    }
    setBusy(false)
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void open()}><FileDown size={13} /> {busy ? 'Building…' : label}</Button>
      {err && <span className="text-xs text-red-600">{err}</span>}
    </span>
  )
}
