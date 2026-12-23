import { useEffect, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { PdfPages } from '../ui/PdfPages'
import { KIND_WORD, type PurchaseKind } from './PurchaseDocs'
import { Loading } from '../ui/Loading'

/**
 * Approving a proforma (Siddharth, 23 Dec, SQL 2860): when the maker uploaded a purchase invoice with it, the approver sees that PDF too, to
 * compare. It opens one at a time, the sales invoice first; a laptop can put the two side by side. With none uploaded, nothing changes.
 */
interface Doc { id: string; file_name: string; path: string; vendor: string | null; vendor_invoice_no: string | null; by: string; kind?: PurchaseKind }

export function PurchaseCompare({ invoiceId, sales, phone }: { invoiceId: string; sales: ReactNode; phone: boolean }) {
  const [docs, setDocs] = useState<Doc[]>([])
  const [failed, setFailed] = useState(false)
  const [at, setAt] = useState('sales')
  const [both, setBoth] = useState(false)
  useEffect(() => {
    let live = true
    setDocs([]); setAt('sales'); setFailed(false)
    void Promise.resolve(supabase.rpc('purchase_docs_for_invoice', { p_invoice: invoiceId })).then(({ data, error }) => { if (live) { if (error) setFailed(true); else setDocs((data as Doc[]) ?? []) } }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [invoiceId])
  if (failed) return <><p role="alert" className="border-b border-border px-4 py-2 text-fs-table text-danger">Could not check for a purchase invoice. Open this again before you approve.</p>{sales}</>
  if (!docs.length) return <>{sales}</>
  const side = both && !phone
  const doc = docs.find((d) => d.id === at) ?? (side ? docs[0] : undefined)
  const tab = (key: string, label: string, on: boolean) => (
    <button key={key} type="button" aria-pressed={on} onClick={() => setAt(key)} className={`min-h-10 min-w-0 shrink-0 max-w-[60vw] truncate rounded-btn px-3 text-fs-table font-semibold ${on ? 'bg-accent-tint text-accent' : 'text-text-muted hover:text-text'}`}>{label}</button>
  )
  const nameOf = (d: Doc, i: number) => `${KIND_WORD[d.kind ?? 'other']}${docs.filter((x) => (x.kind ?? 'other') === (d.kind ?? 'other')).length > 1 ? ` ${docs.slice(0, i + 1).filter((x) => (x.kind ?? 'other') === (d.kind ?? 'other')).length}` : ''}${d.vendor ? ` · ${d.vendor}` : ''}`
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="purchase-compare">
      <div className="flex items-center gap-1 overflow-x-auto border-b border-border px-2 py-1.5">
        {!side && tab('sales', 'Sales invoice', !doc)}
        {side && docs.length === 1 ? <span className="px-2 text-fs-table font-semibold text-text">Sales invoice and purchase invoice</span> : docs.map((d, i) => tab(d.id, nameOf(d, i), doc?.id === d.id))}
        {!phone && <button type="button" className="ml-auto shrink-0 px-2 text-fs-table font-semibold text-accent hover:underline" onClick={() => { setBoth(!both); setAt('sales') }}>{side ? 'One at a time' : 'Side by side'}</button>}
      </div>
      <div className="flex min-h-0 flex-1">
        {/* the sales invoice stays loaded while the other one is looked at */}
        <div className={`min-h-0 min-w-0 flex-1 flex-col ${doc && !side ? 'hidden' : 'flex'}`}>{sales}</div>
        {doc && <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${side ? 'border-l border-border' : ''}`}><PurchaseFile key={doc.id} d={doc} /></div>}
      </div>
    </div>
  )
}

function PurchaseFile({ d }: { d: Doc }) {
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
  const who = [d.vendor, d.vendor_invoice_no && `no. ${d.vendor_invoice_no}`, `uploaded by ${d.by}`].filter(Boolean).join(' · ')
  return (
    <>
      <p className="truncate border-b border-border px-4 py-1.5 text-fs-caption text-text-muted" title={d.file_name}>{who}</p>
      {bad ? <p role="alert" className="px-6 py-10 text-center text-fs-body text-text">The purchase invoice could not be opened.</p>
        : img ? <div className="min-h-0 flex-1 overflow-auto bg-surface-head p-2"><a href={img} target="_blank" rel="noreferrer" title="Open full size"><img src={img} alt={d.file_name} className="mx-auto max-w-full bg-white shadow-card" /></a></div>
          : blob ? <PdfPages blob={blob} name={d.file_name} className="flex-1" /> : <div className="py-16"><Loading /></div>}
    </>
  )
}
