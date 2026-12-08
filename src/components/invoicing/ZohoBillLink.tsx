import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'

interface ZB { zoho_bill_number: string | null; zoho_status: string | null; attachment_note: string | null }
interface Pick { contact_id: string; contact_name: string; gst_no: string | null }

/**
 * Z3: "Link to Zoho" on an approved purchase bill. Saves a DRAFT BILL in Zoho with the booking number as its reference, only on this click.
 * The Zoho vendor contact is chosen once from a search (never guessed from the name) and remembered for that vendor.
 * Nothing is issued, approved or paid in Zoho from here. Edge function: untested against a live Zoho.
 */
export function ZohoBillLink({ billId, vendorName, status }: { billId: string; vendorName: string | null; status: string }) {
  const access = useAccess()
  const rks = useCompanyKind() === 'rks'
  const [row, setRow] = useState<ZB | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [search, setSearch] = useState<string | null>(null)
  const [found, setFound] = useState<Pick[]>([])

  const load = useCallback(async () => {
    const { data } = await supabase.from('zoho_bills').select('zoho_bill_number, zoho_status, attachment_note').eq('bill_id', billId).maybeSingle()
    setRow((data as ZB | null) ?? null)
  }, [billId])
  useEffect(() => { if (rks) void load() }, [rks, load])

  const call = async (body: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body })
    if (error) {
      let text = error.message
      try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
      return { error: /not found|failed to send|404/i.test(text) ? 'Zoho is not connected yet. Nothing was sent.' : text }
    }
    return { data: data as Record<string, unknown> }
  }
  const send = async (contactId?: string) => {
    setBusy(true); setMsg('')
    const r = await call({ action: 'bill', bill_id: billId, contact_id: contactId })
    setBusy(false)
    if (r.error) {
      if (/Zoho contact/i.test(r.error)) { setSearch(vendorName ?? ''); setMsg('Choose this vendor\'s contact in Zoho (asked once).') } else setMsg(r.error)
      return
    }
    setSearch(null); setMsg(String(r.data?.message ?? '')); await load()
  }
  const doSearch = async () => {
    setBusy(true)
    const r = await call({ action: 'contacts', name: search ?? '' })
    setBusy(false)
    if (r.error) { setMsg(r.error); return }
    setFound(((r.data?.contacts as Pick[]) ?? []))
    if (!((r.data?.contacts as Pick[]) ?? []).length) setMsg('No contact with that name in Zoho.')
  }

  if (!rks || !access.can('acc.zoho.use') || row === undefined) return null
  if (['Waiting', 'Rejected', 'Variance'].includes(status)) return null
  if (row?.zoho_bill_number) {
    return <p className="text-xs"><span className="font-semibold text-heading">Zoho bill {row.zoho_bill_number}</span> <span className="text-muted">· {row.zoho_status ?? 'Draft'}{row.attachment_note ? ` · ${row.attachment_note}` : ''}</span></p>
  }
  return (
    <div className="space-y-1">
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void send()}>{busy ? 'Linking…' : 'Link to Zoho'}</Button>
      {search !== null && (
        <div className="flex flex-wrap items-center gap-1">
          <input value={search} onChange={(e) => setSearch(e.target.value)} className="w-56 rounded-input border border-line bg-surface px-2 py-1 text-[11px]" placeholder="Vendor name in Zoho" />
          <Button size="sm" variant="ghost" disabled={busy || !search.trim()} onClick={() => void doSearch()}>Search Zoho</Button>
          {found.map((f) => <Button key={f.contact_id} size="sm" variant="secondary" onClick={() => void send(f.contact_id)}>{f.contact_name}{f.gst_no ? ` · ${f.gst_no}` : ''}</Button>)}
        </div>
      )}
      {msg && <p className="text-[11px] text-muted">{msg}</p>}
    </div>
  )
}
