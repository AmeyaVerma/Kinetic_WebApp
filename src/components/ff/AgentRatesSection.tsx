import { fmtDate, fmtDateTime } from '../../lib/dates'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { money } from '../../lib/invoiceCalc'
import { AMT } from '../../lib/amountTone'
import { AdminOnlyTag, BkCard, Skel } from '../rks-booking/ui'
import { useFfKind } from '../../lib/company'
import { useDataStore } from '../../store/useDataStore'
import { useAccess } from '../../lib/access'
import { lossPerBox } from '../../lib/bookingChecks'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { agentProfit, agentRebate, bookingRebate, buyMismatch, INCENTIVE_COL, isPrepaidTerms, loadPartyNames, REBATE_COLS, rebateLabel, savedPayableToLine, type RebateDir } from '../../lib/agentRates'
import { profitTone } from '../../lib/profitTone'
import { RollFigure } from './RollFigure'

/**
 * R2 (spec section 10): "Agent rates (Admin only)" inside the Rates tab. One row per container type on the booking; the types and quantities are read
 * live from Container info and cannot be typed here. Rates are per unit, currency per line (USD by default). Totals are computed.
 * 16 Dec (Siddharth): every figure is typed. Collect: Sell, Buy, Payable to line, Rebate from agent; a row whose Buy is not
 * Payable to line − Rebate is flagged with the Buy that would match (never a block). Prepaid: Sell and Buy only. Profit = Sell − Buy (lib/agentRates), ALWAYS shown in USD: an INR line is converted at the RKS daily rate of the
 * booking request date. Nothing is required: a blank counts as 0 and never blocks the save.
 * The data sits in ff_agent_rates, which the database only returns to people with the Sensitive item "rates_agent"; everyone else gets no rows,
 * and this section renders nothing for them (no empty box, no notice).
 * 19 Dec (Ameya, SQL 1975): the Rebate has a direction (From = we receive it, To = we pay it) and a party picked from the parties master,
 * one for the booking. From with no party = the booking's agent (every older rate). Buy check: From = Payable to line − Rebate,
 * To = Payable to line + Rebate. Profit stays Sell − Buy. The debit note is raised only for a From rebate, to its party.
 * 20 Dec (Ameya, SQL 2270): an Incentive per unit on every row, prepaid or collect. Profit = Sell − Buy − Incentive. Shown and saved
 * only in the Admin view, like the profit.
 * 22 Dec (Siddharth, the MD's bookings list): `simple` shows the same rows as Sell, Buy and Incentive only. Same load and the same save, so there
 * is one record: Payable to line and the rebate go back exactly as they were, and the Buy check still shows.
 */
interface Ctx { request_date: string; fx_rate: number | null; fx_date: string | null; fx_exact: boolean | null; types: { type: string; qty: number }[]; version: string | null; types_from?: 'containers' | 'booked_count' }
interface Row { type: string; qty: number; currency: 'USD' | 'INR'; sell: number | null; buy: number | null; paid: number | null; rebate: number | null; incentive: number | null; savedQty: number | null; checkSplit: boolean }
interface DbRow { container_type: string; currency: 'USD' | 'INR'; sell_rate: number; buy_rate: number; rebate_rate: number; line_paid_rate: number | null; saved_qty: number; check_split: boolean; rebate_direction?: string | null; rebate_party_id?: string | null; incentive_rate?: number | null }
const MINUS = <span className="col-span-2 mt-1 block text-right text-[11px] font-semibold text-accent-coral" role="alert">A rate cannot be less than zero.</span>
const blank0 = (v: number | null | undefined) => (v === null || v === undefined || Number(v) === 0 ? null : Number(v))
interface Audit { id: string; container_type: string | null; field: string; old_value: string | null; new_value: string | null; changed_at: string }

const norm = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const sym = (c: string) => (c === 'INR' ? '₹' : 'USD ')

/** USD value of an amount in a line currency, or null when it is INR and no rate is known. */
export const toUsd = (amount: number, currency: string, fx: number | null) => (currency === 'USD' ? amount : fx ? amount / fx : null)

