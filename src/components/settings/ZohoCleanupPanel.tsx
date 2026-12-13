import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'
import { isMissingInDb } from '../../lib/zohoErrors'

interface Suggestion { id: string; party_name: string; party_gstin: string | null; zoho_name: string | null; gstin: string | null; branch: boolean; reason: string }
interface Cleanup { kind: string; party_id: string | null; zoho_contact_id: string | null; name: string; detail: string }
interface ItemRow { kind: string; zoho_item_id: string; name: string; detail: string }
interface GstChange { id: string; old_value: string | null; new_value: string | null; changed_at: string; party_id: string }

/**
 * Z2: what Zoho and the ERP disagree about, for an Admin. Everything here is read from the copy of Zoho the last Reload made; approving a link
 * or a cost account only changes the ERP. Nothing on this page writes to Zoho.
 */
export function ZohoCleanupPanel() {
  const [sug, setSug] = useState<Suggestion[] | null>(null)
  const [clean, setClean] = useState<Cleanup[]>([])
  const [items, setItems] = useState<ItemRow[]>([])
  const [gst, setGst] = useState<GstChange[]>([])
  const [err, setErr] = useState('')
  const [denied, setDenied] = useState(false)
  const [missing, setMissing] = useState(false)
  const [cf, setCf] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    const [a, b, c, d] = await Promise.all([
      Promise.resolve(supabase.rpc('zoho_suggested_links')), Promise.resolve(supabase.rpc('zoho_needs_cleanup')),
      Promise.resolve(supabase.rpc('zoho_items_review')),
      Promise.resolve(supabase.from('zoho_gst_changes').select('id, old_value, new_value, changed_at, party_id').order('changed_at', { ascending: false }).limit(20)),
    ])
    // Zoho data: a missing database part (SQL 0293 not applied) is named; only a refusal hides the panel
    if (a.error) { if (isMissingInDb(a.error)) setMissing(true); else setDenied(true); return }
    const m = await Promise.resolve(supabase.from('zoho_mappings').select('key, zoho_id').eq('kind', 'custom_field'))
    setCf(Object.fromEntries(((m.data as { key: string; zoho_id: string }[]) ?? []).map((x) => [x.key, x.zoho_id])))
    setSug((a.data as Suggestion[]) ?? []); setClean((b.data as Cleanup[]) ?? []); setItems((c.data as ItemRow[]) ?? []); setGst((d.data as GstChange[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  const decideLink = async (id: string, approve: boolean) => {
    const { error } = await supabase.rpc('decide_zoho_link', { p_suggestion: id, p_approve: approve })
    setErr(error?.message ?? ''); void load()
  }
  const decideCost = async (item: string, approve: boolean) => {
    const { error } = await supabase.rpc('decide_zoho_cost_account', { p_item: item, p_approve: approve })
    setErr(error?.message ?? ''); void load()
  }
  const saveCf = async (key: string, value: string) => {
    const { error } = await supabase.rpc('zoho_set_custom_field', { p_key: key, p_api_name: value })
    setErr(error?.message ?? ''); void load()
  }
  if (missing) return (
    <Card>
      <CardHeader title="Zoho: matching and clean-up" />
      <p className="p-4 text-xs text-muted">Contacts and items read from Zoho cannot be kept or shown yet: this part is not set up in the database. It needs SQL 0293 applied, then press Reload from Zoho.</p>
    </Card>
  )
  if (denied || sug === null) return null
  const empty = !sug.length && !clean.length && !items.length && !gst.length
  return (
    <Card>
      <CardHeader title="Zoho: matching and clean-up" />
      <div className="space-y-4 p-4 text-xs">
        <p className="text-muted">Based on the last reload from Zoho. Approving here changes only ShippingDesk; nothing is written to Zoho.</p>
        {err && <p className="rounded-btn bg-red-50 px-3 py-2 text-red-700">{err}</p>}
        <section>
          <h4 className="mb-1 font-semibold text-heading">Extra details on draft invoices in Zoho</h4>
          <p className="mb-2 text-muted">For each detail you want on the Zoho draft, paste the ID of its custom field from Zoho. A box left empty is not sent. Payment terms are never sent.</p>
          <div className="grid gap-2 sm:grid-cols-5">
            {[['booking_number', 'Booking number'], ['direction', 'Direction'], ['containers', 'Containers'], ['pol', 'POL'], ['pod', 'POD']].map(([k, label]) => (
              <label key={k} className="block text-muted">{label}<input defaultValue={cf[k] ?? ''} placeholder="Custom field ID" onBlur={(e) => { if (e.target.value.trim() !== (cf[k] ?? '')) void saveCf(k, e.target.value) }} className="mt-0.5 block w-full rounded-input border border-line bg-surface px-2 py-1.5 text-heading" /></label>
            ))}
          </div>
        </section>
        {empty && <p className="text-muted">Nothing to check. Press Reload from Zoho on the card above to read contacts and items.</p>}
        {sug.length > 0 && (
          <section>
            <h4 className="mb-1 font-semibold text-heading">Suggested links ({sug.length})</h4>
            <p className="mb-2 text-muted">Matched by GSTIN, never by name. Check the two names are the same company, then approve.</p>
            <ul className="divide-y divide-line rounded-btn border border-line">
              {sug.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-[min(16rem,100%)] flex-1"><b>{s.party_name}</b> ↔ {s.zoho_name ?? '(contact)'} <span className="text-muted">· {s.gstin} · {s.reason}</span></span>
                  <Button size="sm" onClick={() => void decideLink(s.id, true)}>Approve link</Button>
                  <Button size="sm" variant="ghost" onClick={() => void decideLink(s.id, false)}>Not the same</Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {clean.length > 0 && (
          <section>
            <h4 className="mb-1 font-semibold text-heading">Needs clean-up ({clean.length})</h4>
            <ul className="divide-y divide-line rounded-btn border border-line">
              {clean.map((c, i) => <li key={i} className="px-3 py-2"><b>{c.name}</b> <span className="text-muted">· {c.kind} · {c.detail}</span></li>)}
            </ul>
          </section>
        )}
        {items.length > 0 && (
          <section>
            <h4 className="mb-1 font-semibold text-heading">Items to check ({items.length})</h4>
            <ul className="divide-y divide-line rounded-btn border border-line">
              {items.map((it, i) => (
                <li key={i} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-[min(14rem,100%)] flex-1"><b>{it.name}</b> <span className="text-muted">· {it.kind} · {it.detail}</span></span>
                  {it.kind === 'Cost account to approve' && <>
                    <Button size="sm" onClick={() => void decideCost(it.zoho_item_id, true)}>Approve cost account</Button>
                    <Button size="sm" variant="ghost" onClick={() => void decideCost(it.zoho_item_id, false)}>Reject</Button>
                  </>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {gst.length > 0 && (
          <section>
            <h4 className="mb-1 font-semibold text-heading">GSTINs changed from Zoho</h4>
            <ul className="divide-y divide-line rounded-btn border border-line">
              {gst.map((g) => <li key={g.id} className="px-3 py-2">{g.old_value || '(none)'} → {g.new_value} <span className="text-muted">· {fmtDateTime(g.changed_at)}</span></li>)}
            </ul>
          </section>
        )}
      </div>
    </Card>
  )
}
