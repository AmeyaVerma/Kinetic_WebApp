import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { RecordHistory } from '../components/admin/RecordHistory'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import { Field, Select, TextInput } from '../components/ui/Field'
import { PartySearchField } from '../components/nvocc/PartySearchField'
import { supabase } from '../lib/supabaseClient'
import { QUOTATION_TONE as TONE } from '../lib/statusTone'
import { useOptionList } from '../lib/optionLists'
import { useAuthStore } from '../store/useAuthStore'
import { uploadProblem } from '../lib/uploadRules'
import { signedUrl } from '../lib/ffDocs'
import { canBecomeBooking, defaultValidTill, defaultValidityDays, marginPct, QUOTE_MODES } from '../lib/quoteRules'
import { fmtDate } from '../lib/dates'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import { profitTone } from '../lib/profitTone'
import { rowKeys } from '../lib/tabArrows'
import { DeleteButton } from '../components/ui/DeleteButton'
import { removeRow } from '../lib/removeRow'

/**
 * RKS quotations (REQ-153): a quote with sell lines, cost lines and vendor
 * quotes; a margin below the minimum (setting rks_min_margin_pct, default 10)
 * waits for an Admin or Approver; an accepted quote converts to a shipment with
 * the parties, lane and cost lines copied. Status only moves through the
 * database functions (send, accept, convert), never by editing.
 */

interface Quote {
  id: string
  quote_no: string
  customer_id: string | null
  customer_name: string
  mode: string
  origin: string | null
  destination: string | null
  incoterm: string | null
  commodity: string | null
  valid_until: string | null
  status: 'Draft' | 'Awaiting approval' | 'Sent' | 'Accepted' | 'Expired' | 'Converted' | 'Rejected' | 'Lost'
  margin_pct: number | string | null
  converted_ff: string | null
  payment_terms: string | null
  free_days: number | null
  detention_terms: string | null
  proof_path: string | null
  proof_name: string | null
  lost_reason: string | null
}
interface QLine {
  id: string
  kind: 'sell' | 'cost'
  description: string
  vendor_name: string | null
  vendor_role: string
  amount: number | string
  currency: string
}
interface VQuote {
  id: string
  vendor_name: string
  amount: number | string
  currency: string
  valid_until: string | null
}
interface Card_ {
  id: string
  side: 'buy' | 'sell'
  vendor_name: string | null
  mode: string
  origin: string | null
  destination: string | null
  charge_code: string
  rate: number | string
  currency: string
}

const n = (v: unknown) => Number(v ?? 0)

export function QuotationsPage() {
  const navigate = useNavigate()
  const seesProfit = useIsAdminView() // 1240: margin is Admin only
  const [rows, setRows] = useState<Quote[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    await supabase.rpc('expire_quotations')
    const { data } = await supabase.from('quotations').select('*').order('created_at', { ascending: false })
    setRows((data as Quote[]) ?? [])
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const open = rows.find((r) => r.id === openId) ?? null

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Quotations</h1>
          <p className="mt-1 text-sm text-muted">Quote, attach what was sent, and create the booking from an accepted quote. Draft, Sent, Accepted, Expired (set automatically after the valid-till date) or Lost.</p>
        </div>
        <div className="flex items-center gap-3">
          <Button size="sm" onClick={() => setCreating(true)}><Plus size={14} /> New quotation</Button>
        </div>
      </div>
      {error && <p className="text-sm text-accent-coral">{error}</p>}
      {creating && (
        <NewQuote
          onCancel={() => setCreating(false)}
          onCreated={async (id) => {
            setCreating(false)
            await load()
            setOpenId(id)
          }}
          onError={setError}
        />
      )}
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[700px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2.5 font-medium">Quote</th>
              <th className="px-3 py-2.5 font-medium">Customer</th>
              <th className="px-3 py-2.5 font-medium">Lane</th>
              <th className="px-3 py-2.5 font-medium">Valid till</th>
              {seesProfit && <th className="px-3 py-2.5 font-medium">Margin</th>}
              <th className="px-3 py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} onClick={() => setOpenId(r.id)} {...rowKeys(() => setOpenId(r.id))} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/50">
                <td className="px-3 py-2.5 font-mono text-xs font-medium">{r.quote_no}</td>
                <td className="px-3 py-2.5 text-xs">{r.customer_name}</td>
                <td className="px-3 py-2.5 text-xs">{r.mode} · {r.origin ?? '—'} → {r.destination ?? '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.valid_until ? fmtDate(r.valid_until) : '—'}</td>
                {seesProfit && <td className={`px-3 py-2.5 text-xs ${profitTone(r.margin_pct)}`}>{r.margin_pct === null ? '—' : `${n(r.margin_pct)}%`}</td>}
                <td className="px-3 py-2.5"><Badge tone={TONE[r.status]} label={r.status} /></td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={seesProfit ? 6 : 5} className="px-3 py-10 text-center text-sm text-muted">No quotations yet.</td></tr>
            )}
          </tbody>
        </table>
      </Card>
      {open && (
        <QuoteEditor
          quote={open}
          onChanged={load}
          onConverted={(ff) => navigate(`/freight/${ff}`)}
          onError={setError}
        />
      )}
    </div>
  )
}

