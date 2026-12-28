import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { PdfPages } from '../ui/PdfPages'
import { reportRenderError } from '../../lib/errorTracking'
import { logExport } from '../../lib/exportLog'
import { useMayInvoicePdf } from './InvoicePdfButton'
import { DRAFT_MARK, stampDraft } from '../../lib/pdf/draftMark'

/**
 * The PDF of an invoice that is not approved yet, to read before it is sent for approval (Siddharth, 28 Dec, RKS and Kinetic). It opens on the page,
 * with DRAFT, NOT APPROVED across every page; the clean PDF still comes after the approval (22 Dec). `before` saves what was typed first, and gives false when that failed.
 */
export function DraftPdfButton({ invoiceId, before, compact = false }: { invoiceId: string; before?: () => Promise<boolean>; compact?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [shown, setShown] = useState<{ blob: Blob; name: string } | null>(null)
  if (!useMayInvoicePdf()) return null
  const open = async () => {
    setBusy(true); setErr('')
    try {
      if (before && !(await before())) { setBusy(false); return }
      const { buildInvoicePdf } = await import('./InvoicePdfButton')
      const { blob, name } = await buildInvoicePdf(invoiceId)
      const draft = `Draft-${name}`
      setShown({ blob: await stampDraft(blob), name: draft })
      logExport('pdf', draft)
    } catch (e) {
      if (e instanceof Error && e.name === 'TdsLetterBlock') setErr(e.message)
      else { reportRenderError(e instanceof Error ? e : new Error(String(e)), `Draft invoice PDF ${invoiceId}`); setErr('The PDF could not be made. Press again to retry.') }
    }
    setBusy(false)
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {compact ? <button type="button" data-testid="draft-pdf" className="text-heading hover:underline disabled:opacity-50" disabled={busy} onClick={() => void open()}>{busy ? 'Building…' : 'View draft'}</button>
        : <Button size="sm" variant="secondary" data-testid="draft-pdf" disabled={busy} onClick={() => void open()}><FileDown size={13} /> {busy ? 'Building…' : 'View PDF'}</Button>}
      {err && <span role="alert" className="text-xs text-red-600">{err}</span>}
      <Modal open={!!shown} onClose={() => setShown(null)} wide title="Invoice PDF" subtitle={`${DRAFT_MARK}. The final PDF comes after approval.`}>
        {shown && <PdfPages blob={shown.blob} name={shown.name} className="h-[68vh] max-md:h-[78vh]" />}
      </Modal>
    </span>
  )
}
