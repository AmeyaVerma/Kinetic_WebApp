import { useCallback, useEffect, useState } from 'react'
import { useCompanyKind } from '../../lib/company'
import { AlertTriangle, Landmark } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { CUSTOMER_TYPES, TDS_SECTIONS, gstTreatmentLabel, gstTreatmentOf, gstTreatmentProblem, suggestGstTreatment } from '../../lib/gstTreatment'
import { gstStateCodeFromName, gstStateName } from '../../lib/invoiceCalc'
import { drCr } from '../../lib/partyLedger'
import { fmtDate } from '../../lib/dates'
import { toast } from '../ui/Toast'
import { Button } from '../ui/Button'
import { FieldPill } from '../ui/Field'
import { GstTreatmentPicker } from './GstTreatmentPicker'

interface Row {
  customer_type: string | null; gst_treatment: string | null; tds_section: string | null; opening_balance: number | null; opening_balance_date: string | null
  gstin: string | null; state: string | null; country: string | null; roles: string[] | null
  gst_none_confirmed_at: string | null; gst_none_confirmed_by: string | null
}

const COLS = 'customer_type, gst_treatment, tds_section, opening_balance, opening_balance_date, gstin, state, country, roles, gst_none_confirmed_at, gst_none_confirmed_by'

/**
 * 17 Dec (Siddharth): the finance side of a party, for customers and vendors. Customer type (Business or Individual) and GST treatment
 * (Zoho's list) are set by whoever may edit the party; the opening balance only by an Admin or the Customer statement tick (the
 * database refuses anyone else, SQL 1268). Place of supply is shown, worked out from the GSTIN or the state, as invoices already do.
 */
