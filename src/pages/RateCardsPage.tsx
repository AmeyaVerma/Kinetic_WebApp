import { istDay } from '../lib/dates'
import { HeroTitle } from '../components/ui/HeroTitle'
import { useBackState } from '../lib/backState'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Field, Select, TextInput } from '../components/ui/Field'
import { supabase } from '../lib/supabaseClient'
import { useCompanyKind, rksLook } from '../lib/company'
import { DeleteButton } from '../components/ui/DeleteButton'
import { removeRow } from '../lib/removeRow'

interface RateCard {
  id: string
  side: 'buy' | 'sell'
  vendor_name: string | null
  mode: string
  origin: string | null
  destination: string | null
  equipment: string | null
  charge_code: string
  rate: number | string
  currency: string
  valid_from: string
  valid_to: string | null
  active: boolean
}

const MODES = ['Sea FCL', 'Sea LCL', 'Air', 'Road', 'Multimodal']

/** Tariffs and rate cards (REQ-155b). A matching card offers its rate as a line on a quotation; the user can still edit it. */
export function RateCardsPage() {
  const kind = useCompanyKind()
  const [rows, setRows] = useState<RateCard[]>([])
  const [side, setSide] = useBackState<'buy' | 'sell'>('rate-cards-page.side', 'buy')
  const [vendor, setVendor] = useState('')
  const [mode, setMode] = useBackState('rate-cards-page.mode', 'Sea FCL')
  const [origin, setOrigin] = useState('')
  const [dest, setDest] = useState('')
  const [equip, setEquip] = useState('')
  const [code, setCode] = useState('')
  const [rate, setRate] = useState('')
  const [cur, setCur] = useState('USD')
  const [from, setFrom] = useState(istDay(new Date()))
  const [to, setTo] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('rate_cards').select('*').order('created_at', { ascending: false })
    setRows((data as RateCard[]) ?? [])
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const add = async () => {
    setError('')
    const { error: err } = await supabase.from('rate_cards').insert({
      side, vendor_name: vendor || null, mode, origin: origin || null, destination: dest || null, equipment: equip || null,
      charge_code: code, rate: Number(rate), currency: cur, valid_from: from, valid_to: to || null,
    })
    if (err) return setError(err.message)
    setCode('')
    setRate('')
    await load()
  }

  return (
    <div className="space-y-5">
      <HeroTitle><div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Rate cards</h1>
          <p className="mt-1 text-sm text-muted">Buy and sell tariffs by lane. A matching card prefills a quotation line.</p>
        </div>
        {!rksLook(kind) && <Link to="/freight/quotations" className="text-xs font-medium text-link hover:underline">Quotations →</Link>}
      </div></HeroTitle>
      <Card className="p-5">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Side"><Select value={side} onChange={(e) => setSide(e.target.value as 'buy' | 'sell')}><option value="buy">Buy (vendor)</option><option value="sell">Sell (customer)</option></Select></Field>
          <Field label="Vendor"><TextInput value={vendor} onChange={(e) => setVendor(e.target.value)} /></Field>
          <Field label="Mode"><Select value={mode} onChange={(e) => setMode(e.target.value)}>{MODES.map((m) => <option key={m}>{m}</option>)}</Select></Field>
          <Field label="Equipment"><TextInput value={equip} onChange={(e) => setEquip(e.target.value)} placeholder="e.g. 40HC" /></Field>
          <Field label="Origin"><TextInput value={origin} onChange={(e) => setOrigin(e.target.value)} /></Field>
          <Field label="Destination"><TextInput value={dest} onChange={(e) => setDest(e.target.value)} /></Field>
          <Field label="Charge" required><TextInput value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. Ocean freight" /></Field>
          <Field label="Rate" required>
            <div className="flex gap-1"><TextInput type="number" value={rate} onChange={(e) => setRate(e.target.value)} />
              <Select value={cur} onChange={(e) => setCur(e.target.value)}><option>USD</option><option>INR</option></Select></div>
          </Field>
          <Field label="Valid from"><TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="Valid to"><TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <Button size="sm" disabled={!code.trim() || !rate} className="disabled:opacity-50" onClick={() => void add()}>Add rate</Button>
          {error && <p className="text-xs text-accent-coral">{error}</p>}
        </div>
      </Card>
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2.5 font-medium">Side</th><th className="px-3 py-2.5 font-medium">Vendor</th><th className="px-3 py-2.5 font-medium">Mode</th>
              <th className="px-3 py-2.5 font-medium">Lane</th><th className="px-3 py-2.5 font-medium">Charge</th><th className="px-3 py-2.5 font-medium">Rate</th>
              <th className="px-3 py-2.5 font-medium">Valid</th><th className="px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`border-b border-line last:border-0 ${r.active ? '' : 'opacity-50'}`}>
                <td className="px-3 py-2 text-xs">{r.side === 'buy' ? 'Buy' : 'Sell'}</td>
                <td className="px-3 py-2 text-xs">{r.vendor_name ?? '—'}</td>
                <td className="px-3 py-2 text-xs">{r.mode}{r.equipment ? ` · ${r.equipment}` : ''}</td>
                <td className="px-3 py-2 text-xs">{r.origin ?? 'any'} → {r.destination ?? 'any'}</td>
                <td className="px-3 py-2 text-xs">{r.charge_code}</td>
                <td className={`px-3 py-2 font-mono text-xs ${r.side === 'buy' ? 'amt-buy' : 'amt-sell'}`}>{r.currency} {Number(r.rate).toLocaleString()}</td>
                <td className="px-3 py-2 text-xs">{r.valid_from}{r.valid_to ? ` to ${r.valid_to}` : ''}</td>
                <td className="px-3 py-2">
                  <DeleteButton what={`the rate ${r.currency} ${Number(r.rate).toLocaleString()} from ${r.valid_from}`} onConfirm={async () => { const bad = await removeRow('rate_cards', r.id); if (!bad) void load(); return bad }} />
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-10 text-center text-sm text-muted">No rate cards yet.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
