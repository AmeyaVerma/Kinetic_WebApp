import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore } from '../../store/useAuthStore'
import { INCOTERMS } from '../../lib/ff'
import { fmtDate } from '../../lib/dates'
import { daysFromTermText } from '../../lib/creditDays'
import { useIsAdmin } from '../finance/shared'
import { useAccess } from '../../lib/access'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { DateBox } from '../ui/DateInput'
import { PortSearchField } from '../nvocc/PortSearchField'
import type { CustomerRecord } from '../../lib/types'
import { DeleteButton } from '../ui/DeleteButton'
import { removeRow } from '../../lib/removeRow'

interface Term { name: string; days: number }
interface Lane { id: string; origin: string; destination: string; container_type: string; line_name: string | null; currency: string; rate: number; valid_until: string | null }

/** #131: payment terms come from the Payment terms master, shortest credit first. Falls back to the common terms if the master is empty. */
export function usePaymentTerms(): Term[] {
  const [terms, setTerms] = useState<Term[]>([])
  useEffect(() => {
    let live = true
    void supabase.from('master_payment_terms').select('name, days').eq('active', true).order('days').order('name').then(({ data, error }) => {
      if (!live) return
      const rows = error ? [] : ((data as Term[]) ?? [])
      setTerms(rows.length ? rows : [{ name: 'Cash in advance', days: 0 }, { name: 'Net 15', days: 15 }, { name: 'Net 30', days: 30 }, { name: 'Net 45', days: 45 }, { name: 'Net 60', days: 60 }])
    })
    return () => { live = false }
  }, [])
  return terms
}

/**
 * #124 (RKS): commercial terms with one Save. The payment term comes from the master (#131), and saving it also sets the
 * customer's credit days, which set the due date on every new invoice (#107). Lane rates are kept in the database with
 * ports, container size and line (SQL 0894). Payment terms, credit days and lane rates are money: Admin only.
 */