export function PartyFinanceCard({ partyId, canEdit, canMoney, zohoTreatment }: { partyId: string; canEdit: boolean; canMoney: boolean; zohoTreatment?: string | null }) {
  const [row, setRow] = useState<Row | null | undefined>(undefined)
  const [missing, setMissing] = useState(false)
  const [ob, setOb] = useState('')
  const [obSide, setObSide] = useState<'Dr' | 'Cr'>('Dr')
  const [obDate, setObDate] = useState('')
  const [zohoRead, setZohoRead] = useState<string | null>(null)

  const rksCo = useCompanyKind() === 'rks'
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('parties').select(COLS).eq('id', partyId).maybeSingle()
    if (error) { setMissing(/column|does not exist/i.test(error.message)); setRow(null); return }
    const r = data as Row | null
    setRow(r)
    const n = Number(r?.opening_balance ?? 0)
    setOb(n ? String(Math.abs(n)) : ''); setObSide(n < 0 ? 'Cr' : 'Dr'); setObDate(r?.opening_balance_date ?? '')
    // Zoho's own GST treatment for the linked contact (from the last Reload in Settings > Zoho), when this person may read it
    // card review (Ameya 20 Dec): no Zoho data outside Finance at RKS, so Zoho's GST treatment is not read there
    if (rksCo) { setZohoRead(null); return }
    const { data: link } = await supabase.from('party_zoho_links').select('zoho_contact_id').eq('party_id', partyId).maybeSingle()
    const cid = (link?.zoho_contact_id as string | undefined) ?? null
    if (cid) {
      const { data: zc } = await supabase.from('zoho_contacts').select('gst_treatment').eq('zoho_contact_id', cid).maybeSingle()
      setZohoRead((zc?.gst_treatment as string | undefined) ?? null)
    } else setZohoRead(null)
  }, [partyId, rksCo])
  useEffect(() => { void load() }, [load])

  const save = async (patch: Partial<Row>, done = 'Saved') => {
    const { data, error } = await supabase.from('parties').update(patch).eq('id', partyId).select(COLS)
    if (error || !data?.length) { toast(error ? error.message : 'Not saved: you do not have access to change this party.'); await load(); return }
    const r = data[0] as Row
    setRow(r)
    // keep the Parties master list in step
    useDataStore.setState((s) => ({
      customers: s.customers.map((c) => (c.id === partyId ? { ...c, customerType: r.customer_type, gstTreatment: r.gst_treatment, gstNoneConfirmedAt: r.gst_none_confirmed_at } : c)),
      parties: s.parties.map((p) => (p.id === partyId ? { ...p, customerType: r.customer_type as 'Business' | 'Individual' | null, gstTreatment: r.gst_treatment, tdsSection: r.tds_section, openingBalance: r.opening_balance == null ? null : Number(r.opening_balance), openingBalanceDate: r.opening_balance_date } : p)) }))
    toast(done)
  }

  if (row === undefined) return null
  if (row === null) {
    return missing ? (
      <section className="rounded-card border border-line bg-surface p-5 text-xs text-muted shadow-card" data-testid="party-finance">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold text-heading"><Landmark size={16} /> Finance and GST</h3>
        <p className="mt-1">Customer type, GST treatment and opening balance appear once SQL 1268 is run.</p>
      </section>
    ) : null
  }

  const treat = row.gst_treatment
  const suggested = suggestGstTreatment({ country: row.country, gstin: row.gstin, customerType: row.customer_type })
  const problem = gstTreatmentProblem(treat, row.gstin, row.country)
  const isVendor = (row.roles ?? []).some((r) => /vendor|agent|line|transport|cha|cfs/i.test(r))
  const isCustomer = (row.roles ?? []).length === 0 || (row.roles ?? []).some((r) => /customer|shipper|consignee|notify|import|export|local/i.test(r))
  const posCode = (row.gstin ?? '').trim().slice(0, 2).match(/^\d{2}$/) ? (row.gstin ?? '').trim().slice(0, 2) : gstStateCodeFromName(row.state)
  const overseas = treat === 'overseas'
  const placeOfSupply = overseas ? 'Outside India' : posCode ? `${gstStateName(posCode) ?? row.state ?? ''} (${posCode})` : 'Add a GSTIN or a state'
  const zohoT = rksCo ? null : zohoTreatment ?? zohoRead // card review (20 Dec): no Zoho outside Finance at RKS
  const zohoDiffers = !!zohoT && !!treat && zohoT !== treat
  const obSaved = Number(row.opening_balance ?? 0)
  const obTyped = (Number(ob) || 0) * (obSide === 'Cr' ? -1 : 1)
  const obChanged = Math.abs(obTyped - obSaved) > 0.004 || (obDate || null) !== (row.opening_balance_date ?? null)

  const sel = 'w-full rounded-btn border border-line bg-surface px-3 py-2 text-sm text-heading focus:border-primary focus:outline-none disabled:opacity-70'
  return (
    <section className="rounded-card border border-line bg-surface p-5 shadow-card" data-testid="party-finance">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold text-heading"><Landmark size={16} /> Finance and GST</h3>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <p className="mb-1 text-xs font-medium text-body">Customer type</p>
          {canEdit ? (
            <div className="flex gap-1.5">
              {CUSTOMER_TYPES.map((t) => (
                <button key={t} type="button" onClick={() => t !== row.customer_type && void save({ customer_type: t })}
                  className={`flex-1 rounded-btn border px-3 py-2 text-sm ${row.customer_type === t ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-line text-heading hover:bg-surface-2'}`}>{t}</button>
              ))}
            </div>
          ) : <FieldPill label="Customer type" value={row.customer_type ?? 'Business'} />}
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-body">GST treatment</p>
          {canEdit ? <GstTreatmentPicker value={treat} onChange={(v) => void save({ gst_treatment: v })} /> : <FieldPill label="GST treatment" value={gstTreatmentLabel(treat)} />}
          {treat && <p className="mt-1 text-[11px] text-muted">{gstTreatmentOf(treat)?.desc}</p>}
          {canEdit && !treat && <Button size="sm" variant="ghost" className="mt-1" onClick={() => void save({ gst_treatment: suggested })}>Use {gstTreatmentLabel(suggested)}</Button>}
          {/* 17 Dec (SQL 1275): an Indian party with no GSTIN cannot be invoiced until someone confirms it is not registered */}
          {!overseas && !(row.gstin ?? '').trim() && (treat === 'business_none' || treat === 'consumer') && (row.gst_none_confirmed_at
            ? <p className="mt-1 text-[11px] text-primary">✓ Confirmed not registered for GST{row.gst_none_confirmed_by ? ` by ${row.gst_none_confirmed_by}` : ''} on {fmtDate(row.gst_none_confirmed_at)}. Invoices go without a GSTIN.</p>
            : canEdit
              ? <div className="mt-1.5 rounded-btn border border-accent-coral/40 bg-accent-coral/10 p-2 text-[11px] text-accent-coral">
                  No GSTIN, so no invoice can be made yet. Add the GSTIN under General, or if the party really is not registered, confirm it.
                  <Button size="sm" variant="secondary" className="mt-1.5" onClick={() => void save({ gst_none_confirmed_at: new Date().toISOString() }, 'Confirmed: no GSTIN')}>Confirm no GSTIN</Button>
                </div>
              : <p className="mt-1 text-[11px] text-accent-coral">No GSTIN and not confirmed as unregistered, so no invoice can be made yet.</p>)}
        </div>
        <FieldPill label="Place of supply (from GSTIN or state)" value={placeOfSupply} />
        {/* 1520 (change 2, 19 Dec 2026): the same section is what a customer cuts on our invoices. A receipt short by about that rate on
            the taxable amount (+/- Rs 10) is recorded as TDS deducted, and the booking waits for their TDS letter. Not set = 194C (1% or 2%). */}
        <div>
          <p className="mb-1 text-xs font-medium text-body">{isVendor && !isCustomer ? "TDS on this vendor's bills" : isVendor ? 'TDS section (their bills, and what they cut on our invoices)' : 'TDS this customer cuts on our invoices'}</p>
          <select className={sel} disabled={!canEdit} value={row.tds_section ?? ''} onChange={(e) => void save({ tds_section: e.target.value || null })} data-testid="party-tds-section">
            <option value="">Not set{isVendor && !isCustomer ? '' : ' (taken as 194C, 1% or 2%)'}</option>
            {TDS_SECTIONS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          {!(isVendor && !isCustomer) && <p className="mt-1 text-[11px] text-muted">A payment short by about this rate on the taxable amount is recorded as TDS deducted, and the booking waits for their TDS letter before the Tax Invoice.</p>}
        </div>
        {canMoney && (
          <div className="sm:col-span-2">
            <p className="mb-1 text-xs font-medium text-body">Opening balance (INR) {obSaved !== 0 && <span className="font-normal text-muted">· saved {drCr(obSaved)}{row.opening_balance_date ? ` as on ${fmtDate(row.opening_balance_date)}` : ''}</span>}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input type="number" min="0" step="any" value={ob} onChange={(e) => setOb(e.target.value)} placeholder="0.00" className={`${sel} w-36 font-mono`} />
              <select className={`${sel} w-auto`} value={obSide} onChange={(e) => setObSide(e.target.value as 'Dr' | 'Cr')}>
                <option value="Dr">Dr · they owe us</option>
                <option value="Cr">Cr · we owe them</option>
              </select>
              <label className="flex items-center gap-1.5 text-xs text-muted">as on <input type="date" value={obDate} onChange={(e) => setObDate(e.target.value)} className={`${sel} w-auto`} /></label>
              <Button size="sm" disabled={!obChanged || (obTyped !== 0 && !obDate)} className="disabled:opacity-50" onClick={() => void save({ opening_balance: obTyped, opening_balance_date: obDate || null }, 'Opening balance saved')}>Save</Button>
            </div>
            <p className="mt-1 text-[11px] text-muted">The balance carried over from the old books. Documents dated on or before this date are treated as already inside it.</p>
          </div>
        )}
      </div>
      {problem && <p className="mt-3 flex items-center gap-1.5 text-xs text-accent-orange"><AlertTriangle size={12} /> {problem}</p>}
      {zohoDiffers && <p className="mt-2 flex items-center gap-1.5 text-xs text-accent-orange"><AlertTriangle size={12} /> Zoho has this contact as {gstTreatmentLabel(zohoT)}. Change one of them so both match.</p>}
    </section>
  )
}
