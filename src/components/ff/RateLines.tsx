import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { ItemSearch } from '../invoicing/ItemSearch'
import { supabase } from '../../lib/supabaseClient'
import { money } from '../../lib/invoiceCalc'
import { Loading } from '../ui/Loading'

/**
 * Rates: what the customer is charged for a booking. SELL ONLY: there is no buy field anywhere here (vendor bills hold
 * the buy side elsewhere). A line is a charge item from the Invoice Items master, a quantity and unit, INR or USD, and the
 * sell rate. These lines prefill a sales invoice.
 */
export interface RateLine {
  key: string
  /** Row id once saved. */
  id?: string
  itemId: string | null
  itemName: string
  sac: string | null
  quantity: number
  unit: string
  currency: 'INR' | 'USD'
  sellRate: number
  /** Admin only: Buy, and the Rebate FROM the agent (table ff_rate_costs, Admin-only RLS). Absent for everyone else.
   *  7 Dec (Phase 15): rates are per container; Unit is the container size and Qty the number of containers of that size. */
  buyRate?: number
  rebateRate?: number
}

let seq = 0
export const newRateKey = () => `rate-${Date.now().toString(36)}-${++seq}`

const INR_PER_USD = 84 // only used for the credit-limit figure, never for an invoice

/** The booking's sell in USD, for the credit gate. Invoices take each line in its own currency. */
export const rateTotalUsd = (lines: RateLine[]) =>
  lines.reduce((a, l) => a + (l.currency === 'USD' ? l.quantity * l.sellRate : (l.quantity * l.sellRate) / INR_PER_USD), 0)

/** Profit of one line or a set of lines: (Sell + Rebate from agent) − Buy (Siddharth, 7 Dec). The one formula used everywhere. */
export const rateProfit = (sell: number, buy: number, rebate: number) => sell + rebate - buy

export function RateLinesEditor({ lines, onChange, readOnly, admin, sizes }: { lines: RateLine[]; onChange: (l: RateLine[]) => void; readOnly?: boolean; admin?: boolean; /** The booking's containers by type, so a size as Unit fills the quantity */ sizes?: { name: string; count: number }[] }) {
  const patch = (key: string, p: Partial<RateLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...p } : l)))
  const setUnit = (l: RateLine, unit: string) => {
    const s = sizes?.find((x) => x.name === unit)
    patch(l.key, s ? { unit, quantity: s.count } : { unit })
  }
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-card border border-line">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">Charge</th>
              <th className="px-3 py-2 font-medium">Qty</th>
              <th className="px-3 py-2 font-medium">Unit</th>
              <th className="px-3 py-2 font-medium">Currency</th>
              <th className="px-3 py-2 text-right font-medium">Sell</th>
              {admin && <th className="px-3 py-2 text-right font-medium">Buy</th>}
              {admin && <th className="px-3 py-2 text-right font-medium">Rebate from agent</th>}
              <th className="px-3 py-2 text-right font-medium">Amount (sell)</th>
              <th className="w-10 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key} className="border-b border-line last:border-0">
                <td className="px-3 py-2 text-[13px] text-heading">{l.itemName}{l.sac ? <span className="ml-1 text-[11px] text-muted">SAC {l.sac}</span> : null}</td>
                <td className="px-3 py-2"><TextInput type="number" min={0} className="max-w-[5rem]" disabled={readOnly} value={l.quantity || ''} onChange={(e) => patch(l.key, { quantity: Math.max(0, +e.target.value) })} /></td>
                <td className="px-3 py-2"><TextInput className="max-w-[6rem]" list="rate-sizes" disabled={readOnly} value={l.unit} onChange={(e) => setUnit(l, e.target.value)} /></td>
                <td className="px-3 py-2">
                  <Select disabled={readOnly} value={l.currency} onChange={(e) => patch(l.key, { currency: e.target.value as 'INR' | 'USD' })}>
                    <option>INR</option>
                    <option>USD</option>
                  </Select>
                </td>
                <td className="px-3 py-2 text-right"><TextInput type="number" min={0} className="max-w-[7rem] text-right" disabled={readOnly} value={l.sellRate || ''} onChange={(e) => patch(l.key, { sellRate: Math.max(0, +e.target.value) })} /></td>
                {admin && <td className="px-3 py-2 text-right"><TextInput type="number" min={0} className="max-w-[7rem] text-right" disabled={readOnly} value={l.buyRate || ''} onChange={(e) => patch(l.key, { buyRate: Math.max(0, +e.target.value) })} /></td>}
                {admin && <td className="px-3 py-2 text-right"><TextInput type="number" min={0} className="max-w-[7rem] text-right" disabled={readOnly} value={l.rebateRate || ''} onChange={(e) => patch(l.key, { rebateRate: Math.max(0, +e.target.value) })} /></td>}
                <td className="px-3 py-2 text-right font-mono text-[13px] text-heading">{money(l.quantity * l.sellRate)}</td>
                <td className="px-2 py-2 text-right">
                  {!readOnly && <button type="button" onClick={() => onChange(lines.filter((x) => x.key !== l.key))} className="text-muted hover:text-accent-coral" title="Remove"><Trash2 size={14} /></button>}
                </td>
              </tr>
            ))}
            {lines.length === 0 && (
              <tr><td colSpan={admin ? 9 : 7} className="px-4 py-6 text-center text-sm text-muted">No rates yet. Add a charge such as Ocean freight.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {sizes && sizes.length > 0 && <datalist id="rate-sizes">{sizes.map((x) => <option key={x.name} value={x.name}>{x.count} on this booking</option>)}</datalist>}
      {!readOnly && (
        <ItemSearch
          label="+ Add a charge (search the Invoice Items master)"
          onPick={(i) =>
            onChange([...lines, {
              key: newRateKey(), itemId: i.id, itemName: i.name, sac: i.sac_hsn,
              // one container size on the booking: the line is per container of that size
              quantity: sizes?.length === 1 ? sizes[0].count : 1, unit: sizes?.length === 1 ? sizes[0].name : i.default_uom || 'NOS',
              currency: i.default_currency === 'USD' ? 'USD' : 'INR', sellRate: Number(i.default_rate) || 0,
            }])
          }
        />
      )}
    </div>
  )
}

