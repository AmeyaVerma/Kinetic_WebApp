import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { PdfPages } from '../ui/PdfPages'
import { buildInvoicePdf } from '../invoicing/InvoicePdfButton'
import { PurchaseFile } from '../invoicing/PurchaseCompare'
import type { Report } from '../../lib/companyReport'

/** An invoice to read, nothing to edit: our own invoice as its PDF, or the file of a line or vendor invoice as it was uploaded. */
export interface DocToOpen { kind: 'sale' | 'buy'; id: string; title: string; sub?: string }

/** Which document a row of the Company report is, by its id: null when it is only in Zoho, so there is no file to open. */
export function docOf(r: Pick<Report, 'data'>, id: string, title: string, sub?: string): DocToOpen | null {
  const own = r.data.invoices.find((i) => i.id === id || `${i.id}p` === id)
  if (own) return { kind: 'sale', id: own.id, title, sub }
  const b = r.data.buys.find((x) => x.id === id || x.zb?.id === id)
  return b ? { kind: 'buy', id: b.id, title, sub } : null
}

export function DocPdf({ doc, onClose }: { doc: DocToOpen | null; onClose: () => void }) {
  return (
    <Modal open={!!doc} onClose={onClose} wide title={doc?.title ?? ''} subtitle={doc?.sub}>
      <div className="flex h-[70vh] min-h-0 flex-col max-md:h-[calc(100dvh-8rem)]" data-testid="doc-pdf">{doc && (doc.kind === 'sale' ? <Sale key={doc.id} id={doc.id} /> : <Buy key={doc.id} id={doc.id} />)}</div>
    </Modal>
  )
}

function Sale({ id }: { id: string }) {
  const [pdf, setPdf] = useState<{ blob: Blob; name: string } | null>(null)
  const [err, setErr] = useState('')
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let live = true
    setPdf(null); setErr('')
    buildInvoicePdf(id).then((x) => { if (live) setPdf(x) }, (e: unknown) => { if (live) setErr(e instanceof Error && e.name === 'TdsLetterBlock' ? e.message : 'The invoice PDF could not be made.') })
    return () => { live = false }
  }, [id, again])
  if (err) return <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"><p role="alert" className="text-fs-body text-text">{err}</p><Button variant="secondary" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div>
  return <PdfPages blob={pdf?.blob ?? null} name={pdf?.name ?? 'invoice'} className="flex-1" />
}

function Buy({ id }: { id: string }) {
  const [d, setD] = useState<{ file_name: string; path: string | null } | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    // nobody may read sales_purchase_docs itself: the list function hands out the files this person may open
    void Promise.resolve(supabase.rpc('purchase_docs_list', { p_all: true })).then(({ data }) => { if (live) setD((data as { docs?: { id: string; file_name: string; path: string | null }[] } | null)?.docs?.find((x) => x.id === id) ?? null) }, () => { if (live) setD(null) })
    return () => { live = false }
  }, [id])
  if (d === undefined) return <div className="py-16"><Loading /></div>
  if (!d?.path) return <p role="alert" className="px-6 py-10 text-center text-fs-body text-text">The file could not be opened. Close this and try again.</p>
  return <PurchaseFile d={{ id, file_name: d.file_name, path: d.path, vendor: null, vendor_invoice_no: null, by: '' }} lead={null} />
}