const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

function NewQuote({ onCancel, onCreated, onError }: { onCancel: () => void; onCreated: (id: string) => void; onError: (m: string) => void }) {
  const [customerId, setCustomerId] = useState<string | null>(null)
  const [customer, setCustomer] = useState('')
  const [mode, setMode] = useState<string>('Sea FCL')
  const [origin, setOrigin] = useState('')
  const [dest, setDest] = useState('')
  const [incoterm, setIncoterm] = useState('FOB')
  const [commodity, setCommodity] = useState('')
  const [valid, setValid] = useState('')
  const [validTyped, setValidTyped] = useState(false)
  const [payTerms, setPayTerms] = useState('')
  const [freeDays, setFreeDays] = useState('')
  const [detTerms, setDetTerms] = useState('')
  const [terms, setTerms] = useState<{ name: string }[]>([])
  const [incos, setIncos] = useState<{ code: string }[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void (async () => {
      const [p, i] = await Promise.all([
        // 131: from the Payment terms master, shortest credit first
        supabase.from('master_payment_terms').select('name, days').eq('active', true).order('days', { ascending: true, nullsFirst: false }).order('name'),
        supabase.from('master_incoterms').select('code').eq('active', true).order('code'),
      ])
      setTerms((p.data as { name: string }[]) ?? [])
      setIncos((i.data as { code: string }[]) ?? [])
    })()
  }, [])

  // Turkey 14 days, Italy 21 days. Any other origin: no default, the person types the date. Typing a date stops the default.
  const suggested = defaultValidityDays(origin)
  const effectiveValid = validTyped ? valid : (defaultValidTill(origin, todayIst()) ?? valid)
  const create = async () => {
    onError('')
    setBusy(true)
    const { data, error } = await supabase.rpc('new_quotation', {
      p_customer_id: customerId, p_customer_name: customer, p_mode: mode, p_origin: origin, p_destination: dest,
      p_valid_until: effectiveValid || null, p_incoterm: incoterm, p_commodity: commodity,
      p_payment_terms: payTerms || null, p_free_days: freeDays === '' ? null : Number(freeDays), p_detention_terms: detTerms || null,
    })
    setBusy(false)
    if (error) return onError(error.message)
    onCreated(data as string)
  }

  return (
    <Card className="p-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Customer" required>
          <PartySearchField value={customer} roles={['Importer', 'Exporter']} commercialRole="Customer" placeholder="Search customer…" onSelect={(p) => { setCustomerId(p.id); setCustomer(p.name) }} onClear={() => { setCustomerId(null); setCustomer('') }} />
        </Field>
        <Field label="Mode"><Select value={mode} onChange={(e) => setMode(e.target.value)}>{QUOTE_MODES.map((m) => <option key={m} value={m}>{m}</option>)}</Select></Field>
        <Field label="Valid till" required help="Defaults from the origin: Turkey 14 days, Italy 21 days. For any other origin, type the date. You can always change it.">
          <TextInput type="date" min={todayIst()} value={effectiveValid} onChange={(e) => { setValid(e.target.value); setValidTyped(true) }} />
          {suggested !== null && !validTyped && <span className="mt-1 block text-[11px] text-muted">{suggested} days from today, by the origin</span>}
          {suggested === null && !effectiveValid && <span className="mt-1 block text-[11px] text-muted">No default for this origin. Type the date.</span>}
        </Field>
        <Field label="Origin"><TextInput value={origin} onChange={(e) => setOrigin(e.target.value)} /></Field>
        <Field label="Destination"><TextInput value={dest} onChange={(e) => setDest(e.target.value)} /></Field>
        <Field label="Incoterm">
          {incos.length ? <Select value={incoterm} onChange={(e) => setIncoterm(e.target.value)}>{incos.map((i) => <option key={i.code}>{i.code}</option>)}</Select> : <TextInput value={incoterm} onChange={(e) => setIncoterm(e.target.value)} />}
        </Field>
        <Field label="Commodity"><TextInput value={commodity} onChange={(e) => setCommodity(e.target.value)} /></Field>
        <Field label="Payment terms">
          <Select value={payTerms} onChange={(e) => setPayTerms(e.target.value)}><option value="">None</option>{terms.map((t) => <option key={t.name}>{t.name}</option>)}</Select>
        </Field>
        <Field label="Free days" help="Days the customer gets free of detention at the destination."><TextInput type="number" min="0" value={freeDays} onChange={(e) => setFreeDays(e.target.value)} /></Field>
        <div className="sm:col-span-3"><Field label="Detention terms"><TextInput value={detTerms} onChange={(e) => setDetTerms(e.target.value)} maxLength={200} placeholder="e.g. USD 25 per day for days 8 to 14, USD 40 after" /></Field></div>
      </div>
      <div className="mt-4 flex gap-2">
        <Button size="sm" disabled={busy || !customer || !effectiveValid} className="disabled:opacity-50" onClick={() => void create()}>{busy ? 'Creating…' : 'Create quotation'}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  )
}