export function AgentRatesSection({ shipmentDbId, agentId, direction, onNoteCreated, agentName, simple = false, card = false, onMore, onDirty }: { /** the Rates card of the Overview: totals to read, Edit turns it into the figures per unit (Siddharth, 29 Dec) */ card?: boolean; /** card: opens the full form */ onMore?: () => void; /** only Sell, Buy and Incentive per container type (the simple view's Rates window) */ simple?: boolean; /** told when there are changes not saved yet */ onDirty?: (d: boolean) => void; shipmentDbId: string | undefined; agentId?: string | null; agentName?: string | null; direction?: 'Import' | 'Export' | null; onNoteCreated?: () => void }) {
  const access = useAccess()
  const mayView = access.can('rb.rates.agent.view')
  // 1240: profit is Admin only, never a tick
  const showProfit = useIsAdminView()
  // 2750 (Siddharth, 22 Dec): the sell rate fills the invoice's Ocean Freight line, so only an Admin sets or changes these rates
  const mayEdit = access.can('rb.rates.agent.use') && showProfit
  const [ctx, setCtx] = useState<Ctx | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [base, setBase] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [hist, setHist] = useState<Audit[] | null>(null)
  const [editing, setEditing] = useState(false)
  const [noteMsg, setNoteMsg] = useState('')
  const [agreed, setAgreed] = useState<{ size: string | null; direction: string | null; rate: number; currency: string; charge: string }[]>([])
  const [prepaid, setPrepaid] = useState(false)
  // F126 (25 Dec): with no MBL freight terms, whether the rebate counts is not known, so the screen says so and asks for them (a reminder, never a block)
  const [noTerms, setNoTerms] = useState(false)
  const [termsTapped, setTermsTapped] = useState(false)
  const [minus, setMinus] = useState('') // the box a minus was typed in
  const rks = useFfKind() === 'rks'
  // 1975: one rebate direction and party for the booking (null party on From = the agent)
  const [reb, setReb] = useState<{ dir: RebateDir; partyId: string | null; partyName: string }>({ dir: 'from', partyId: null, partyName: '' })
  const [rebBase, setRebBase] = useState('')
  const [hasRebateCols, setHasRebateCols] = useState(true)
  // 2270: the incentive column (false on a server without it: the column hides and nothing is sent)
  const [hasIncentive, setHasIncentive] = useState(true)
  const [agentParty, setAgentParty] = useState<{ id: string | null; name: string }>({ id: null, name: '' })

  const load = useCallback(async () => {
    if (!shipmentDbId || !mayView) { setLoading(false); return }
    const { data: c } = await supabase.rpc('agent_rates_context', { p_ship: shipmentDbId })
    const cx = c as Ctx | null
    const cols = 'container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty, check_split'
    const [withInc, { data: sh }] = await Promise.all([
      supabase.from('ff_agent_rates').select(`${cols}, line_paid_rate, ${REBATE_COLS}, ${INCENTIVE_COL}`).eq('ff_shipment_id', shipmentDbId),
      supabase.from('ff_shipments').select('mbl_freight_terms, freight_terms').eq('id', shipmentDbId).maybeSingle(),
    ])
    // before SQL 2270 there is no incentive column: read without it
    const noInc = withInc.error?.code === '42703'
    setHasIncentive(!noInc)
    const first = noInc ? await supabase.from('ff_agent_rates').select(`${cols}, line_paid_rate, ${REBATE_COLS}`).eq('ff_shipment_id', shipmentDbId) : withInc
    // before SQL 1975 there are no rebate direction/party columns, and before 0850 no line_paid_rate: read without them
    const noRebCols = first.error?.code === '42703'
    const r = noRebCols
      ? ((await supabase.from('ff_agent_rates').select(`${cols}, line_paid_rate`).eq('ff_shipment_id', shipmentDbId)).data
        ?? (await supabase.from('ff_agent_rates').select(cols).eq('ff_shipment_id', shipmentDbId)).data)
      : first.data
    setHasRebateCols(!noRebCols)
    const dbRows = (r as DbRow[] | null) ?? []
    const br = bookingRebate(dbRows)
    const names = await loadPartyNames([br.partyId])
    const rb = { dir: br.dir, partyId: br.partyId, partyName: br.partyId ? names.get(br.partyId) ?? '' : '' }
    setReb(rb); setRebBase(JSON.stringify([rb.dir, rb.partyId]))
    const terms = sh as { mbl_freight_terms: string | null; freight_terms: string | null } | null
    setPrepaid(isPrepaidTerms(terms?.mbl_freight_terms, terms?.freight_terms))
    setNoTerms(!!terms && !(terms.mbl_freight_terms ?? '').trim() && !(terms.freight_terms ?? '').trim())
    const qty = new Map((cx?.types ?? []).map((t) => [t.type, t.qty]))
    const byType = new Map(dbRows.map((d) => [d.container_type, d]))
    const types = [...new Set([...qty.keys(), ...dbRows.map((d) => d.container_type)])].sort()
    const built: Row[] = types.map((t) => {
      const d = byType.get(t)
      return { type: t, qty: qty.get(t) ?? 0, currency: d?.currency ?? 'USD', sell: blank0(d?.sell_rate), buy: blank0(d?.buy_rate), paid: d ? savedPayableToLine(d) : null, rebate: blank0(d?.rebate_rate), incentive: blank0(d?.incentive_rate), savedQty: d ? d.saved_qty : null, checkSplit: !!d?.check_split }
    })
    setCtx(cx); setRows(built); setBase(JSON.stringify(built.map(core))); setLoading(false)
    if (agentId) {
      const { data: ap } = await supabase.from('agents').select('party_id, name').eq('id', agentId).maybeSingle()
      const a = ap as { party_id: string | null; name: string | null } | null
      setAgentParty({ id: a?.party_id ?? null, name: a?.name ?? agentName ?? '' })
      const { data: ag } = await supabase.from('agent_agreed_charges').select('charge, size, direction, rate, currency').eq('agent_id', agentId).limit(500)
      setAgreed(((ag as { charge: string; size: string | null; direction: string | null; rate: number; currency: string }[]) ?? []).map((a) => ({ ...a, rate: Number(a.rate) })))
    }
  }, [shipmentDbId, mayView, agentId, agentName])
  useEffect(() => { void load() }, [load])

  const core = (r: Row) => ({ t: r.type, c: r.currency, s: r.sell ?? 0, b: r.buy ?? 0, p: r.paid, x: r.rebate ?? 0, i: r.incentive ?? 0 })
  const dirty = JSON.stringify(rows.map(core)) !== base || JSON.stringify([reb.dir, reb.partyId]) !== rebBase
  useEffect(() => { onDirty?.(dirty) }, [dirty, onDirty])
  // the card and the full form can stand on one page: a save in one is read by the other, unless figures are being typed there
  const typing = useRef(false)
  // 29 Dec: pressing Edit brings all the boxes and Save into sight, also on a small laptop
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { if (editing) form.current?.scrollIntoView({ block: 'nearest' }) }, [editing])
  useEffect(() => { typing.current = dirty }, [dirty])
  useEffect(() => {
    const again = () => { if (!typing.current) void load() }
    window.addEventListener('rks-rates-saved', again)
    return () => window.removeEventListener('rks-rates-saved', again)
  }, [load])
  // who the rebate is with, by name: the picked party, else the agent on a From rebate
  const rebParty = reb.partyName || (reb.dir === 'from' ? agentParty.name || agentName || 'agent' : '')
  const rebHead = rebateLabel(reb.dir, rebParty)
  const fx = ctx?.fx_rate ? Number(ctx.fx_rate) : null
  const patch = (type: string, p: Partial<Row>) => setRows(rows.map((r) => (r.type === type ? { ...r, ...p } : r)))

  const rebDir = reb.dir
  const calc = useMemo(() => {
    const per = rows.map((r) => {
      const unitRebate = agentRebate(r.rebate, prepaid), expectedBuy = buyMismatch(r.buy, r.paid, r.rebate, prepaid, rebDir)
      const sell = r.qty * (r.sell ?? 0), buy = r.qty * (r.buy ?? 0), paid = prepaid ? 0 : r.qty * (r.paid ?? 0), reb = r.qty * unitRebate, inc = r.qty * (r.incentive ?? 0)
      const profit = agentProfit(sell, buy, inc)
      return { unitRebate, expectedBuy, sell, buy, paid, reb, inc, profit, profitUsd: toUsd(profit, r.currency, fx) }
    })
    const hasInr = rows.some((r, i) => r.currency === 'INR' && (per[i].sell || per[i].buy || per[i].paid || per[i].inc))
    const usdOk = per.every((p) => p.profitUsd !== null)
    const sum = (k: 'sell' | 'buy' | 'paid' | 'reb' | 'inc', cur: string) => rows.reduce((a, r, i) => a + (r.currency === cur ? per[i][k] : 0), 0)
    // quiet hints, never a block: what is still blank on a type that has containers
    const missing = rows.filter((r) => r.qty > 0).flatMap((r) => [
      ...(r.sell === null ? [`${r.type}: Sell`] : []),
      ...(r.buy === null ? [`${r.type}: Buy`] : []),
      ...(!prepaid && r.paid === null ? [`${r.type}: Payable to line`] : []),
    ])
    const mismatch = rows.flatMap((r, i) => (per[i].expectedBuy === null ? [] : [`${r.type} (Buy ${money(r.buy ?? 0)}, Payable to line ${rebDir === 'to' ? '+' : '−'} Rebate = ${money(per[i].expectedBuy as number)})`]))
    return {
      per, hasInr, missing, mismatch,
      totals: ['USD', 'INR'].map((cur) => ({ cur, sell: sum('sell', cur), buy: sum('buy', cur), paid: sum('paid', cur), reb: sum('reb', cur), inc: sum('inc', cur), n: rows.filter((r) => r.currency === cur).length })).filter((t) => t.n > 0),
      profitUsd: usdOk ? per.reduce((a, p) => a + (p.profitUsd ?? 0), 0) : null,
      rebateUsd: rows.reduce((a, r, i) => a + (toUsd(per[i].reb, r.currency, fx) ?? 0), 0),
    }
  }, [rows, fx, prepaid, rebDir])

  // changed container counts since the rates were saved: old and new totals
  const changed = rows.filter((r) => r.savedQty !== null && r.savedQty !== r.qty)

  const save = async () => {
    if (!shipmentDbId) return
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('save_agent_rates', { p_ship: shipmentDbId, p_rows: rows.filter((r) => r.qty > 0 || r.savedQty !== null).map((r) => ({
      // 16 Dec: every figure as typed (SQL 1243 stops the database working the rebate out). A Buy that does not match
      // Payable to line − Rebate is only flagged, and still saves.
      container_type: r.type, currency: r.currency, sell_rate: r.sell ?? 0, buy_rate: r.buy ?? 0,
      rebate_rate: Math.max(r.rebate ?? 0, 0), line_paid_rate: r.paid,
      // 2270: the incentive is sent only from the Admin view (where it shows), so a save elsewhere keeps it
      ...(hasIncentive && showProfit ? { incentive_rate: Math.max(r.incentive ?? 0, 0) } : {}),
      // 1975: the booking's rebate direction and party on every row (blank party on From = the agent)
      ...(hasRebateCols ? { rebate_direction: reb.dir, rebate_party_id: reb.partyId } : {}),
    })), p_expected: ctx?.version ?? null })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg(simple || card ? 'Rates saved.' : 'Agent rates saved.')
    setEditing(false)
    window.dispatchEvent(new Event('rks-rates-saved')) // the Rates card on the Overview reads them again
    setHist(null)
    await load()
  }

  const prefillCandidates = useMemo(() => rows.filter((r) => !r.sell && !r.buy && !r.paid && !r.rebate && !r.incentive).map((r) => {
    const hit = agreed.filter((a) => norm(a.size) === norm(r.type) && (!a.direction || !direction || norm(a.direction) === norm(direction)))
    return { type: r.type, hit }
  }).filter((x) => x.hit.length), [rows, agreed, direction])
  const prefill = () => {
    setRows(rows.map((r) => {
      const c = prefillCandidates.find((x) => x.type === r.type)
      if (!c) return r
      const cur = c.hit[0].currency === 'INR' ? 'INR' : 'USD'
      const rate = Math.round(c.hit.filter((h) => h.currency === c.hit[0].currency).reduce((a, h) => a + h.rate, 0) * 100) / 100
      return { ...r, currency: cur, buy: rate }
    }))
    setMsg('Buy filled from the agent’s Agreement & charges. Check it, change what you need, then save.')
  }

  const showHistory = async () => {
    if (hist) { setHist(null); return }
    const { data } = await supabase.from('ff_agent_rates_audit').select('id, container_type, field, old_value, new_value, changed_at').eq('ff_shipment_id', shipmentDbId ?? '').order('changed_at', { ascending: false }).limit(200)
    setHist((data as Audit[]) ?? [])
  }

  // a From rebate: an Admin raises a debit note for it by hand to the rebate party (the agent when none is picked). 1975: none for a To rebate.
  const raiseRebateNote = async () => {
    setNoteMsg('')
    if (!shipmentDbId || reb.dir !== 'from') return
    let partyId = reb.partyId
    if (!partyId) {
      if (!agentId) { setNoteMsg('Pick the agent on the booking, or pick the rebate party, first.'); return }
      partyId = agentParty.id
      if (!partyId) { setNoteMsg(`Link ${agentName || 'the agent'} to its party first (Agents > General > Edit).`); return }
    }
    const { data: f } = await supabase.from('fx_rates').select('rate_inr').eq('currency', 'USD').order('rate_date', { ascending: false }).limit(1).maybeSingle()
    const rate = Number((f as { rate_inr: number } | null)?.rate_inr ?? 0)
    if (!rate) { setNoteMsg('Save today’s USD exchange rate in Accounts first.'); return }
    const { data: prior } = await supabase.from('invoices').select('id').eq('ff_shipment_id', shipmentDbId).eq('doc_kind', 'Debit Note').eq('party_id', partyId).ilike('notes', 'Rebate from%').is('deleted_at', null).neq('status', 'Cancelled')
    if ((prior as unknown[] | null)?.length && !window.confirm(`A rebate debit note to ${rebParty} already exists on this booking. Raise another?`)) return
    const { error } = await supabase.rpc('save_invoice', { p: {
      doc_type: 'debit_note', ff_shipment_id: shipmentDbId, party_id: partyId, invoice_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }),
      currency: 'USD', exchange_rate: rate, notes: `${rebHead}, from the booking rates`, against_invoice_id: null,
      lines: [{ item_id: null, particulars: rebHead, sac_code: null, narration: null, qty: 1, uom: 'NOS', rate: Math.round(calc.rebateUsd * 100) / 100, currency: 'USD', ex_rate: rate, discount: 0, discount_pct: 0, gst_rate: 0 }],
    } })
    setNoteMsg(error ? error.message : `Draft debit note for USD ${money(calc.rebateUsd)} created for ${rebParty}. Issue it from the Invoicing tab.`)
    if (!error) onNoteCreated?.()
  }

  // 2270: the incentive shows with the profit (Admin view) once the database has the column
  const incOn = hasIncentive && showProfit
  if (!mayView) return null
  if (loading) return card ? <BkCard title="Rates" tag={<AdminOnlyTag />}><Skel h={80} /></BkCard> : <Loading />
  const setTerms = async (v: 'Collect' | 'Prepaid') => {
    if (!shipmentDbId) return
    setBusy(true); setMsg('')
    const { error } = await supabase.from('ff_shipments').update({ mbl_freight_terms: v }).eq('id', shipmentDbId)
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setPrepaid(v === 'Prepaid'); setNoTerms(false); setTermsTapped(true); setMsg(`Freight terms: ${v}.`)
    void useDataStore.getState().refreshFfShipment(shipmentDbId)
  }
  // md-view 8: a wrong tap can be put right in the same place, so the two buttons stay with the chosen one marked
  const termsAsk = rks && (noTerms || ((simple || termsTapped) && mayEdit)) ? (
    <div className={`flex flex-wrap items-center gap-3 rounded-btn border px-3 py-2 text-[12px] ${noTerms ? 'border-warning/40 bg-chip-customs-bg text-chip-customs-fg' : 'border-line bg-card text-muted'}`} data-testid={noTerms ? 'terms-not-set' : 'terms-set'}>
      <p className="min-w-0 flex-1 basis-[14rem]"><b className="font-semibold">{noTerms ? 'Freight terms not set.' : `Freight terms: ${prepaid ? 'Prepaid' : 'Collect'}.`}</b> The profit and the agent's rebate depend on them.</p>
      {mayEdit && <span className="flex gap-2" role="radiogroup" aria-label="Freight terms">{(['Collect', 'Prepaid'] as const).map((v) => { const on = !noTerms && (v === 'Prepaid') === prepaid; return <button key={v} type="button" role="radio" aria-checked={on} disabled={busy} className={`h-10 rounded-btn border px-4 text-[13px] font-semibold disabled:opacity-60 ${on ? 'border-primary bg-primary text-white' : 'border-line bg-card text-heading hover:bg-surface-2'}`} onClick={() => { if (!on) void setTerms(v) }}>{v}</button> })}</span>}
    </div>
  ) : null
  // F84, F125: one side of a rate alone gives no profit, so it is said plainly (a reminder, never a block)
  const oneSided = rks ? rows.filter((r) => r.qty > 0 && (r.sell === null) !== (r.buy === null)) : []
  const oneSidedNote = oneSided.length ? (
    <p className="rounded-btn border border-warning/40 bg-chip-customs-bg px-3 py-2 text-[12px] text-chip-customs-fg" role="status" data-testid="one-sided-rate">
      {oneSided.map((r) => `${r.type}: ${r.sell === null ? 'Sell' : 'Buy'} is not entered`).join('. ')}. Until it is, Funds leave its freight out, and a Prepaid booking shows no profit.
    </p>
  ) : null
  // Admin only, never in what staff see: a sell below its costs is said before the rates are saved, and the save goes on
  const losing = showProfit ? rows.flatMap((r) => { const l = r.qty > 0 && r.buy !== null ? lossPerBox(r.sell, r.buy, incOn ? r.incentive : 0) : null; return l === null ? [] : [`${r.type}: sell is below buy by ${sym(r.currency)}${money(l)} a container, ${sym(r.currency)}${money(l * r.qty)} in all`] }) : []
  const lossNote = losing.length ? (
    <p className="rounded-btn border border-warning/40 bg-chip-customs-bg px-3 py-2 text-[12px] text-chip-customs-fg" role="status" data-testid="loss-note">{losing.join('. ')}. Check the figures before you save.</p>
  ) : null
  const typeRate = (type: string, k: 'sell' | 'buy' | 'paid' | 'rebate' | 'incentive', v: string) => {
    setMinus(Number(v) < 0 ? `${type}:${k}` : '')
    patch(type, { [k]: v === '' ? null : Math.max(0, +v) })
  }
  const oldNew = (r: Row) => {
    const mul = (q: number) => q * agentProfit(r.sell, r.buy, r.incentive)
    return { was: mul(r.savedQty ?? 0), now: mul(r.qty) }
  }

  if (card) {
    // 29 Dec (Siddharth): Payable to line and Rebate stand on every booking's card, on a prepaid one too (there they are kept, and not counted on the SOA)
    const shown = ([['sell', 'Sell'], ['buy', 'Buy'], ['paid', 'Payable to line'], ['rebate', reb.dir === 'to' || reb.partyId ? rebHead : 'Rebate'], ...(incOn ? [['incentive', 'Incentive']] : [])]) as ['sell' | 'buy' | 'paid' | 'rebate' | 'incentive', string][]
    const saved = rows.some((r) => r.savedQty !== null)
    const short = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
    // the total of one figure over all containers, per currency; "Not set" while no row has it
    const total = (k: 'sell' | 'buy' | 'paid' | 'rebate' | 'incentive') => ['USD', 'INR'].flatMap((cur) => {
      const has = rows.filter((r) => r.currency === cur && r[k] !== null)
      return has.length ? [`${sym(cur)}${short(has.reduce((a, r) => a + r.qty * (r[k] ?? 0), 0))}`] : []
    }).join(' + ')
    // Siddharth, 29 Dec: the total profit on the card too. Same figure as the full form; none while a sell or a buy is missing, so a half-entered rate never reads as profit
    const boxed = rows.filter((r) => r.qty > 0), anyRate = boxed.some((r) => r.sell !== null || r.buy !== null), whole = anyRate && boxed.every((r) => r.sell !== null && r.buy !== null)
    const profit = !anyRate ? 'Not set' : !whole ? 'Sell or buy missing' : calc.profitUsd === null ? 'No exchange rate' : null
    const stop = () => { setEditing(false); setMsg(''); void load() }
    return (
      <BkCard title="Rates" tag={<AdminOnlyTag />} action={mayEdit && saved && !editing ? <button type="button" className="bk-btn bk-btn-sm" onClick={() => { setMsg(''); setEditing(true) }} data-testid="rates-edit">Edit</button> : undefined}>
        <div className="space-y-3" data-testid="overview-rates">
          {rows.length === 0 ? <p className="bk-muted text-[13px]">No containers on this booking yet. Rates open here once they are added.</p>
            : editing ? (
              <form ref={form} className="scroll-my-6 space-y-3" autoComplete="off" onSubmit={(e) => { e.preventDefault(); if (dirty && !busy) void save() }}>
                {rows.map((r, i) => (
                  <section key={r.type} aria-label={`Rates for ${r.type}`} className={`space-y-2 ${i ? 'border-t pt-3' : ''}`} style={i ? { borderColor: 'var(--bk-row)' } : undefined}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[13px] font-semibold">{r.type} <span className="bk-muted font-normal">{r.qty} container{r.qty === 1 ? '' : 's'}, per unit</span></p>
                      <span className="w-24"><Select aria-label={`Currency for ${r.type}`} value={r.currency} onChange={(e) => patch(r.type, { currency: e.target.value as 'USD' | 'INR' })}><option>USD</option><option>INR</option></Select></span>
                    </div>
                    <div className="-my-1">
                    {shown.map(([k, label], n) => {
                      const off = k === 'buy' && calc.per[i].expectedBuy !== null
                      return (
                        <label key={k} className="keep-grid grid grid-cols-[minmax(0,1fr)_8rem] items-center cursor-text gap-x-2 py-1 text-[13px]">
                          <span className="min-w-0 break-words">{label}</span>
                          <TextInput type="number" inputMode="decimal" min={0} step="any" autoFocus={i === 0 && n === 0} aria-label={`${label} per ${r.type}`} className={`w-full text-right ${AMT[k]} ${off ? 'border-warn ring-1 ring-warn/60' : ''}`} value={r[k] ?? ''} onChange={(e) => patch(r.type, { [k]: e.target.value === '' ? null : Math.max(0, +e.target.value) })} />
                        </label>
                      )
                    })}
                    </div>
                    {/* 29 Dec: under all the boxes, so no box moves while somebody types (Seema could not click Rebate) */}
                    {shown.some(([k]) => k === 'buy') && calc.per[i].expectedBuy !== null && <p className="text-right text-[12px] font-semibold text-warn">Buy should be {money(calc.per[i].expectedBuy as number)} (Payable to line {reb.dir === 'to' ? '+' : '−'} Rebate)</p>}
                  </section>
                ))}
                <div className="flex gap-2">
                  <button type="submit" className="bk-btn bk-btn-primary flex-1 justify-center" disabled={!dirty || busy}>{busy ? 'Saving…' : 'Save'}</button>
                  <button type="button" className="bk-btn" disabled={busy} onClick={stop}>Cancel</button>
                </div>
              </form>
            ) : (
              <>
                <div className="bkt-pair keep-grid" data-testid="rates-totals">
                  {shown.map(([k, label]) => { const t = total(k); return <div key={k} className="min-w-0"><div className="k">{label}{k === 'rebate' && label !== 'Rebate' ? '' : ' total'}</div><div className={`v ${t ? AMT[k] : ''}`}>{t || <span className="bk-muted font-normal">Not set</span>}</div></div> })}
                  {showProfit && <div className="min-w-0"><div className="k">Total profit</div><div className={`v ${profit ? '' : profitTone(calc.profitUsd)}`} data-testid="rates-profit">{profit ? <span className="bk-muted font-normal">{profit}</span> : `${(calc.profitUsd ?? 0) < 0 ? '−' : ''}USD ${short(Math.abs(calc.profitUsd ?? 0))}`}</div></div>}
                </div>
                {saved && <p className="bk-muted text-[12px]">For {rows.filter((r) => r.qty > 0).map((r) => `${r.qty} × ${r.type}`).join(', ')}</p>}
                {mayEdit && !saved && <button type="button" className="bk-btn bk-btn-primary w-full justify-center" onClick={() => { setMsg(''); setEditing(true) }} data-testid="rates-edit">Enter rates</button>}
              </>
            )}
          {msg && <p className="bk-muted text-[12px]" role="status">{msg}</p>}
          {prepaid && rows.some((r) => (r.paid ?? 0) > 0 || (r.rebate ?? 0) > 0) && <p className="bk-muted text-[12px]" data-testid="rates-prepaid">Prepaid MBL: the rebate typed here does not go on the agent’s SOA.</p>}
          {!editing && termsAsk}
          {!editing && saved && oneSidedNote}
          {!editing && onMore && <button type="button" className="bk-link text-[13px] font-semibold" onClick={onMore} data-testid="rates-more">All rates and charges</button>}
        </div>
      </BkCard>
    )
  }

  if (simple) {
    const boxes = [['sell', 'Sell'], ['buy', 'Buy'], ...(incOn ? [['incentive', 'Incentive']] : [])] as ['sell' | 'buy' | 'incentive', string][]
    return (
      <div className="space-y-3" data-testid="simple-rates">
        {termsAsk}
        {oneSidedNote}
        {lossNote}
        {rows.length === 0 ? (
          <p className="rounded-btn border border-dashed border-line px-3 py-6 text-center text-sm text-muted">No containers on this booking yet. Rates open here for each container type once they are added.</p>
        ) : rows.map((r, i) => (
          <section key={r.type} className="rounded-card border border-line p-4" aria-label={`Rates for ${r.type}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[14px] font-semibold text-heading">{r.type} <span className="ml-1 text-[12px] font-normal text-muted">{r.qty} container{r.qty === 1 ? '' : 's'}</span></p>
              <label className="flex items-center gap-2 text-[12px] text-muted">Currency
                <Select disabled={!mayEdit} value={r.currency} onChange={(e) => patch(r.type, { currency: e.target.value as 'USD' | 'INR' })}><option>USD</option><option>INR</option></Select></label>
            </div>
            <div className={`grid grid-cols-1 gap-2.5 sm:gap-3 ${boxes.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              {boxes.map(([k, label]) => {
                const off = k === 'buy' && calc.per[i].expectedBuy !== null
                return (
                  <label key={k} className="block max-sm:grid max-sm:grid-cols-[6.5rem_minmax(0,1fr)] max-sm:items-center">
                    <span className="block text-[12px] text-muted max-sm:text-[13px] max-sm:leading-tight max-sm:text-heading sm:mb-1">{label} <span className="max-sm:block max-sm:text-[11px] max-sm:text-muted">per container</span></span>
                    <TextInput type="number" inputMode="decimal" min={0} step="any" className={`w-full text-right text-[15px] ${AMT[k]} ${off ? '!border-warning ring-1 ring-warning' : ''}`} disabled={!mayEdit}
                      value={r[k] ?? ''} onChange={(e) => typeRate(r.type, k, e.target.value)} />
                    {minus === `${r.type}:${k}` && MINUS}
                    {off && <span className="mt-1 block text-[11px] font-semibold text-warning max-sm:col-start-2 max-sm:text-right">Should be {money(calc.per[i].expectedBuy as number)} (Payable to line {reb.dir === 'to' ? '+' : '−'} Rebate)</span>}
                  </label>
                )
              })}
            </div>
          </section>
        ))}
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-card border border-line bg-surface-2/40 px-4 py-3 text-[13px] max-sm:flex-col max-sm:items-stretch" data-testid="simple-rates-total">
            <span className="font-semibold text-heading">Booking total</span>
            {calc.totals.map((t) => (
              <span key={t.cur} className="flex flex-wrap gap-x-4 gap-y-1 font-mono max-sm:flex-col">
                <span className="amt-sell max-sm:flex max-sm:justify-between"><span>Sell </span><span>{sym(t.cur)}{money(t.sell)}</span></span>
                <span className="amt-buy max-sm:flex max-sm:justify-between"><span>Buy </span><span>{sym(t.cur)}{money(t.buy)}</span></span>
                {incOn && <span className="amt-incentive max-sm:flex max-sm:justify-between"><span>Incentive </span><span>{sym(t.cur)}{money(t.inc)}</span></span>}
              </span>
            ))}
            {showProfit && calc.profitUsd !== null && rows.some((r) => r.sell && r.buy) && <span className="font-mono max-sm:flex max-sm:justify-between" data-testid="simple-rates-profit"><span>Profit </span><b className={profitTone(calc.profitUsd)}>USD {money(calc.profitUsd)}</b></span>}
          </div>
        )}
        {rows.length > 0 && mayEdit && (
          <div className="flex items-center justify-end gap-3 max-sm:flex-col-reverse max-sm:items-stretch max-sm:[&>button]:w-full max-sm:[&>button]:justify-center max-sm:[&>p]:text-center">
            {msg && <p className="text-[12px] text-muted" role="status">{msg}</p>}
            <Button disabled={!dirty || busy} why="Nothing has changed yet" className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving…' : 'Save rates'}</Button>
          </div>
        )}
      </div>
    )
  }

  return (
    <section className="space-y-3 rounded-card border border-line bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-heading">Rates per container type</p>
          <p className="text-[11px] text-muted">One row per container type on this booking. Types and quantities come from Container info. Rates are per unit, and none is required.</p>
          {prepaid && <p className="mt-1 text-[11px] text-muted"><span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-semibold">Prepaid</span> Only Sell and Buy count on a prepaid booking. Payable to line and the rebate are typed on the Rates card of the Overview and do not go on the SOA.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {mayEdit && prefillCandidates.length > 0 && <Button size="sm" variant="secondary" onClick={prefill}>Prefill buy from the agent’s agreement</Button>}
          <Button size="sm" variant="secondary" onClick={() => void showHistory()}>{hist ? 'Hide history' : 'History'}</Button>
          {mayEdit && <Button size="sm" disabled={!dirty || busy} className="disabled:opacity-50" onClick={() => void save()}>{busy ? 'Saving…' : 'Save agent rates'}</Button>}
        </div>
      </div>

      {termsAsk}
      {oneSidedNote}
      {lossNote}

      {/* M6 41/73/80 (SQL 0803): with no container rows yet, the types and quantities come from the booked count and size */}
      {ctx?.types_from === 'booked_count' && rows.length > 0 && (
        <p className="mb-2 text-xs text-muted">No container rows yet, so the quantities are the booked count and size. They follow the container rows once those are added.</p>
      )}
      {rows.length === 0 ? (
        <p className="rounded-btn border border-dashed border-line px-3 py-4 text-center text-sm text-muted">No containers on this booking yet. Add them in Container info and a row appears here for each type.</p>
      ) : (
        <>
        {/* F176: on a phone every admin gets one block per container type, as in Capt. Khurana's form, with the payable, rebate and incentive too */}
        {rks && (
          <div className="space-y-3 md:hidden" data-testid="rates-stacked">
            {rows.map((r, i) => (
              <section key={r.type} className="rounded-card border border-line p-3" aria-label={`Rates for ${r.type}`}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[14px] font-semibold text-heading">{r.type} <span className="ml-1 text-[13px] font-normal text-muted">{r.qty} container{r.qty === 1 ? '' : 's'}</span></p>
                  <span className="w-24"><Select aria-label={`Currency for ${r.type}`} disabled={!mayEdit} value={r.currency} onChange={(e) => patch(r.type, { currency: e.target.value as 'USD' | 'INR' })}><option>USD</option><option>INR</option></Select></span>
                </div>
                <div className="space-y-2">
                  {([['sell', 'Sell'], ['buy', 'Buy'], ...(prepaid ? [] : [['paid', 'Payable to line'], ['rebate', rebHead]]), ...(incOn ? [['incentive', 'Incentive']] : [])] as ['sell' | 'buy' | 'paid' | 'rebate' | 'incentive', string][]).map(([k, label]) => {
                    const off = k === 'buy' && calc.per[i].expectedBuy !== null
                    return (
                      <label key={k} className="keep-grid grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-2 text-[13px] text-heading">
                        <span className="min-w-0 break-words">{label} <span className="text-muted">/ unit</span></span>
                        <TextInput type="number" inputMode="decimal" min={0} step="any" className={`w-full text-right ${AMT[k]} ${off ? 'border-warn ring-1 ring-warn/60' : ''}`} disabled={!mayEdit} value={r[k] ?? ''} onChange={(e) => typeRate(r.type, k, e.target.value)} />
                        {minus === `${r.type}:${k}` && MINUS}
                        {off && <span className="col-span-2 text-right text-[13px] font-semibold text-warn">Should be {money(calc.per[i].expectedBuy as number)}</span>}
                      </label>
                    )
                  })}
                </div>
                {showProfit && <p className="mt-2 flex justify-between border-t border-line pt-2 text-[13px]"><span className="text-muted">Profit, all containers</span><b className={`font-mono ${profitTone(calc.per[i].profitUsd)}`}>{calc.per[i].profitUsd === null ? 'no exchange rate' : `USD ${money(calc.per[i].profitUsd as number)}`}</b></p>}
              </section>
            ))}
            {rows.length > 1 && showProfit && <p className="flex justify-between px-3 text-[13px] font-semibold"><span>Total profit</span><span className={`font-mono ${profitTone(calc.profitUsd)}`}>{calc.profitUsd === null ? 'no exchange rate' : `USD ${money(calc.profitUsd)}`}</span></p>}
          </div>
        )}
        <div className={`overflow-x-auto rounded-card border border-line ${rks ? 'max-md:hidden' : ''}`}>
          <table className="w-full text-left text-sm [&_td_input]:min-w-[5.25rem] [&_td_input]:[appearance:textfield] [&_input::-webkit-inner-spin-button]:appearance-none [&_td_input]:!px-2 [&_td_select]:min-w-[5.25rem] max-[1500px]:[&_td]:!px-2 max-[1500px]:[&_th]:!px-2" data-testid="rates-table">{/* the whole figure stays readable on a laptop; the table moves sideways instead */}
            <thead>
              <tr className="border-b border-line bg-surface-2/60 text-[11px] uppercase tracking-wide text-muted">
                <th className="px-3 py-2 font-medium">Container type</th>
                <th className="px-3 py-2 font-medium">Qty</th>
                <th className="px-3 py-2 font-medium">Currency</th>
                <th className="px-3 py-2 text-right font-medium">Sell / unit</th>
                <th className="px-3 py-2 text-right font-medium" title={prepaid ? undefined : `Should be Payable to line ${reb.dir === 'to' ? '+' : '−'} Rebate`}>Buy / unit</th>
                {!prepaid && <th className="px-3 py-2 text-right font-medium">Payable to line / unit</th>}
                {!prepaid && <th className="px-3 py-2 text-right font-medium">{rebHead} / unit</th>}
                {incOn && <th className="px-3 py-2 text-right font-medium">Incentive / unit</th>}
                <th className="px-3 py-2 text-right font-medium">Sell total</th>
                <th className="px-3 py-2 text-right font-medium">Buy total</th>
                {!prepaid && <th className="px-3 py-2 text-right font-medium">Payable to line total</th>}
                {!prepaid && <th className="px-3 py-2 text-right font-medium">{rebHead} total</th>}
                {incOn && <th className="px-3 py-2 text-right font-medium">Incentive total</th>}
                {showProfit && <th className="px-3 py-2 text-right font-medium">Profit (USD)</th>}
                <th className="px-3 py-2 font-medium">GST</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.type} className="border-b border-line last:border-0">
                  <td className="px-3 py-2 text-[13px] text-heading">{r.type}{r.checkSplit && <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 text-[10px] font-semibold text-warn" title="This figure came from one total split by container count. Check it, then save to clear the flag.">check split</span>}</td>
                  <td className="px-3 py-2 font-mono text-[13px]">{r.qty}</td>
                  <td className="px-3 py-2"><Select disabled={!mayEdit} value={r.currency} onChange={(e) => patch(r.type, { currency: e.target.value as 'USD' | 'INR' })}><option>USD</option><option>INR</option></Select></td>
                  {([...(prepaid ? (['sell', 'buy'] as const) : (['sell', 'buy', 'paid', 'rebate'] as const)), ...(incOn ? (['incentive'] as const) : [])]).map((k) => {
                    const off = k === 'buy' && calc.per[i].expectedBuy !== null
                    return (
                      <td key={k} className="px-3 py-2 text-right">
                        <TextInput type="number" min={0} className={`max-w-[7rem] text-right ${AMT[k]} ${off ? 'border-warn ring-1 ring-warn/60' : ''}`} disabled={!mayEdit} value={r[k] ?? ''} onChange={(e) => typeRate(r.type, k, e.target.value)} />
                        {minus === `${r.type}:${k}` && MINUS}
                        {off && <p className="mt-1 whitespace-nowrap text-[10px] font-semibold text-warn" title={`Buy should be Payable to line ${reb.dir === 'to' ? '+' : '−'} Rebate`}>Should be {money(calc.per[i].expectedBuy as number)}</p>}
                      </td>
                    )
                  })}
                  <td className="px-3 py-2 text-right font-mono text-[13px] amt-sell">{sym(r.currency)}{money(calc.per[i].sell)}</td>
                  <td className="px-3 py-2 text-right font-mono text-[13px] amt-buy">{sym(r.currency)}{money(calc.per[i].buy)}</td>
                  {!prepaid && <td className="px-3 py-2 text-right font-mono text-[13px] amt-line">{sym(r.currency)}{money(calc.per[i].paid)}</td>}
                  {!prepaid && <td className="px-3 py-2 text-right font-mono text-[13px] amt-rebate">{sym(r.currency)}{money(calc.per[i].reb)}</td>}
                  {incOn && <td className="px-3 py-2 text-right font-mono text-[13px] amt-incentive">{sym(r.currency)}{money(calc.per[i].inc)}</td>}
                  {showProfit && <td className={`px-3 py-2 text-right font-mono text-[13px] ${profitTone(calc.per[i].profitUsd)}`}>{calc.per[i].profitUsd === null ? 'no rate' : <RollFigure value={money(calc.per[i].profitUsd as number)} />}</td>}
                  <td className="px-3 py-2 text-[11px] text-muted">{r.currency === 'INR' ? 'on this line' : 'none (USD)'}</td>
                </tr>
              ))}
              <tr className="border-t border-line bg-surface-2/40 text-[13px] font-semibold">
                {/* RKS motion 42: the totals roll to the new figure when a line changes */}
                <td className="px-3 py-2">Total</td>
                <td className="px-3 py-2 font-mono">{rows.reduce((a, r) => a + r.qty, 0)}</td>
                <td colSpan={(prepaid ? 3 : 5) + (incOn ? 1 : 0)} />
                <td className="px-3 py-2 text-right font-mono amt-sell">{calc.totals.map((t) => <div key={t.cur}><RollFigure value={`${sym(t.cur)}${money(t.sell)}`} /></div>)}</td>
                <td className="px-3 py-2 text-right font-mono amt-buy">{calc.totals.map((t) => <div key={t.cur}><RollFigure value={`${sym(t.cur)}${money(t.buy)}`} /></div>)}</td>
                {!prepaid && <td className="px-3 py-2 text-right font-mono amt-line">{calc.totals.map((t) => <div key={t.cur}><RollFigure value={`${sym(t.cur)}${money(t.paid)}`} /></div>)}</td>}
                {!prepaid && <td className="px-3 py-2 text-right font-mono amt-rebate">{calc.totals.map((t) => <div key={t.cur}><RollFigure value={`${sym(t.cur)}${money(t.reb)}`} /></div>)}</td>}
                {incOn && <td className="px-3 py-2 text-right font-mono amt-incentive">{calc.totals.map((t) => <div key={t.cur}><RollFigure value={`${sym(t.cur)}${money(t.inc)}`} /></div>)}</td>}
                {showProfit && <td className={`px-3 py-2 text-right font-mono ${profitTone(calc.profitUsd)}`}>{calc.profitUsd === null ? 'no rate' : <RollFigure value={money(calc.profitUsd)} />}</td>}
                <td />
              </tr>
            </tbody>
          </table>
        </div>
        </>
      )}

      {showProfit && rows.length > 0 && (
        <p className="text-[11px] text-muted">
          Profit = Sell − Buy{incOn ? ' − Incentive' : ''}, always in USD.{incOn ? ' The incentive is per container, in the row’s currency.' : ''}{' '}
          {!prepaid && <>Buy should equal Payable to line {reb.dir === 'to' ? '+' : '−'} Rebate; a row where it does not is marked.{' '}</>}
          {calc.hasInr
            ? fx
              ? <>INR lines are converted at ₹{money(fx)} per USD, the company's rate of {fmtDate(ctx?.fx_date)}{ctx?.fx_exact ? '' : ' (nearest saved day; none was saved for the booking request date)'}, used for the request date {fmtDate(ctx?.request_date)}.</>
              : <span className="text-er">No USD rate is saved in Accounts, so profit on INR lines cannot be shown yet.</span>
            : <>No INR lines, so no conversion. Request date {fmtDate(ctx?.request_date)}.</>}
        </p>
      )}

      {calc.mismatch.length > 0 && (
        <p className="rounded-btn border border-warn/40 bg-warn/10 px-3 py-2 text-[12px] font-medium text-heading">
          Buy does not match Payable to line {reb.dir === 'to' ? '+' : '−'} Rebate for {calc.mismatch.join('; ')}. Check the figures; the rates still save as typed.
        </p>
      )}
      {calc.missing.length > 0 && (
        <p className="text-[11px] text-muted">Not filled yet: {calc.missing.join(', ')}. Blanks count as 0 and the rates still save.</p>
      )}

      {changed.length > 0 && (
        <div className="rounded-btn border border-warn/40 bg-warn/10 px-3 py-2 text-[12px] text-heading">
          <p className="font-semibold">Containers changed since these rates were saved</p>
          {changed.map((r) => { const o = oldNew(r); return <p key={r.type}>{r.type}: {r.savedQty} → {r.qty} containers. Profit for this type was <span className={profitTone(o.was)}>{sym(r.currency)}{money(o.was)}</span>, now <span className={profitTone(o.now)}>{sym(r.currency)}{money(o.now)}</span>.</p> })}
          {mayEdit && <p className="text-muted">Press Save agent rates to accept the new totals.</p>}
        </div>
      )}

      {/* F16 (25 Dec): on RKS the rebate is billed from the agent's SOA, where only Admins see it. A debit note made here would be in the invoice list staff read. */}
      {rks && calc.rebateUsd > 0 && !dirty && mayEdit && reb.dir === 'from' && (!reb.partyId || reb.partyId === agentParty.id) && agentId && (
        <p className="border-t border-line pt-2 text-[12px] text-muted">This rebate (USD {money(calc.rebateUsd)}) goes to {rebParty} with the month's SOA. <Link className="font-semibold text-link hover:underline" to={ctx?.request_date ? `/soa/${agentId}/${ctx.request_date.slice(0, 7)}` : `/soa?party=${agentId}`}>Open the SOA</Link></p>
      )}
      {rks && !noTerms && calc.rebateUsd > 0 && !dirty && mayEdit && reb.dir === 'from' && !!reb.partyId && reb.partyId !== agentParty.id && (
        <p className="border-t border-line pt-2 text-[12px] text-muted">This rebate is from {rebParty}, not from this booking's agent, so it is not on the agent's SOA and the ERP does not bill it. It shows on our copy only.</p>
      )}
      {!rks && calc.rebateUsd > 0 && !dirty && mayEdit && reb.dir === 'from' && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
          <Button size="sm" variant="secondary" onClick={() => void raiseRebateNote()}>Raise rebate debit note to {rebParty} (USD {money(calc.rebateUsd)})</Button>
          {noteMsg && <p className="text-[11px] text-heading">{noteMsg}</p>}
        </div>
      )}
      {msg && <p className="text-xs text-muted">{msg}</p>}

      {hist && (
        <div className="rounded-card border border-line">
          <p className="border-b border-line px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted">History of agent rates (Admin only)</p>
          {hist.length === 0 ? <p className="px-3 py-3 text-xs text-muted">No changes yet.</p> : (
            <ul className="max-h-60 divide-y divide-line overflow-y-auto text-xs">
              {hist.map((h) => <li key={h.id} className="px-3 py-1.5"><span className="text-muted">{fmtDateTime(h.changed_at)}</span> · {h.container_type} · <b>{h.field}</b>{h.old_value !== null ? <>: {h.old_value} → {h.new_value ?? '—'}</> : h.new_value ? <>: {h.new_value}</> : null}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
