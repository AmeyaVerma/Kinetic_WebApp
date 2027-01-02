import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { PdfPages } from '../ui/PdfPages'
import { KIND_WORD, type PurchaseKind } from './PurchaseDocs'
import { Loading } from '../ui/Loading'
import { readDitFiles } from './DitFiles'
import { DocCompare } from '../approvals/DocCompare'

/**
 * Approving a proforma (Siddharth, 23 Dec, SQL 2860): when the maker uploaded a purchase invoice with it, the approver sees that PDF too, to
 * compare. How the two are shown is DocCompare.
 */
interface Doc { id: string; file_name: string; path: string; vendor: string | null; vendor_invoice_no: string | null; by: string; kind?: PurchaseKind | 'dit' }
const WORD: Record<PurchaseKind | 'dit', string> = { ...KIND_WORD, dit: 'DIT certificate' }

type Sales = (lead?: ReactNode) => ReactNode
export function PurchaseCompare({ invoiceId, sales, phone, word = 'Sales invoice', onSide, onTabs }: { /** told whether there is another document beside the invoice, so its bar has tabs */ onTabs?: (on: boolean) => void; invoiceId: string; /** told when the two stand side by side, so the page can make room */ onSide?: (on: boolean) => void; /** draws the invoice, with these tabs in its bar */ sales: Sales; phone: boolean; word?: string }) {
  const [bought, setDocs] = useState<Doc[]>([])
  const [dits, setDits] = useState<Doc[]>([])
  const docs = [...bought, ...dits]
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    setDocs([]); setDits([]); setFailed(false)
    void Promise.resolve(supabase.rpc('purchase_docs_for_invoice', { p_invoice: invoiceId })).then(({ data, error }) => { if (live) { if (error) setFailed(true); else setDocs((data as Doc[]) ?? []) } }, () => { if (live) setFailed(true) })
    void readDitFiles(invoiceId).then((r) => { if (!live) return; if (r.failed) setFailed(true); else setDits(r.files.map((f) => ({ id: f.id, file_name: f.file_name, path: f.path, vendor: null, vendor_invoice_no: null, by: f.uploaded_by_name ?? 'Staff', kind: 'dit' }))) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [invoiceId])
  const some = docs.length > 0
  useEffect(() => { onTabs?.(some) }, [some, onTabs])
  const nameOf = (d: Doc, i: number, side: boolean) => `${WORD[d.kind ?? 'other']}${docs.filter((x) => (x.kind ?? 'other') === (d.kind ?? 'other')).length > 1 ? ` ${docs.slice(0, i + 1).filter((x) => (x.kind ?? 'other') === (d.kind ?? 'other')).length}` : ''}${d.vendor && !phone && !side ? ` · ${d.vendor}` : ''}`
  const whoOf = (d: Doc) => [d.vendor, d.file_name, d.vendor_invoice_no && `no. ${d.vendor_invoice_no}`, `uploaded by ${d.by}`].filter(Boolean).join(' · ')
  return <DocCompare of={invoiceId} word={word} main={sales} phone={phone} onSide={onSide} problem={failed ? 'Could not check for a purchase invoice or DIT certificate. Open this again before you approve.' : null}
    docs={(side) => docs.map((d, i) => ({ id: d.id, name: nameOf(d, i, side), title: whoOf(d), draw: (lead) => <PurchaseFile key={d.id} d={d} lead={lead} /> }))} />
}

export function PurchaseFile({ d, lead }: { d: Doc; lead: ReactNode }) {
  const [blob, setBlob] = useState<Blob | null>(null)
  const [img, setImg] = useState('')
  const [bad, setBad] = useState(false)
  useEffect(() => {
    let live = true, url = ''
    void supabase.storage.from('ff-doc-files').download(d.path).then(({ data, error }) => {
      if (!live) return
      if (error || !data) { setBad(true); return }
      if (/\.(jpe?g|png)$/i.test(d.path) || data.type.startsWith('image/')) { url = URL.createObjectURL(data); setImg(url) } else setBlob(data)
    }, () => { if (live) setBad(true) })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [d.path])
  return (
    <>
      {(bad || img || !blob) && <div className="flex min-h-11 items-center border-b border-border px-2">{lead}</div>}
      {bad ? <p role="alert" className="px-6 py-10 text-center text-fs-body text-text">{d.kind === 'dit' ? 'The DIT certificate' : 'The purchase invoice'} could not be opened.</p>
        : img ? <div className="min-h-0 flex-1 overflow-auto bg-surface-head p-2"><a href={img} target="_blank" rel="noreferrer" title="Open full size"><img src={img} alt={d.file_name} className="mx-auto max-w-full bg-white shadow-card" /></a></div>
          : blob ? <PdfPages blob={blob} name={d.file_name} className="flex-1" lead={lead} /> : <div className="py-16"><Loading /></div>}
    </>
  )
}
