import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus, Trash2 } from 'lucide-react'
import { RecordHistory } from '../components/admin/RecordHistory'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import { Field, Select, TextInput } from '../components/ui/Field'
import { PartySearchField } from '../components/nvocc/PartySearchField'
import { supabase } from '../lib/supabaseClient'
import { QUOTATION_TONE as TONE } from '../lib/statusTone'
import { useOptionList } from '../lib/optionLists'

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
  status: 'Draft' | 'Awaiting approval' | 'Sent' | 'Accepted' | 'Expired' | 'Converted' | 'Rejected'
  margin_pct: number | string | null
  converted_ff: string | null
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
  const [rows, setRows] = useState<Quote[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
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
          <p className="mt-1 text-sm text-muted">Quote, get vendor quotes, send, and convert an accepted quote into a shipment.</p>
        </div>
        <div className="flex items-center gap-3">
          <Link to="/freight/rate-cards" className="text-xs font-medium text-link hover:underline">Rate cards →</Link>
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
              <th className="px-3 py-2.5 font-medium">Valid until</th>
              <th className="px-3 py-2.5 font-medium">Margin</th>
              <th className="px-3 py-2.5 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} onClick={() => setOpenId(r.id)} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/50">
                <td className="px-3 py-2.5 font-mono text-xs font-medium">{r.quote_no}</td>
                <td className="px-3 py-2.5 text-xs">{r.customer_name}</td>
                <td className="px-3 py-2.5 text-xs">{r.mode} · {r.origin ?? '—'} → {r.destination ?? '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.valid_until ?? '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.margin_pct === null ? '—' : `${n(r.margin_pct)}%`}</td>
                <td className="px-3 py-2.5"><Badge tone={TONE[r.status]} label={r.status} /></td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-10 text-center text-sm text-muted">No quotations yet.</td></tr>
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

function NewQuote({ onCancel, onCreated, onError }: { onCancel: () => void; onCreated: (id: string) => void; onError: (m: string) => void }) {
  const [customerId, setCustomerId] = useState<string | null>(null)
  const [customer, setCustomer] = useState('')
  const modes = useOptionList('quotation_modes')
  const [mode, setMode] = useState('Sea FCL')
  const [origin, setOrigin] = useState('')
  const [dest, setDest] = useState('')
  const [incoterm, setIncoterm] = useState('FOB')
  const [commodity, setCommodity] = useState('')
  const [valid, setValid] = useState(new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10))
  const [busy, setBusy] = useState(false)

  const create = async () => {
    onError('')
    setBusy(true)
    const { data, error } = await supabase.rpc('new_quotation', {
      p_customer_id: customerId, p_customer_name: customer, p_mode: mode, p_origin: origin, p_destination: dest,
      p_valid_until: valid, p_incoterm: incoterm, p_commodity: commodity,
    })
    setBusy(false)
    if (error) return onError(error.message)
    onCreated(data as string)
  }

  return (
    <Card className="p-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Customer" required>
          <PartySearchField value={customer} roles={['Importer', 'Exporter']} commercialRole="Customer" placeholder="Search customer…" onSelect={(p) => { setCustomerId(p.id); setCustomer(p.name) }} />
        </Field>
        <Field label="Mode"><Select value={mode} onChange={(e) => setMode(e.target.value)}>{modes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</Select></Field>
        <Field label="Valid until" required><TextInput type="date" value={valid} onChange={(e) => setValid(e.target.value)} /></Field>
        <Field label="Origin"><TextInput value={origin} onChange={(e) => setOrigin(e.target.value)} /></Field>
        <Field label="Destination"><TextInput value={dest} onChange={(e) => setDest(e.target.value)} /></Field>
        <Field label="Incoterm"><TextInput value={incoterm} onChange={(e) => setIncoterm(e.target.value)} /></Field>
        <Field label="Commodity"><TextInput value={commodity} onChange={(e) => setCommodity(e.target.value)} /></Field>
      </div>
      <div className="mt-4 flex gap-2">
        <Button size="sm" disabled={busy || !customer} className="disabled:opacity-50" onClick={() => void create()}>{busy ? 'Creating…' : 'Create quotation'}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  )
}

function QuoteEditor({ quote: q, onChanged, onConverted, onError }: { quote: Quote; onChanged: () => Promise<void>; onConverted: (ref: string) => void; onError: (m: string) => void }) {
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
  const margin = sell > 0 ? Math.round(((sell - cost) / sell) * 10000) / 100 : null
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
          <p className="text-xs text-muted">{q.mode} · {q.origin ?? '—'} → {q.destination ?? '—'} · valid until {q.valid_until ?? '—'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[q.status]} label={q.status} />
          {draft && <Button size="sm" onClick={() => void act(() => supabase.rpc('submit_quotation', { p_id: q.id }))}>Send</Button>}
          {q.status === 'Sent' && <Button size="sm" onClick={() => void act(() => supabase.rpc('accept_quotation', { p_id: q.id }))}>Mark accepted</Button>}
          {q.status === 'Accepted' && (
            <Button size="sm" onClick={async () => {
              onError('')
              const { data, error } = await supabase.rpc('convert_quotation', { p_id: q.id })
              if (error) return onError(error.message)
              await onChanged()
              onConverted(data as string)
            }}>Convert to shipment</Button>
          )}
          {q.status === 'Converted' && q.converted_ff && <span className="text-xs text-muted">Converted to a shipment</span>}
        </div>
      </div>
      {q.status === 'Awaiting approval' && (
        <p className="rounded-btn bg-[#FEF3C7] px-3 py-2 text-xs text-[#B45309]">
          Margin {n(q.margin_pct)}% is below the minimum. An Admin or Approver decides it in Approvals.
        </p>
      )}

      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Lines</p>
        {lines.map((l) => (
          <div key={l.id} className="flex items-center justify-between gap-2 border-b border-line py-1.5 text-xs last:border-0">
            <span><span className="font-medium text-heading">{l.kind === 'sell' ? 'Sell' : 'Cost'}</span> · {l.description}{l.vendor_name ? ` · ${l.vendor_name} (${l.vendor_role})` : ''}</span>
            <span className="flex items-center gap-2 font-mono">{l.currency} {n(l.amount).toLocaleString()}
              {draft && <button onClick={() => void act(() => supabase.from('quotation_lines').delete().eq('id', l.id))} className="text-muted hover:text-accent-coral"><Trash2 size={12} /></button>}
            </span>
          </div>
        ))}
        <p className="mt-2 text-xs text-body">Sell {sell.toLocaleString()} · Cost {cost.toLocaleString()} · Margin <span className="font-semibold text-heading">{margin === null ? '—' : `${margin}%`}</span></p>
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
              {draft && <button onClick={() => void act(() => supabase.from('quotation_vendor_quotes').delete().eq('id', v.id))} className="text-muted hover:text-accent-coral"><Trash2 size={12} /></button>}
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