function QuoteEditor({ quote: q, onChanged, onConverted, onError }: { quote: Quote; onChanged: () => Promise<void>; onConverted: (ref: string) => void; onError: (m: string) => void }) {
  const seesProfit = useIsAdminView() // 1240: margin and loss are Admin only
  const [lines, setLines] = useState<QLine[]>([])
  const [vqs, setVqs] = useState<VQuote[]>([])
  const [cards, setCards] = useState<Card_[]>([])
  const [kind, setKind] = useState<'sell' | 'cost'>('sell')
  const [desc, setDesc] = useState('')
  const [vendor, setVendor] = useState('')
  const [role, setRole] = useState('Carrier')
  const roles = useOptionList('vendor_roles')
  const [amount, setAmount] = useState('')
  const [cur, setCur] = useState('USD')
  const [vqVendor, setVqVendor] = useState('')
  const [vqAmount, setVqAmount] = useState('')
  const draft = q.status === 'Draft'
  const [losing, setLosing] = useState(false)
  const [lostWhy, setLostWhy] = useState('')
  const [proofBusy, setProofBusy] = useState(false)
  // INR equivalent of the USD lines at the latest rate on or before today (REQ-050)
  const [usdRate, setUsdRate] = useState<number | null>(null)
  useEffect(() => {
    void (async () => {
      const { data } = await supabase.rpc('fx_rate_on', { p_currency: 'USD', p_date: new Date().toISOString().slice(0, 10) })
      setUsdRate(data ? Number(data) : null)
    })()
  }, [])

  const load = useCallback(async () => {
    const [l, v, c] = await Promise.all([
      supabase.from('quotation_lines').select('*').eq('quotation_id', q.id).order('kind'),
      supabase.from('quotation_vendor_quotes').select('*').eq('quotation_id', q.id),
      supabase.from('rate_cards').select('id, side, vendor_name, mode, origin, destination, charge_code, rate, currency').eq('active', true).eq('mode', q.mode),
    ])
    setLines((l.data as QLine[]) ?? [])
    setVqs((v.data as VQuote[]) ?? [])
    setCards((c.data as Card_[]) ?? [])
  }, [q.id, q.mode])
  useEffect(() => {
    void load()
  }, [load])

  const sell = lines.filter((x) => x.kind === 'sell').reduce((a, x) => a + n(x.amount), 0)
  const cost = lines.filter((x) => x.kind === 'cost').reduce((a, x) => a + n(x.amount), 0)
  const margin = marginPct(sell, cost)
  const matching = useMemo(
    () => cards.filter((c) => (!c.origin || !q.origin || c.origin.toLowerCase() === q.origin.toLowerCase()) && (!c.destination || !q.destination || c.destination.toLowerCase() === q.destination.toLowerCase())),
    [cards, q.origin, q.destination],
  )

  const act = async (fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    onError('')
    const { error } = await fn()
    if (error) onError(error.message)
    await onChanged()
    await load()
  }

  const addLine = (over?: Partial<{ kind: 'sell' | 'cost'; description: string; vendor_name: string; amount: number; currency: string }>) =>
    act(() =>
      supabase.from('quotation_lines').insert({
        quotation_id: q.id, kind: over?.kind ?? kind, description: over?.description ?? desc, vendor_name: (over?.vendor_name ?? vendor) || null,
        vendor_role: role, amount: over?.amount ?? Number(amount), currency: over?.currency ?? cur,
      }),
    ).then(() => { setDesc(''); setAmount('') })

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold">{q.quote_no} · {q.customer_name}</h3>
          <p className="text-xs text-muted">{q.mode} · {q.origin ?? '—'} → {q.destination ?? '—'} · valid till {q.valid_until ? fmtDate(q.valid_until) : '—'}{q.incoterm ? ` · ${q.incoterm}` : ''}</p>
          <p className="text-xs text-muted">Payment terms: {q.payment_terms ?? '—'} · Free days: {q.free_days ?? '—'} · Detention: {q.detention_terms ?? '—'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[q.status]} label={q.status} />
          {draft && <Button size="sm" onClick={() => void act(() => supabase.rpc('submit_quotation', { p_id: q.id }))}>Send</Button>}
          {q.status === 'Sent' && <Button size="sm" onClick={() => void act(() => supabase.rpc('accept_quotation', { p_id: q.id }))}>Mark accepted</Button>}
          {q.status === 'Accepted' && !canBecomeBooking(q.mode) && <span className="text-xs text-muted">A {q.mode} quotation cannot become a booking yet.</span>}
          {q.status === 'Accepted' && canBecomeBooking(q.mode) && (
            <Button size="sm" onClick={async () => {
              onError('')
              const { data, error } = await supabase.rpc('convert_quotation', { p_id: q.id })
              if (error) return onError(error.message)
              await onChanged()
              onConverted(data as string)
            }}>Create booking from quote</Button>
          )}
          {q.status === 'Converted' && q.converted_ff && <button className="text-xs text-link hover:underline" onClick={() => onConverted(q.converted_ff as string)}>Booking created. Open it</button>}
          {['Draft', 'Awaiting approval', 'Sent', 'Accepted', 'Expired'].includes(q.status) && <Button size="sm" variant="ghost" onClick={() => setLosing((v) => !v)}>Mark lost</Button>}
        </div>
      </div>
      {q.status === 'Awaiting approval' && (
        <p className="rounded-btn bg-was px-3 py-2 text-xs text-wa">
          {seesProfit
            ? <>This quotation is loss-making (margin {n(q.margin_pct)}%). It cannot be sent until an Admin approves it in Approvals.</>
            : <>This quotation waits for Admin approval before it is sent.</>}
        </p>
      )}
      {q.status === 'Lost' && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">Lost: {q.lost_reason}</p>}
      {q.status === 'Expired' && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">This quotation expired on its valid-till date. Create a new quotation to offer it again.</p>}
      {losing && (
        <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/60 p-3">
          <TextInput value={lostWhy} onChange={(e) => setLostWhy(e.target.value)} placeholder="Why was it lost? (price, went elsewhere, no reply)" className="min-w-[16rem] flex-1" />
          <Button size="sm" disabled={!lostWhy.trim()} className="disabled:opacity-50" onClick={async () => { await act(() => supabase.rpc('mark_quotation_lost', { p_id: q.id, p_reason: lostWhy })); setLosing(false); setLostWhy('') }}>Mark lost</Button>
        </div>
      )}
      {seesProfit && draft && margin !== null && margin < 0 && (
        <p className="rounded-btn bg-ers px-3 py-2 text-xs text-er">The margin is below zero. A loss-making quotation waits for Admin approval before it is sent.</p>
      )}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-medium text-heading">Proof of what was sent:</span>
        {q.proof_path ? <button className="text-link hover:underline" onClick={async () => { const u = await signedUrl(q.proof_path as string); if (u) window.open(u, '_blank', 'noopener'); else onError('The proof could not be opened.') }}>{q.proof_name ?? 'View'}</button> : <span className="text-muted">none attached yet</span>}
        {!['Converted', 'Lost'].includes(q.status) && (
          <label className="cursor-pointer text-link hover:underline">
            {proofBusy ? 'Uploading…' : q.proof_path ? 'Replace' : 'Attach the email or PDF'}
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.docx" className="hidden" onChange={async (e) => {
              const f = e.target.files?.[0]; e.target.value = ''
              if (!f) return
              const bad = uploadProblem(f); if (bad) return onError(bad)
              setProofBusy(true); onError('')
              const path = `${useAuthStore.getState().activeCompanyId}/quotes/${q.id}/${Date.now()}-${f.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)}`
              const up = await supabase.storage.from('ff-doc-files').upload(path, f, { upsert: false })
              if (up.error) { setProofBusy(false); return onError(up.error.message) }
              const { error } = await supabase.rpc('attach_quotation_proof', { p_id: q.id, p_path: path, p_name: f.name })
              setProofBusy(false)
              if (error) onError(error.message)
              await onChanged()
            }} />
          </label>
        )}
      </div>

      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Lines</p>
        {lines.map((l) => (
          <div key={l.id} className="flex items-center justify-between gap-2 border-b border-line py-1.5 text-xs last:border-0">
            <span><span className="font-medium text-heading">{l.kind === 'sell' ? 'Sell' : 'Cost'}</span> · {l.description}{l.vendor_name ? ` · ${l.vendor_name} (${l.vendor_role})` : ''}</span>
            <span className={`flex items-center gap-2 font-mono ${l.kind === 'sell' ? 'amt-sell' : 'amt-buy'}`}>{l.currency} {n(l.amount).toLocaleString()}
              {draft && <DeleteButton what={l.description || 'this line'} onConfirm={async () => { const bad = await removeRow('quotation_lines', l.id); if (!bad) { await onChanged(); await load() } return bad }} />}
            </span>
          </div>
        ))}
        <p className="mt-2 text-xs text-body">Sell <b className="amt-sell">{sell.toLocaleString()}</b> · Cost <b className="amt-buy">{cost.toLocaleString()}</b>{seesProfit && <> · Margin <span className={`font-semibold ${profitTone(margin) || 'text-heading'}`}>{margin === null ? '—' : `${margin}%`}</span></>}</p>
        <p className="text-[11px] text-muted">
          {usdRate
            ? `USD lines at ₹${usdRate} (latest rate entered): sell ≈ ₹${Math.round(lines.filter((x) => x.kind === 'sell' && x.currency === 'USD').reduce((a, x) => a + n(x.amount), 0) * usdRate).toLocaleString('en-IN')}, cost ≈ ₹${Math.round(lines.filter((x) => x.kind === 'cost' && x.currency === 'USD').reduce((a, x) => a + n(x.amount), 0) * usdRate).toLocaleString('en-IN')}`
            : 'No USD rate entered yet (Settings > Exchange rates), so no INR equivalent is shown.'}
        </p>
        {draft && (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-6">
            <Select value={kind} onChange={(e) => setKind(e.target.value as 'sell' | 'cost')}><option value="sell">Sell</option><option value="cost">Cost</option></Select>
            <TextInput placeholder="Description" value={desc} onChange={(e) => setDesc(e.target.value)} />
            {kind === 'cost' ? (
              <>
                <TextInput placeholder="Vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} />
                <Select value={role} onChange={(e) => setRole(e.target.value)}>{roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
              </>
            ) : <><span /><span /></>}
            <TextInput type="number" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <div className="flex gap-1"><Select value={cur} onChange={(e) => setCur(e.target.value)}><option>USD</option><option>INR</option></Select>
              <Button size="sm" disabled={!desc.trim() || !amount} className="disabled:opacity-50" onClick={() => void addLine()}>Add</Button></div>
          </div>
        )}
        {draft && matching.length > 0 && (
          <div className="mt-3">
            <p className="mb-1 text-[11px] text-muted">From rate cards for this mode and lane</p>
            <div className="flex flex-wrap gap-1.5">
              {matching.map((c) => (
                <button key={c.id} onClick={() => void addLine({ kind: c.side === 'sell' ? 'sell' : 'cost', description: c.charge_code, vendor_name: c.vendor_name ?? '', amount: n(c.rate), currency: c.currency })}
                  className="rounded-badge border border-line px-2 py-1 text-[11px] text-body hover:bg-surface-2">
                  + {c.side === 'sell' ? 'Sell' : 'Buy'} {c.charge_code} {c.currency} {n(c.rate)}{c.vendor_name ? ` (${c.vendor_name})` : ''}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Vendor quotes</p>
        {vqs.map((v) => (
          <div key={v.id} className="flex items-center justify-between border-b border-line py-1.5 text-xs last:border-0">
            <span>{v.vendor_name}{v.valid_until ? ` · valid ${v.valid_until}` : ''}</span>
            <span className="flex items-center gap-2 font-mono">{v.currency} {n(v.amount).toLocaleString()}
              {draft && <DeleteButton what={`the quote of ${v.vendor_name}`} onConfirm={async () => { const bad = await removeRow('quotation_vendor_quotes', v.id); if (!bad) { await onChanged(); await load() } return bad }} />}
            </span>
          </div>
        ))}
        {vqs.length === 0 && <p className="text-xs text-muted">None recorded.</p>}
        {draft && (
          <div className="mt-2 flex flex-wrap gap-2">
            <TextInput placeholder="Vendor" value={vqVendor} onChange={(e) => setVqVendor(e.target.value)} />
            <TextInput type="number" placeholder="Amount" value={vqAmount} onChange={(e) => setVqAmount(e.target.value)} />
            <Button size="sm" variant="secondary" disabled={!vqVendor.trim() || !vqAmount} className="disabled:opacity-50"
              onClick={() => void act(() => supabase.from('quotation_vendor_quotes').insert({ quotation_id: q.id, vendor_name: vqVendor, amount: Number(vqAmount), currency: 'USD' })).then(() => { setVqVendor(''); setVqAmount('') })}>
              Add vendor quote
            </Button>
          </div>
        )}
      </div>
      <details className="border-t border-line pt-3"><summary className="cursor-pointer text-sm font-semibold text-heading">History</summary><RecordHistory table="quotations" recordId={q.id} /></details>
    </Card>
  )
}