interface Row { id: string; item_id: string | null; item_name: string; sac_hsn: string | null; quantity: number; unit: string; currency: 'INR' | 'USD'; sell_rate: number }
const fromRow = (r: Row): RateLine => ({ key: r.id, id: r.id, itemId: r.item_id, itemName: r.item_name, sac: r.sac_hsn, quantity: Number(r.quantity), unit: r.unit, currency: r.currency, sellRate: Number(r.sell_rate) })

/** Saves a list of rate lines against a booking: removed lines are deleted, new ones inserted, changed ones updated. With `withCosts` (Admin) Buy and Rebate go to their own Admin-only table. */
export async function saveRateLines(shipmentDbId: string, before: RateLine[], after: RateLine[], withCosts = false): Promise<string | null> {
  const keep = new Set(after.filter((l) => l.id).map((l) => l.id))
  for (const l of before) if (l.id && !keep.has(l.id)) { const { error } = await supabase.from('ff_rate_lines').delete().eq('id', l.id); if (error) return error.message }
  for (const l of after) {
    const row = { item_id: l.itemId, item_name: l.itemName, sac_hsn: l.sac, quantity: l.quantity || 1, unit: l.unit || 'NOS', currency: l.currency, sell_rate: l.sellRate }
    let id = l.id
    const old = before.find((b) => b.id === l.id)
    if (l.id) {
      if (!old || JSON.stringify({ ...old, buyRate: 0, rebateRate: 0 }) !== JSON.stringify({ ...l, buyRate: 0, rebateRate: 0 })) {
        const { error } = await supabase.from('ff_rate_lines').update(row).eq('id', l.id)
        if (error) return error.message
      }
    } else {
      const { data, error } = await supabase.from('ff_rate_lines').insert({ ff_shipment_id: shipmentDbId, ...row }).select('id').single()
      if (error) return error.message
      id = (data as { id: string }).id
    }
    if (withCosts && id && (!old || (old.buyRate ?? 0) !== (l.buyRate ?? 0) || (old.rebateRate ?? 0) !== (l.rebateRate ?? 0))) {
      const { error } = await supabase.from('ff_rate_costs').upsert({ rate_line_id: id, buy_rate: l.buyRate ?? 0, rebate_rate: l.rebateRate ?? 0 })
      if (error) return error.message
    }
  }
  return null
}

