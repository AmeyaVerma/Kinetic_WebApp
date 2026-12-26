import { useCallback, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { ItemSearch } from '../invoicing/ItemSearch'
import { askWhy, hideRecord, hidingOn, RemovedFold } from '../../lib/removed'
import { supabase } from '../../lib/supabaseClient'
import { money } from '../../lib/invoiceCalc'
import { RollFigure } from './RollFigure'
import { Loading } from '../ui/Loading'
import { AgentRatesSection } from './AgentRatesSection'
import { fitWidth } from '../../lib/fitWidth'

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
}

let seq = 0
export const newRateKey = () => `rate-${Date.now().toString(36)}-${++seq}`

const INR_PER_USD = 84 // only used for the credit-limit figure, never for an invoice

/** The booking's sell in USD, for the credit gate. Invoices take each line in its own currency. */
export const rateTotalUsd = (lines: RateLine[]) =>
  lines.reduce((a, l) => a + (l.currency === 'USD' ? l.quantity * l.sellRate : (l.quantity * l.sellRate) / INR_PER_USD), 0)

/** Profit of one line or a set of lines: Sell − Buy − Incentive (Siddharth, 15 Dec; incentive Ameya 20 Dec, SQL 2270; the rebate is not added on top). Same as lib/agentRates agentProfit. */
export const rateProfit = (sell: number, buy: number, incentive = 0) => sell - buy - incentive