export function RksCommercialTab({ c }: { c: CustomerRecord }) {
  const admin = useIsAdmin()
  const access = useAccess()
  const canEdit = admin || access.can('cust.profile.use')
  const terms = usePaymentTerms()
  const [incoterm, setIncoterm] = useState(c.defaultIncoterm || '')
  const [term, setTerm] = useState(c.paymentTerms || '')
  const [hold, setHold] = useState(c.creditHoldPolicy)
  const [days, setDays] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!admin) return
    void supabase.from('parties').select('credit_limit_days').eq('id', c.id).maybeSingle().then(({ data }) => setDays((data as { credit_limit_days: number | null } | null)?.credit_limit_days ?? null))
  }, [admin, c.id])

  const termDays = terms.find((t) => t.name === term)?.days ?? daysFromTermText(term)
  const dirty = incoterm !== (c.defaultIncoterm || '') || (admin && (term !== (c.paymentTerms || '') || hold !== c.creditHoldPolicy || (termDays != null && termDays !== days)))

  const save = async () => {
    setBusy(true); setMsg(null)
    const cols: Record<string, unknown> = { party_id: c.id, default_incoterm: incoterm || null }
    if (admin) { cols.payment_terms = term || null; cols.credit_hold_policy = hold }
    const { error } = await supabase.from('customer_accounts').upsert(cols, { onConflict: 'tenant_id,party_id' })
    let err = error?.message ?? ''
    if (!error && admin && termDays != null && termDays !== days) {
      const r = await supabase.from('parties').update({ credit_limit_days: termDays }).eq('id', c.id)
      if (r.error) err = r.error.message; else setDays(termDays)
    }
    setBusy(false)
    if (err) { setMsg({ ok: false, text: `Not saved: ${err}` }); return }
    useDataStore.setState((s) => ({ customers: s.customers.map((x) => (x.id === c.id ? { ...x, defaultIncoterm: incoterm, ...(admin ? { paymentTerms: term, creditHoldPolicy: hold } : {}) } : x)) }))
    setMsg({ ok: true, text: 'Commercial terms saved.' })
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Default Incoterm (pre-fills bookings)">
          <Select value={incoterm} disabled={!canEdit} onChange={(e) => setIncoterm(e.target.value)}>
            <option value="">Not set</option>
            {INCOTERMS.map((i) => <option key={i}>{i}</option>)}
          </Select>
        </Field>
        {admin && (
          <Field label="Payment terms">
            <Select value={term} onChange={(e) => setTerm(e.target.value)}>
              <option value="">Not set</option>
              {term && !terms.some((t) => t.name === term) && <option value={term}>{term} (not in the master)</option>}
              {terms.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.days} days)</option>)}
            </Select>
          </Field>
        )}
        {admin && (
          <Field label="Credit hold policy">
            <Select value={hold} onChange={(e) => setHold(e.target.value as CustomerRecord['creditHoldPolicy'])}>
              <option value="Hard-block">Block new bookings when over the limit</option>
              <option value="Soft-warn">Warn only</option>
            </Select>
          </Field>
        )}
      </div>
      {admin && (
        <p className="text-xs text-text-muted">
          Credit days used on invoices: <span className="font-semibold text-text">{days ?? '—'}</span>
          {termDays != null && termDays !== days && <> · saving sets them to <span className="font-semibold text-text">{termDays}</span> from the payment term</>}.
          {' '}A new invoice is due this many days after its date.
        </p>
      )}
      {canEdit && (
        <div className="flex items-center gap-3">
          <Button size="sm" disabled={!dirty || busy} className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving…' : 'Save terms'}</Button>
          {msg && <span className={`text-xs ${msg.ok ? 'text-success' : 'text-danger'}`}>{msg.text}</span>}
          {dirty && !msg && <span className="text-xs text-text-muted">You have unsaved changes.</span>}
        </div>
      )}
      {admin ? <LaneRates partyId={c.id} /> : <p className="text-xs text-text-muted">Payment terms, credit days and contracted rates are shown to Admin only.</p>}
    </div>
  )
}

