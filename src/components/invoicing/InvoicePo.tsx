import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useAuthStore } from '../../store/useAuthStore'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'

const OK = ['application/pdf', 'image/jpeg', 'image/png']

/**
 * A27 (10 Dec spec): the customer's PO number and PO document, kept on the INVOICE (nothing on the booking changes). The number prints in the footer of
 * our own invoice PDF so Finance can match the customer's payment; it is not sent to Zoho. Needs the tick "Customer PO on an invoice".
 */
export function InvoicePo({ invoiceId, number, docPath, docName, onSaved }: { invoiceId: string; number: string | null; docPath: string | null; docName: string | null; onSaved: () => void }) {
  const can = useAccess().can('acc.invoice.po.use')
  const [po, setPo] = useState(number ?? '')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (path?: string, name?: string, clear = false) => {
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('rks_set_invoice_po', { p_invoice: invoiceId, p_po_number: po, p_path: path ?? null, p_name: name ?? null, p_clear_doc: clear })
    setBusy(false)
    setMsg(error ? error.message : 'Saved.')
    if (!error) onSaved()
  }
  const upload = async (f: File | undefined) => {
    if (!f) return
    if (!OK.includes(f.type)) return setMsg('Only PDF, JPG or PNG.')
    if (f.size > 15 * 1024 * 1024) return setMsg('At most 15 MB.')
    const path = `${useAuthStore.getState().activeCompanyId}/po/${invoiceId}/${Date.now()}-${f.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)}`
    setBusy(true)
    const up = await supabase.storage.from('ff-doc-files').upload(path, f, { contentType: f.type })
    setBusy(false)
    if (up.error) return setMsg(up.error.message)
    await save(path, f.name)
  }
  const open = async () => { if (!docPath) return; const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(docPath, 120); if (data?.signedUrl) window.open(data.signedUrl, '_blank') }
  return (
    <div className="rounded-card border border-line p-3" data-testid="invoice-po">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Customer PO</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <TextInput className="max-w-[16rem]" placeholder="Customer PO number" value={po} disabled={!can} onChange={(e) => setPo(e.target.value)} maxLength={60} />
        {can && <Button size="sm" disabled={busy || po.trim() === (number ?? '')} onClick={() => void save()}>Save PO number</Button>}
        {docPath ? <><button className="text-xs text-link hover:underline" onClick={() => void open()}>{docName ?? 'PO document'}</button>{can && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(undefined, undefined, true)}>Remove document</Button>}</>
          : can && <label className="cursor-pointer text-xs text-link hover:underline">Attach PO document<input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => void upload(e.target.files?.[0])} /></label>}
      </div>
      <p className="mt-1 text-[11px] text-muted">The number prints on the invoice footer of our PDF. It is not sent to Zoho.{!can ? ' You need the Customer PO tick to change it.' : ''}</p>
      {msg && <p className="mt-1 text-xs text-body">{msg}</p>}
    </div>
  )
}
