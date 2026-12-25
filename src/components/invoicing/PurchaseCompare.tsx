import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { PdfPages } from '../ui/PdfPages'
import { KIND_WORD, type PurchaseKind } from './PurchaseDocs'
import { Loading } from '../ui/Loading'
import { readDitFiles } from './DitFiles'

/**
 * Approving a proforma (Siddharth, 23 Dec, SQL 2860): when the maker uploaded a purchase invoice with it, the approver sees that PDF too, to
 * compare. It opens one at a time, the sales invoice first; a laptop can put the two side by side. The tabs sit in the document's own bar
 * (Siddharth, 23 Dec: "this is too messy"), so there is one line above the page, not three. With none uploaded there are no tabs.
 */
interface Doc { id: string; file_name: string; path: string; vendor: string | null; vendor_invoice_no: string | null; by: string; kind?: PurchaseKind | 'dit' }
const WORD: Record<PurchaseKind | 'dit', string> = { ...KIND_WORD, dit: 'DIT certificate' }

type Sales = (lead?: ReactNode) => ReactNode
export function PurchaseCompare({ invoiceId, sales, phone, word = 'Sales invoice', onSide }: { invoiceId: string; /** told when the two stand side by side, so the page can make room */ onSide?: (on: boolean) => void; /** draws the invoice, with these tabs in its bar */ sales: Sales; phone: boolean; word?: string }) {
  const [bought, setDocs] = useState<Doc[]>([])
  const [dits, setDits] = useState<Doc[]>([])
  const docs = [...bought, ...dits]
  const [failed, setFailed] = useState(false)
  const [at, setAt] = useState('sales')
  const [both, setBoth] = useState(false)
  useEffect(() => {
    let live = true
    setDocs([]); setDits([]); setAt('sales'); setFailed(false)
    void Promise.resolve(supabase.rpc('purchase_docs_for_invoice', { p_invoice: invoiceId })).then(({ data, error }) => { if (live) { if (error) setFailed(true); else setDocs((data as Doc[]) ?? []) } }, () => { if (live) setFailed(true) })
    void readDitFiles(invoiceId).then((r) => { if (!live) return; if (r.failed) setFailed(true); else setDits(r.files.map((f) => ({ id: f.id, file_name: f.file_name, path: f.path, vendor: null, vendor_invoice_no: null, by: f.uploaded_by_name ?? 'Staff', kind: 'dit' }))) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [invoiceId])
  const side = both && !phone && docs.length > 0
  const doc = docs.find((d) => d.id === at) ?? (side ? docs[0] : undefined)
  const tab = (key: string, label: string, on: boolean, title?: string) => (
    <button key={key} type="button" aria-pressed={on} title={title} onClick={() => setAt(key)} className={`min-h-9 max-w-[60vw] shrink-0 truncate rounded-btn px-3 text-fs-table font-semibold lg:max-w-[260px] ${on ? 'bg-accent-tint text-accent' : 'text-text-muted hover:text-text'}`}>{label}</button>
  )
  const nameOf = (d: Doc, i: number) => `${WORD[d.kind ?? 'other']}${docs.filter((x) => (x.kind ?? 'other') === (d.kind ?? 'other')).length > 1 ? ` ${docs.slice(0, i + 1).filter((x) => (x.kind ?? 'other') === (d.kind ?? 'other')).length}` : ''}${d.vendor && !phone && !side ? ` · ${d.vendor}` : ''}`
  const whoOf = (d: Doc) => [d.vendor, d.file_name, d.vendor_invoice_no && `no. ${d.vendor_invoice_no}`, `uploaded by ${d.by}`].filter(Boolean).join(' · ')
  const bar = (inside: ReactNode, end?: ReactNode) => <div className="flex min-w-0 flex-1 items-center gap-1"><div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">{inside}</div>{end}</div>
  const purchases = docs.map((d, i) => tab(d.id, nameOf(d, i), doc?.id === d.id, whoOf(d)))
  const flip = !phone && docs.length > 0 && <button type="button" className="min-h-9 shrink-0 px-2 text-fs-table font-semibold text-accent hover:underline" onClick={() => { setBoth(!both); setAt('sales'); onSide?.(!both) }}>{side ? 'One at a time' : 'Side by side'}</button>
  const one = docs.length ? bar(<>{tab('sales', word, !doc)}{purchases}</>, flip) : undefined
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="purchase-compare">
      {failed && <p role="alert" className="border-b border-border px-4 py-2 text-fs-table text-danger">Could not check for a purchase invoice or DIT certificate. Open this again before you approve.</p>}
      <div className="flex min-h-0 flex-1">
        {/* the sales invoice stays loaded while the other one is looked at */}
        <div className={`min-h-0 min-w-0 flex-1 flex-col ${doc && !side ? 'hidden' : 'flex'}`}>{sales(side ? bar(<span className="px-2 text-fs-table font-semibold text-text">{word}</span>) : one)}</div>
        {doc && <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${side ? 'border-l border-border' : ''}`}><PurchaseFile key={doc.id} d={doc} lead={side ? bar(purchases, flip) : one} /></div>}
      </div>
    </div>
  )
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