function LaneRates({ partyId }: { partyId: string }) {
  const [rows, setRows] = useState<Lane[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [types, setTypes] = useState<string[]>([])
  const [lines, setLines] = useState<string[]>([])
  const [f, setF] = useState({ origin: '', destination: '', container_type: '', line_name: '', currency: 'USD', rate: '', valid_until: '' })
  const [err, setErr] = useState('')

  const load = async () => {
    const { data, error } = await supabase.from('customer_lane_rates').select('id, origin, destination, container_type, line_name, currency, rate, valid_until').eq('party_id', partyId).order('origin').order('destination')
    if (error) { setMissing(true); setRows([]); return }
    setRows((data as Lane[]) ?? [])
  }
  useEffect(() => {
    void load()
    // this company's own container types only (every member can read every company's list; 17 Dec)
    const tenant = useAuthStore.getState().activeCompanyId
    let typesReq = supabase.from('container_types').select('name').eq('active', true)
    if (tenant) typesReq = typesReq.eq('tenant_id', tenant)
    void typesReq.order('size_ft').order('name').then(({ data }) => setTypes(((data as { name: string }[]) ?? []).map((x) => x.name)))
    void supabase.from('lines').select('name').eq('active', true).order('name').limit(1000).then(({ data }) => setLines(((data as { name: string }[]) ?? []).map((x) => x.name)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId])

  const add = async () => {
    setErr('')
    const { error } = await supabase.from('customer_lane_rates').insert({ party_id: partyId, origin: f.origin, destination: f.destination, container_type: f.container_type, line_name: f.line_name || null, currency: f.currency, rate: Number(f.rate), valid_until: f.valid_until || null })
    if (error) { setErr(error.message); return }
    setF((x) => ({ ...x, origin: '', destination: '', rate: '', valid_until: '' }))
    void load()
  }
  const remove = async (id: string) => { const bad = await removeRow('customer_lane_rates', id); if (!bad) void load(); return bad }
  const ready = f.origin && f.destination && f.container_type && Number(f.rate) > 0

  return (
    <section>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Contracted lane rates <span className="font-normal normal-case">(Admin only)</span></p>
      {missing && <p className="mb-2 rounded-btn border border-border bg-chip-customs-bg px-3 py-2 text-xs text-warning">Lane rates will save once the database update (SQL 0894) is applied. Until then nothing typed here is kept.</p>}
      {rows === null ? <p className="text-xs text-text-muted">Loading…</p> : rows.length === 0 ? <p className="text-xs text-text-muted">None yet. The standard tariff applies.</p> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs">
          <thead><tr className="border-b border-border text-[10px] uppercase text-text-muted"><th className="py-1.5">Lane</th><th>Size</th><th>Line</th><th className="text-right">Rate</th><th>Valid until</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="border-b border-border last:border-0">
              <td className="py-1.5 text-text">{r.origin} → {r.destination}</td><td>{r.container_type}</td><td>{r.line_name ?? 'Any line'}</td>
              <td className="text-right font-mono">{r.currency} {Number(r.rate).toLocaleString('en-IN')}</td><td>{r.valid_until ? fmtDate(r.valid_until) : '—'}</td>
              <td className="text-right"><DeleteButton verb="Remove" what={`the rate ${r.origin} to ${r.destination}`} onConfirm={() => remove(r.id)} /></td>
            </tr>))}</tbody></table></div>
      )}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        <div className="sm:col-span-2 lg:col-span-1"><p className="mb-1 text-[11px] text-text-2">Origin port</p><PortSearchField value={f.origin} placeholder="Search port" disabled={missing} onSelect={(n) => setF((x) => ({ ...x, origin: n }))} /></div>
        <div className="sm:col-span-2 lg:col-span-1"><p className="mb-1 text-[11px] text-text-2">Destination port</p><PortSearchField value={f.destination} placeholder="Search port" disabled={missing} onSelect={(n) => setF((x) => ({ ...x, destination: n }))} /></div>
        <div><p className="mb-1 text-[11px] text-text-2">Container size</p><Select value={f.container_type} disabled={missing} onChange={(e) => setF((x) => ({ ...x, container_type: e.target.value }))}><option value="">Pick</option>{types.map((t) => <option key={t}>{t}</option>)}</Select></div>
        <div><p className="mb-1 text-[11px] text-text-2">Line</p><Select value={f.line_name} disabled={missing} onChange={(e) => setF((x) => ({ ...x, line_name: e.target.value }))}><option value="">Any line</option>{lines.map((t) => <option key={t}>{t}</option>)}</Select></div>
        <div className="flex gap-1"><div className="w-20"><p className="mb-1 text-[11px] text-text-2">Currency</p><Select value={f.currency} disabled={missing} onChange={(e) => setF((x) => ({ ...x, currency: e.target.value }))}><option>USD</option><option>INR</option></Select></div>
          <div className="flex-1"><p className="mb-1 text-[11px] text-text-2">Rate</p><TextInput type="number" min={0} value={f.rate} disabled={missing} onChange={(e) => setF((x) => ({ ...x, rate: e.target.value }))} /></div></div>
        <div><p className="mb-1 text-[11px] text-text-2">Valid until</p><DateBox value={f.valid_until} disabled={missing} onChange={(e) => setF((x) => ({ ...x, valid_until: e.target.value }))} className="w-full rounded-input border border-border bg-surface px-2 py-1.5 text-sm" /></div>
        <div className="flex items-end"><Button size="sm" variant="secondary" disabled={!ready || missing} className="disabled:opacity-50" onClick={() => void add()}><Plus size={13} /> Add lane rate</Button></div>
      </div>
      {err && <p className="mt-2 text-xs text-danger">{err}</p>}
    </section>
  )
}
