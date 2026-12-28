import { logExport } from '../../lib/exportLog'
import { useState } from 'react'
import { Download, FileDown } from 'lucide-react'
import { Button } from '../ui/Button'
import { reportRenderError } from '../../lib/errorTracking'
import { useAccess } from '../../lib/access'
import { useRksLook } from '../../lib/company'
import { featureOn } from '../../lib/features'
import { frozenSnapshot } from '../../lib/frozenSnapshot'
import { issuedCopy, issuedFile, keepIssued } from '../../lib/issuedCopy'
import { useAuthStore } from '../../store/useAuthStore'
import { useIsAdminView } from '../ui/AdminOnlyTag'

const fileStem = (t: string) => t.replace(/[^A-Za-z0-9._-]+/g, '-')

/**
 * Builds the invoice PDF in the browser from the saved figures (REQ-173). Works for a draft (PROFORMA), a Tax Invoice, a Credit Note
 * and a Debit Note. RKS documents (the invoice is on an RKS booking) print in the revised RKS formats (17 Dec 2026), which run onto
 * more pages when the lines do not fit on one; Kinetic documents keep their own layouts. `purchase`: an RKS purchase invoice
 * (a vendor bill), on the same RKS format.
 */
export async function buildInvoicePdf(id: string, purchase = false, asTax = false, draft = false): Promise<{ blob: Blob; name: string }> {
  const [{ pdf }, { createElement }, { loadInvoiceFonts }] = await Promise.all([
    import('@react-pdf/renderer'),
    import('react'),
    import('../../lib/pdf/templates/InvoiceDocument'),
  ])
  const fonts = await loadInvoiceFonts()
  if (purchase) {
    const [{ loadRksPurchaseDoc }, { rksPdfBlob }] = await Promise.all([import('../../lib/pdf/rksDoc'), import('../../lib/pdf/templates/RksDocument')])
    const d = await loadRksPurchaseDoc(id)
    const blob = await rksPdfBlob(d, fonts)
    return { blob, name: `Purchase-${fileStem(d.docNo || 'invoice')}.pdf` }
  }
  const { loadInvoiceSnapshot } = await import('../../lib/pdf/invoiceSnapshot')
  const keeps = featureOn('issued_copy') // RKS, and Kinetic since SQL 3670
  // F136: an issued document is the file kept when it was first opened, not a new one built from today's address and booking
  const copy = keeps && !asTax && !draft ? await issuedCopy(id) : null
  if (copy?.path) {
    const kept = await issuedFile(copy.path)
    if (kept) return { blob: kept, name: `${fileStem(copy.snap.details?.number || copy.snap.title || 'invoice')}.pdf` }
  }
  const snap = frozenSnapshot(await loadInvoiceSnapshot(id, { asTax, draft }), copy?.snap)
  const isNote = snap.title === 'CREDIT NOTE' || snap.title === 'DEBIT NOTE'
  if (snap.rks) {
    const [{ rksDocFromInvoice }, { rksPdfBlob }] = await Promise.all([import('../../lib/pdf/rksDoc'), import('../../lib/pdf/templates/RksDocument')])
    const note = isNote ? await (await import('../../lib/pdf/noteSnapshot')).loadNoteSnapshot(id) : null
    const blob = await rksPdfBlob(rksDocFromInvoice(snap, note), fonts)
    if (keeps && !asTax && !draft && snap.issued && !copy?.path) void keepIssued(id, useAuthStore.getState().activeCompanyId, blob, snap)
    // a draft shown as the Tax Invoice it will become has no number yet, so the file is named after the booking
    return { blob, name: `${fileStem(asTax ? `Tax-Invoice-${snap.details.booking || 'draft'}-for-approval` : snap.details.number || snap.title)}.pdf` }
  }
  if (draft) throw new Error('This layout has no NOT APPROVED mark, so its PDF is not shown before the approval.')
  // F2: a credit or debit note has its own layout (two copies); the invoice PDF below is unchanged
  if (isNote) {
    const [{ loadNoteSnapshot }, { NoteDocument }] = await Promise.all([import('../../lib/pdf/noteSnapshot'), import('../../lib/pdf/templates/NoteDocument')])
    // a kept note is drawn again from what it said the first time (only when its file is gone)
    const note = (copy?.snap as { note?: Awaited<ReturnType<typeof loadNoteSnapshot>> } | undefined)?.note ?? await loadNoteSnapshot(id)
    const nb = await pdf(createElement(NoteDocument, { s: note, f: fonts }) as never).toBlob()
    if (keeps && !asTax && snap.issued && !copy?.path) void keepIssued(id, useAuthStore.getState().activeCompanyId, nb, { ...snap, note } as typeof snap)
    return { blob: nb, name: `${fileStem(note.details.number || note.title)}.pdf` }
  }
  const { InvoiceDocument } = await import('../../lib/pdf/templates/InvoiceDocument')
  const blob = await pdf(createElement(InvoiceDocument, { s: snap, f: fonts }) as never).toBlob()
  if (keeps && !asTax && snap.issued && !copy?.path) void keepIssued(id, useAuthStore.getState().activeCompanyId, blob, snap)
  return { blob, name: `${fileStem(snap.details.number || snap.title)}.pdf` }
}