export function RateLinesEditor({ lines, onChange, readOnly, sizes }: { lines: RateLine[]; onChange: (l: RateLine[]) => void; readOnly?: boolean; /** The booking's containers by type, so a size as Unit fills the quantity */ sizes?: { name: string; count: number }[] }) {
  const patch = (key: string, p: Partial<RateLine>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...p } : l)))
  const setUnit = (l: RateLine, unit: string) => {
    const s = sizes?.find((x) => x.name === unit)
    patch(l.key, s ? { unit, quantity: s.count } : { unit })
  }
  const drop = async (l: RateLine) => {
    if (l.id && hidingOn()) { const y = await askWhy(l.itemName || 'this rate line'); if (y === null) return; why.set(l.id, y) }
    onChange(lines.filter((x) => x.key !== l.key))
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
              <th className="px-3 py-2 text-right font-medium">Amount (sell)</th>
              <th className="w-10 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key} className="border-b border-line last:border-0">
                <td className="px-3 py-2 text-[13px] text-heading">{l.itemName}{l.sac ? <span className="ml-1 text-[11px] text-muted">SAC {l.sac}</span> : null}</td>
                <td className="px-3 py-2"><TextInput type="number" min={0} style={fitWidth(l.quantity, 4)} disabled={readOnly} value={l.quantity || ''} onChange={(e) => patch(l.key, { quantity: Math.max(0, +e.target.value) })} /></td>
                <td className="px-3 py-2"><TextInput className="max-w-[6rem]" list="rate-sizes" disabled={readOnly} value={l.unit} onChange={(e) => setUnit(l, e.target.value)} /></td>
                <td className="px-3 py-2">
                  <Select disabled={readOnly} value={l.currency} onChange={(e) => patch(l.key, { currency: e.target.value as 'INR' | 'USD' })}>
                    <option>INR</option>
                    <option>USD</option>
                  </Select>
                </td>
                <td className="px-3 py-2 text-right"><TextInput type="number" min={0} className="text-right amt-sell" style={fitWidth(l.sellRate, 8)} disabled={readOnly} value={l.sellRate || ''} onChange={(e) => patch(l.key, { sellRate: Math.max(0, +e.target.value) })} /></td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[13px] amt-sell"><RollFigure value={money(l.quantity * l.sellRate)} /></td>
                <td className="px-2 py-2 text-right">
                  {!readOnly && <button type="button" onClick={() => void drop(l)} className="text-muted hover:text-accent-coral" title="Remove"><Trash2 size={14} /></button>}
                </td>
              </tr>
            ))}
            {lines.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-sm text-muted">No rates yet. Add a charge such as Ocean freight.</td></tr>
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

/** Why a saved line was taken off the list, until Save. */
const why = new Map<string, string>()
/** Saves a list of rate lines against a booking: removed lines are taken out with their reason (deleted at Fedrex), new ones inserted, changed ones updated. */
export async function saveRateLines(shipmentDbId: string, before: RateLine[], after: RateLine[]): Promise<string | null> {
  const keep = new Set(after.filter((l) => l.id).map((l) => l.id))
  for (const l of before) if (l.id && !keep.has(l.id)) {
    if (hidingOn()) { // C8: taken out with the reason given at the bin button, and kept under Removed
      const bad = await hideRecord('rate_line', l.id, why.get(l.id) ?? '')
      if (bad) return bad
      why.delete(l.id)
    } else { const { error } = await supabase.from('ff_rate_lines').delete().eq('id', l.id); if (error) return error.message }
  }
  for (const l of after) {
    const row = { item_id: l.itemId, item_name: l.itemName, sac_hsn: l.sac, quantity: l.quantity || 1, unit: l.unit || 'NOS', currency: l.currency, sell_rate: l.sellRate }
    const old = before.find((b) => b.id === l.id)
    if (l.id) {
      if (!old || JSON.stringify(old) !== JSON.stringify(l)) {
        const { error } = await supabase.from('ff_rate_lines').update(row).eq('id', l.id)
        if (error) return error.message
      }
    } else {
      const { error } = await supabase.from('ff_rate_lines').insert({ ff_shipment_id: shipmentDbId, ...row })
      if (error) return error.message
    }
  }
  return null
}

/** The Rates tab of a booking. */
export function RatesPanel({ shipmentDbId, canEdit, onPrefill, admin, agentId, agentName, direction, onNoteCreated }: { shipmentDbId: string | undefined; canEdit: boolean; onPrefill?: (lines: RateLine[]) => void; /** Admin: shows Buy, Rebate and profit */ admin?: boolean; agentId?: string | null; agentName?: string | null; direction?: 'Import' | 'Export' | null; onNoteCreated?: () => void }) {
  const [sizes, setSizes] = useState<{ name: string; count: number }[]>([])
  const [saved, setSaved] = useState<RateLine[]>([])
  const [lines, setLines] = useState<RateLine[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!shipmentDbId) { setLoading(false); return }
    const { data } = await supabase.from('ff_rate_lines').select('id, item_id, item_name, sac_hsn, quantity, unit, currency, sell_rate').eq('ff_shipment_id', shipmentDbId).order('created_at')
    const got = ((data as Row[]) ?? []).map(fromRow)
    const { data: cn } = await supabase.from('ff_containers').select('size_type').eq('ff_shipment_id', shipmentDbId)
    const cnt = new Map<string, number>()
    for (const c of (cn as { size_type: string | null }[]) ?? []) if (c.size_type) cnt.set(c.size_type, (cnt.get(c.size_type) ?? 0) + 1)
    setSizes([...cnt].map(([name, count]) => ({ name, count })))
    setSaved(got)
    setLines(got)
    setLoading(false)
  }, [shipmentDbId, admin])

  useEffect(() => { void load() }, [load])

  const dirty = JSON.stringify(saved) !== JSON.stringify(lines)
  const save = async () => {
    if (!shipmentDbId) return
    setBusy(true)
    const err = await saveRateLines(shipmentDbId, saved, lines)
    setBusy(false)
    setMsg(err ?? 'Rates saved.')
    if (!err) await load()
  }

  if (loading) return <Loading />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">Sell prefills a sales invoice; nothing is invoiced until you create one.</p>
        <div className="flex gap-2">
          {onPrefill && lines.length > 0 && !dirty && <Button size="sm" variant="secondary" onClick={() => onPrefill(lines)}>Prefill a sales invoice from these rates</Button>}
          {canEdit && <Button size="sm" disabled={!dirty || busy} className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving…' : 'Save rates'}</Button>}
        </div>
      </div>
      {admin && <AgentRatesSection shipmentDbId={shipmentDbId} agentId={agentId} agentName={agentName} direction={direction} onNoteCreated={onNoteCreated} />}
      <RateLinesEditor lines={lines} onChange={setLines} readOnly={!canEdit} sizes={sizes} />
      <RemovedFold kinds={['rate_line']} parent={shipmentDbId} version={saved} onBack={() => void load()} />
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </div>
  )
}