/** The Rates tab of a booking. */
export function RatesPanel({ shipmentDbId, canEdit, onPrefill, admin, agentId, agentName, onNoteCreated }: { shipmentDbId: string | undefined; canEdit: boolean; onPrefill?: (lines: RateLine[]) => void; /** Admin: shows Buy, Rebate and profit */ admin?: boolean; agentId?: string | null; agentName?: string | null; onNoteCreated?: () => void }) {
  const [sizes, setSizes] = useState<{ name: string; count: number }[]>([])
  const [noteMsg, setNoteMsg] = useState('')
  const [saved, setSaved] = useState<RateLine[]>([])
  const [lines, setLines] = useState<RateLine[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!shipmentDbId) { setLoading(false); return }
    const { data } = await supabase.from('ff_rate_lines').select('id, item_id, item_name, sac_hsn, quantity, unit, currency, sell_rate').eq('ff_shipment_id', shipmentDbId).order('created_at')
    let got = ((data as Row[]) ?? []).map(fromRow)
    if (admin && got.length) {
      const { data: cs } = await supabase.from('ff_rate_costs').select('rate_line_id, buy_rate, rebate_rate').in('rate_line_id', got.map((g) => g.id as string))
      const m = new Map(((cs as { rate_line_id: string; buy_rate: number; rebate_rate: number }[]) ?? []).map((c) => [c.rate_line_id, c]))
      got = got.map((g) => ({ ...g, buyRate: Number(m.get(g.id as string)?.buy_rate ?? 0), rebateRate: Number(m.get(g.id as string)?.rebate_rate ?? 0) }))
    }
    const { data: cn } = await supabase.from('ff_containers').select('size_type').eq('ff_shipment_id', shipmentDbId)
    const cnt = new Map<string, number>()
    for (const c of (cn as { size_type: string | null }[]) ?? []) if (c.size_type) cnt.set(c.size_type, (cnt.get(c.size_type) ?? 0) + 1)
    setSizes([...cnt].map(([name, count]) => ({ name, count })))
    setSaved(got)
    setLines(got)
    setLoading(false)
  }, [shipmentDbId, admin])

  // 7 Dec (Phase 15): the rebate is money the agent owes us. An Admin raises a debit note to the agent for it, by hand.
  const raiseRebateNote = async (usd: number) => {
    setNoteMsg('')
    if (!shipmentDbId) return
    if (!agentId) { setNoteMsg('Pick the agent on the booking first.'); return }
    const { data: ag } = await supabase.from('agents').select('party_id').eq('id', agentId).maybeSingle()
    const partyId = (ag as { party_id: string | null } | null)?.party_id
    if (!partyId) { setNoteMsg(`Link ${agentName || 'the agent'} to its party first (Agents > General > Edit).`); return }
    const { data: fx } = await supabase.from('fx_rates').select('rate_inr, rate_date').eq('currency', 'USD').order('rate_date', { ascending: false }).limit(1).maybeSingle()
    const rate = Number((fx as { rate_inr: number } | null)?.rate_inr ?? 0)
    if (!rate) { setNoteMsg('Save today’s USD exchange rate in Accounts first.'); return }
    const { data: prior } = await supabase.from('invoices').select('id').eq('ff_shipment_id', shipmentDbId).eq('doc_kind', 'Debit Note').eq('party_id', partyId).ilike('notes', 'Rebate from agent%').is('deleted_at', null).neq('status', 'Cancelled')
    if ((prior as unknown[] | null)?.length && !window.confirm('A rebate debit note to this agent already exists on this booking. Raise another?')) return
    const { error } = await supabase.rpc('save_invoice', { p: {
      doc_type: 'debit_note', ff_shipment_id: shipmentDbId, party_id: partyId, invoice_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      currency: 'USD', exchange_rate: rate, notes: 'Rebate from agent, from the booking rates', against_invoice_id: null,
      lines: [{ item_id: null, particulars: 'Rebate from agent', sac_code: null, narration: null, qty: 1, uom: 'NOS', rate: Math.round(usd * 100) / 100, currency: 'USD', ex_rate: rate, discount: 0, discount_pct: 0, gst_rate: 0 }],
    } })
    setNoteMsg(error ? error.message : `Draft debit note for USD ${money(usd)} created for ${agentName || 'the agent'}. Issue it from the Invoicing tab.`)
    if (!error) onNoteCreated?.()
  }
  useEffect(() => { void load() }, [load])

  const dirty = JSON.stringify(saved) !== JSON.stringify(lines)
  const save = async () => {
    if (!shipmentDbId) return
    setBusy(true)
    const err = await saveRateLines(shipmentDbId, saved, lines, !!admin)
    setBusy(false)
    setMsg(err ?? 'Rates saved.')
    if (!err) await load()
  }

  if (loading) return <Loading />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">{admin ? 'Admin only: Buy and Rebate never show to staff. Sell prefills a sales invoice; nothing is invoiced until you create one.' : ''}</p>
        <div className="flex gap-2">
          {onPrefill && lines.length > 0 && !dirty && <Button size="sm" variant="secondary" onClick={() => onPrefill(lines)}>Prefill a sales invoice from these rates</Button>}
          {canEdit && <Button size="sm" disabled={!dirty || busy} className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving…' : 'Save rates'}</Button>}
        </div>
      </div>
      {admin && (() => {
        const sell = lines.reduce((a, l) => a + l.quantity * l.sellRate, 0)
        const buy = lines.reduce((a, l) => a + l.quantity * (l.buyRate ?? 0), 0)
        const reb = lines.reduce((a, l) => a + l.quantity * (l.rebateRate ?? 0), 0)
        const rebUsd = lines.filter((l) => l.currency === 'USD').reduce((a, l) => a + l.quantity * (l.rebateRate ?? 0), 0)
        const mixed = new Set(lines.map((l) => l.currency)).size > 1
        const f = (n: number) => money(n)
        const profit = rateProfit(sell, buy, reb)
        // per size (Unit): a booking with 20' and 40' shows a line for each
        const bySize = new Map<string, { qty: number; sell: number; buy: number; reb: number }>()
        for (const l of lines) {
          const e = bySize.get(l.unit) ?? { qty: 0, sell: 0, buy: 0, reb: 0 }
          e.sell += l.quantity * l.sellRate; e.buy += l.quantity * (l.buyRate ?? 0); e.reb += l.quantity * (l.rebateRate ?? 0)
          e.qty = Math.max(e.qty, l.quantity)
          bySize.set(l.unit, e)
        }
        return (
          <div className="space-y-2 rounded-card border border-line bg-card p-3 text-sm">
            <div className="flex flex-wrap gap-6">
              <div><p className="text-[11px] text-mut">Sell</p><p className="font-mono font-semibold">{f(sell)}</p></div>
              <div><p className="text-[11px] text-mut">Buy</p><p className="font-mono font-semibold">{f(buy)}</p></div>
              <div><p className="text-[11px] text-mut">Rebate from agent</p><p className="font-mono font-semibold">{f(reb)}</p></div>
              <div><p className="text-[11px] text-mut">Profit = (sell + rebate) − buy</p><p className={`font-mono font-semibold ${profit < 0 ? 'text-er' : 'text-ok'}`}>{f(profit)}</p></div>
              {mixed && <p className="self-end text-[11px] text-mut">Lines are in INR and USD; totals add the numbers as typed, so read them per currency.</p>}
            </div>
            {bySize.size > 1 && (
              <table className="w-full max-w-xl text-xs"><thead><tr className="text-left text-[11px] text-mut"><th className="py-1 font-medium">Size / unit</th><th className="text-right font-medium">Sell</th><th className="text-right font-medium">Buy</th><th className="text-right font-medium">Rebate</th><th className="text-right font-medium">Profit</th></tr></thead>
                <tbody>{[...bySize].map(([u, e]) => <tr key={u} className="border-t border-line"><td className="py-1">{u || '—'}</td><td className="text-right font-mono">{f(e.sell)}</td><td className="text-right font-mono">{f(e.buy)}</td><td className="text-right font-mono">{f(e.reb)}</td><td className="text-right font-mono">{f(rateProfit(e.sell, e.buy, e.reb))}</td></tr>)}</tbody>
              </table>
            )}
            {rebUsd > 0 && !dirty && (
              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                <Button size="sm" variant="secondary" onClick={() => void raiseRebateNote(rebUsd)}>Raise rebate debit note to agent (USD {f(rebUsd)})</Button>
                {noteMsg && <p className="text-[11px] text-heading">{noteMsg}</p>}
              </div>
            )}
          </div>
        )
      })()}
      <RateLinesEditor lines={lines} onChange={setLines} readOnly={!canEdit} admin={admin} sizes={sizes} />
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </div>
  )
}