/** W4b: at RKS the invoice PDF is money, so it goes only to Admin and people with the invoices tick (Accounts); staff do not get the button. */
export function useMayInvoicePdf(): boolean {
  const access = useAccess(), rks = useRksLook(), adminView = useIsAdminView()
  return !rks || adminView || access.can('acc.invoices.view')
}

/**
 * PDF for one invoice: View opens it in a new tab, Download saves the file. `compact` is the list version (a "PDF" link
 * and a small download arrow); the default is two buttons for the open invoice.
 */
export function InvoicePdfButton({ invoiceId, label = 'PDF', compact = false, unsaved = false, purchase = false }: { invoiceId: string; label?: string; compact?: boolean; /** invoiceId is a purchase invoice (vendor bill) id: shown to Admin and people with the payables tick */ purchase?: boolean; /** The open invoice has edits that are not saved yet: the PDF shows the saved one, so ask to save first. */ unsaved?: boolean }) {
  const [busy, setBusy] = useState<'view' | 'download' | null>(null)
  const access = useAccess(), adminView = useIsAdminView(), may = useMayInvoicePdf()
  const allowed = purchase ? adminView || access.can('acc.payables.view') : may
  const [err, setErr] = useState('')
  const run = async (mode: 'view' | 'download') => {
    if (unsaved) { setErr('You have unsaved changes. Save the invoice first, then open the PDF.'); return }
    setBusy(mode)
    setErr('')
    // the tab is opened first, in the click, so a pop-up blocker does not stop it while the PDF is built
    const tab = mode === 'view' ? window.open('', '_blank') : null
    try {
      const { blob, name } = await buildInvoicePdf(invoiceId, purchase)
      logExport('pdf', name)
      const url = URL.createObjectURL(blob)
      if (mode === 'view') { if (tab) tab.location.href = url; else window.open(url, '_blank') }
      else { const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000) }
    } catch (e) {
      tab?.close()
      // 1520: a Tax Invoice waiting for the customer's TDS letter is held back on purpose; say why instead of logging an error
      if (e instanceof Error && e.name === 'TdsLetterBlock') { setErr(e.message); setBusy(null); return }
      // a clear message with a retry, and the failure is logged with the invoice id
      reportRenderError(e instanceof Error ? e : new Error(String(e)), `${purchase ? 'Purchase' : 'Invoice'} PDF ${invoiceId}`)
      setErr('The PDF could not be made. Press the button again to retry; if it keeps failing, tell your Admin (it has been logged).')
    }
    setBusy(null)
  }
  if (!allowed) return null
  if (compact) {
    return (
      <span className="inline-flex items-center gap-1">
        <button className="text-heading hover:underline disabled:opacity-50" disabled={!!busy} onClick={() => void run('view')}>{busy === 'view' ? 'Building…' : label}</button>
        <button title="Download PDF" aria-label="Download PDF" className="text-muted hover:text-heading disabled:opacity-50" disabled={!!busy} onClick={() => void run('download')}><Download size={12} /></button>
        {err && <span className="text-xs text-red-600">{err}</span>}
      </span>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void run('view')}><FileDown size={13} /> {busy === 'view' ? 'Building…' : 'View PDF'}</Button>
      <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void run('download')}><Download size={13} /> {busy === 'download' ? 'Building…' : 'Download PDF'}</Button>
      {err && <span className="text-xs text-red-600">{err}</span>}
    </span>
  )
}
