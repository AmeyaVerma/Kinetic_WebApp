import { fmtDate, fmtDateTime } from '../../lib/dates'
import { KeptSell } from '../quick/QuickParts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'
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
import { agentProfit, agentRebate, bookingRebate, finalSell, isPrepaidTerms, loadPartyNames, oceanOf, payableToLine, rebateHead, rebateLabel, type RebateDir } from '../../lib/agentRates'
import { profitTone } from '../../lib/profitTone'
import { fig, freightProfit, LockAsk, RateBoxes, RateFoot, unitOf, type RateBoxKey } from '../rates/RateBoxes'
import { loadRateParts, NO_PARTS, saveRateParts, type RateParts, lockedBy, splitLocked } from '../../lib/rateParts'

/**
 * The Rates card (R2, spec section 10; January changes 1 to 3, 6 and 20 of 2 Jan 2027). Admins only: ff_agent_rates is returned to nobody else, and this renders
 * nothing for them. One block per container type on the booking; types and quantities come from Container info. Ocean freight, incentive and rebate are typed;
 * the buy is typed once and then locked for everyone, by the database; final sell, payable to line (buy + rebate) and freight profit are worked out.
 * `card` is the Overview and the MD's booking, `simple` the Rates window of the MD's list, neither the Rates tab: the same boxes and the same save in all three.
 * Profit is always in USD: an INR line is converted at the company's rate of the booking request date. Nothing is required; a blank counts as 0.
 * The rebate has a direction and a party (SQL 1975); on a Prepaid booking it does not go on the agent's SOA.
 */
interface Ctx { request_date: string; fx_rate: number | null; fx_date: string | null; fx_exact: boolean | null; types: { type: string; qty: number }[]; version: string | null; types_from?: 'containers' | 'booked_count' }
interface Row { /** the Tax Invoice issued with this final sell (SQL 4099) */ sellLock: string | null; type: string; qty: number; currency: 'USD' | 'INR'; ocean: number | null; /** ocean freight + incentive */ sell: number | null; buy: number | null; /** saved already: nobody changes it */ locked: boolean; buyBy: string | null; /** buy + rebate */ paid: number | null; rebate: number | null; incentive: number | null; savedQty: number | null; checkSplit: boolean }
interface DbRow { container_type: string; currency: 'USD' | 'INR'; sell_rate: number; buy_rate: number; rebate_rate: number; saved_qty: number; check_split: boolean; rebate_direction: string | null; rebate_party_id: string | null; incentive_rate: number; buy_by_name: string | null }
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
  const [msg, setMsg] = useState(''), [failed, setFailed] = useState(false)
  const [hist, setHist] = useState<Audit[] | null>(null)
  const [asking, setAsking] = useState(false) // the buy is repeated before it is saved and locked
  const [parts, setParts] = useState<RateParts>(NO_PARTS), [anc, setAnc] = useState<number | null>(null), [partsBusy, setPartsBusy] = useState(0)
  const [noteMsg, setNoteMsg] = useState('')
  const [agreed, setAgreed] = useState<{ size: string | null; direction: string | null; rate: number; currency: string; charge: string }[]>([])
  const [prepaid, setPrepaid] = useState(false)
  // F126 (25 Dec): with no MBL freight terms, whether the rebate counts is not known, so the screen says so and asks for them (a reminder, never a block)
  const [noTerms, setNoTerms] = useState(false)
  const [termsTapped, setTermsTapped] = useState(false)
  const rks = useFfKind() === 'rks'
  // 1975: one rebate direction and party for the booking (null party on From = the agent)
  const [reb, setReb] = useState<{ dir: RebateDir; partyId: string | null; partyName: string }>({ dir: 'from', partyId: null, partyName: '' })
  const [rebBase, setRebBase] = useState('')
  const [agentParty, setAgentParty] = useState<{ id: string | null; name: string }>({ id: null, name: '' })

  const load = useCallback(async () => {
    if (!shipmentDbId || !mayView) { setLoading(false); return }
    const { data: c } = await supabase.rpc('agent_rates_context', { p_ship: shipmentDbId })
    const cx = c as Ctx | null
    const [{ data: r, error }, { data: sh }, more] = await Promise.all([
      supabase.from('ff_agent_rates').select('container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty, check_split, rebate_direction, rebate_party_id, incentive_rate, buy_by_name').eq('ff_shipment_id', shipmentDbId),
      supabase.from('ff_shipments').select('mbl_freight_terms, freight_terms').eq('id', shipmentDbId).maybeSingle(),
      loadRateParts({ ff: shipmentDbId }),
    ])
    if (error) setMsg(`The rates could not be read. ${error.message}`) // never shown as a booking without rates
    setFailed(!!error); setParts(more); setAnc(more.ancillary); setAsking(false)
    const dbRows = (r as DbRow[] | null) ?? []
    const br = bookingRebate(dbRows)
    const names = await loadPartyNames([br.partyId])
    const rb = { dir: br.dir, partyId: br.partyId, partyName: br.partyId ? names.get(br.partyId) ?? '' : '' }
    setReb(rb); setRebBase(JSON.stringify([rb.dir, rb.partyId]))
    const terms = sh as { mbl_freight_terms: string | null; freight_terms: string | null } | null, pre = isPrepaidTerms(terms?.mbl_freight_terms, terms?.freight_terms)
    setPrepaid(pre)
    setNoTerms(!!terms && !(terms.mbl_freight_terms ?? '').trim() && !(terms.freight_terms ?? '').trim())
    const qty = new Map((cx?.types ?? []).map((t) => [t.type, t.qty]))
    const byType = new Map(dbRows.map((d) => [d.container_type, d]))
    const types = [...new Set([...qty.keys(), ...dbRows.map((d) => d.container_type)])].sort()
    const built: Row[] = types.map((t) => {
      const d = byType.get(t)
      return { sellLock: lockedBy(more.locks, d?.currency ?? 'USD', Number(d?.sell_rate ?? 0)), type: t, qty: qty.get(t) ?? 0, currency: d?.currency ?? 'USD', ocean: oceanOf(Number(d?.sell_rate ?? 0), Number(d?.incentive_rate ?? 0)), sell: blank0(d?.sell_rate), buy: blank0(d?.buy_rate), locked: Number(d?.buy_rate ?? 0) > 0, buyBy: d?.buy_by_name?.trim().split(/\s+/)[0] ?? null, paid: payableToLine(d?.buy_rate, d?.rebate_rate), rebate: blank0(d?.rebate_rate), incentive: blank0(d?.incentive_rate), savedQty: d ? d.saved_qty : null, checkSplit: !!d?.check_split }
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
  const ratesDirty = JSON.stringify(rows.map(core)) !== base || JSON.stringify([reb.dir, reb.partyId]) !== rebBase, ancDirty = parts.on && anc !== parts.ancillary
  const dirty = ratesDirty || ancDirty
  useEffect(() => { onDirty?.(dirty) }, [dirty, onDirty])
  // the card and the full form can stand on one page: a save in one is read by the other, unless figures are being typed there
  const typing = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { typing.current = dirty }, [dirty])
  useEffect(() => {
    const again = () => { if (!typing.current) void load() }
    window.addEventListener('rks-rates-saved', again)
    return () => window.removeEventListener('rks-rates-saved', again)
  }, [load])
  // who the rebate is with, by name: the picked party, else the agent on a From rebate
  const rebParty = reb.partyName || (reb.dir === 'from' ? agentParty.name || agentName || 'agent' : '')
  const rebHead = rebateHead(reb.dir, reb.partyId, rebParty)
  const fx = ctx?.fx_rate ? Number(ctx.fx_rate) : null
  // the final sell and the payable follow what is typed
  const patch = (type: string, p: Partial<Row>) => setRows(rows.map((x) => { if (x.type !== type) return x; const r = { ...x, ...p, ...(x.sellLock && x.sell && 'incentive' in p ? splitLocked(x.sell, p.incentive ?? null) : {}) }; return { ...r, sell: finalSell(r.ocean, r.incentive), paid: payableToLine(r.buy, r.rebate) } }))

  const calc = useMemo(() => {
    const per = rows.map((r) => {
      const unitRebate = agentRebate(r.rebate, prepaid)
      const sell = r.qty * (r.sell ?? 0), buy = r.qty * (r.buy ?? 0), paid = r.qty * (r.paid ?? 0), reb = r.qty * (r.rebate ?? 0), inc = r.qty * (r.incentive ?? 0)
      const profit = agentProfit(sell, buy, inc)
      return { unitRebate, sell, buy, paid, reb, inc, profit, profitUsd: toUsd(profit, r.currency, fx) }
    })
    const hasInr = rows.some((r, i) => r.currency === 'INR' && (per[i].sell || per[i].buy || per[i].paid || per[i].inc))
    const usdOk = per.every((p) => p.profitUsd !== null)
    const sum = (k: 'sell' | 'buy' | 'paid' | 'reb' | 'inc', cur: string) => rows.reduce((a, r, i) => a + (r.currency === cur ? per[i][k] : 0), 0)
    // quiet hints, never a block: what is still blank on a type that has containers
    const missing = rows.filter((r) => r.qty > 0).flatMap((r) => [
      ...(r.ocean === null ? [`${r.type}: Ocean freight`] : []),
      ...(r.buy === null ? [`${r.type}: Buy`] : []),
    ])
    return {
      per, hasInr, missing,
      totals: ['USD', 'INR'].map((cur) => ({ cur, sell: sum('sell', cur), buy: sum('buy', cur), paid: sum('paid', cur), reb: sum('reb', cur), inc: sum('inc', cur), n: rows.filter((r) => r.currency === cur).length })).filter((t) => t.n > 0),
      profitUsd: usdOk ? per.reduce((a, p) => a + (p.profitUsd ?? 0), 0) : null,
      rebateUsd: rows.reduce((a, r, i) => a + (toUsd(r.qty * per[i].unitRebate, r.currency, fx) ?? 0), 0),
    }
  }, [rows, fx, prepaid])

  // changed container counts since the rates were saved: old and new totals
  const changed = rows.filter((r) => r.savedQty !== null && r.savedQty !== r.qty)

  // a buy that is saved now for the first time: the card repeats it before it locks
  const newBuys = rows.filter((r) => !r.locked && r.buy).map((r) => ({ type: r.type, cur: r.currency, buy: r.buy! }))
  const save = async () => {
    if (!shipmentDbId || busy || !dirty) return
    if (newBuys.length && !asking) { setMsg(''); setAsking(true); return }
    setBusy(true); setMsg('')
    const bad = (ratesDirty ? (await supabase.rpc('save_agent_rates', { p_ship: shipmentDbId, p_rows: rows.filter((r) => r.qty > 0 || r.savedQty !== null).map((r) => ({
      container_type: r.type, currency: r.currency, sell_rate: r.sell ?? 0, buy_rate: r.buy ?? 0, rebate_rate: Math.max(r.rebate ?? 0, 0), incentive_rate: Math.max(r.incentive ?? 0, 0),
      // 1975: the booking's rebate direction and party on every row (blank party on From = the agent)
      rebate_direction: reb.dir, rebate_party_id: reb.partyId,
    })), p_expected: ctx?.version ?? null })).error?.message : null)
      ?? (ancDirty ? await saveRateParts({ ff: shipmentDbId }, { ancillary: anc, ancillaryCur: parts.ancillaryCur }) : null)
    setBusy(false); setAsking(false)
    if (bad) { setMsg(`Not saved. ${bad}`); return }
    setHist(null)
    await load()
    setMsg('Rates saved.')
    typing.current = false
    window.dispatchEvent(new Event('rks-rates-saved')) // the other rates card on the page reads them again
  }
  // the foot changed the paid mark only: what is being typed stays
  const again = async () => { if (!shipmentDbId) return; setPartsBusy((n) => n + 1); const p = await loadRateParts({ ff: shipmentDbId }); setParts(p); setPartsBusy((n) => n - 1) }
  const stop = () => { setAsking(false); setMsg(''); void load() }

  const prefillCandidates = useMemo(() => rows.filter((r) => !r.sell && !r.buy && !r.rebate && !r.incentive).map((r) => {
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
      currency: 'USD', exchange_rate: rate, notes: `${rebateLabel(reb.dir, rebParty)}, from the booking rates`, against_invoice_id: null,
      lines: [{ item_id: null, particulars: rebateLabel(reb.dir, rebParty), sac_code: null, narration: null, qty: 1, uom: 'NOS', rate: Math.round(calc.rebateUsd * 100) / 100, currency: 'USD', ex_rate: rate, discount: 0, discount_pct: 0, gst_rate: 0 }],
    } })
    setNoteMsg(error ? error.message : `Draft debit note for USD ${money(calc.rebateUsd)} created for ${rebParty}. Issue it from the Invoicing tab.`)
    if (!error) onNoteCreated?.()
  }

  if (!mayView) return null
  if (loading) return card ? <BkCard title="Rates card" tag={<AdminOnlyTag />}><Skel h={80} /></BkCard> : <Loading />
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
  const losing = showProfit ? rows.flatMap((r) => { const l = r.qty > 0 && r.buy !== null ? lossPerBox(r.sell, r.buy, r.incentive) : null; return l === null ? [] : [`${r.type}: sell is below buy by ${sym(r.currency)}${money(l)} a container, ${sym(r.currency)}${money(l * r.qty)} in all`] }) : []
  const lossNote = losing.length ? (
    <p className="rounded-btn border border-warning/40 bg-chip-customs-bg px-3 py-2 text-[12px] text-chip-customs-fg" role="status" data-testid="loss-note">{losing.join('. ')}. Check the figures before you save.</p>
  ) : null
  const type = (t: string, k: RateBoxKey, v: number | null) => { setAsking(false); setMsg(''); if (k === 'ancillary') setAnc(v); else patch(t, { [k]: v }) }
  const oldNew = (r: Row) => {
    const mul = (q: number) => q * agentProfit(r.sell, r.buy, r.incentive)
    return { was: mul(r.savedQty ?? 0), now: mul(r.qty) }
  }

  const shownRows = rows.filter((r) => r.qty > 0 || r.savedQty !== null), saved = rows.some((r) => r.savedQty !== null)
  const units = [...new Set(shownRows.map((r) => `${r.currency} per ${unitOf(r.type)}`))].join(', ')
  // the booking's totals over all containers; no profit while an ocean freight or a buy is missing, so a half-entered rate never reads as profit
  const withBoxes = rows.filter((r) => r.qty > 0), whole = withBoxes.length > 0 && withBoxes.every((r) => freightProfit(r) !== null)
  const totals = saved && calc.totals.some((t) => t.sell || t.buy) && (
    <div className="border-t pt-3" style={{ borderColor: 'var(--bk-row)' }} data-testid="rates-totals">
      <p className="bk-muted mb-1.5 text-[12px]">Total for {withBoxes.map((r) => `${r.qty} × ${r.type}`).join(', ')}{dirty && ', as typed'}</p>
      <dl className="rc"><div className="rc-grid">
        {([['Final sell', 'sell', AMT.sell], ['Buy', 'buy', AMT.buy], ['Payable to line', 'paid', AMT.paid], ['Rebate', 'reb', AMT.rebate]] as const).map(([label, k, tone]) => {
          const t = calc.totals.filter((x) => x[k] > 0).map((x) => `${sym(x.cur)}${fig(x[k])}`).join(' + ')
          return <div key={k} className="min-w-0"><dt className="bk-muted text-[12px]">{label}</dt><dd className={`text-[14px] font-semibold ${t ? tone : ''}`}>{t || '—'}</dd></div>
        })}
      </div></dl>
      {showProfit && <p className="mt-2 text-[13px]" data-testid="rates-profit">Freight profit <b className={whole ? profitTone(calc.profitUsd) : 'font-normal'}>{!whole ? 'not known until the ocean freight and the buy are in' : calc.profitUsd === null ? 'no exchange rate' : `${calc.profitUsd < 0 ? '−' : ''}USD ${fig(Math.abs(calc.profitUsd))}`}</b></p>}
    </div>
  )
  const main = rows.length === 0 ? (
    <p className="rounded-btn border border-dashed border-line px-3 py-4 text-center text-[13px] text-muted">{failed ? 'The rates could not be read. Reload the page.' : 'No containers on this booking yet. Rates open here for each container type once they are added.'}</p>
  ) : (
    <form ref={form} className="space-y-4" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void save() }}>
      {shownRows.map((r, i) => (
        <section key={r.type} aria-label={`Rates for ${r.type}`} className={i ? 'border-t pt-3' : ''} style={i ? { borderColor: 'var(--bk-row)' } : undefined}>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-[13px] font-semibold">{r.qty} × {r.type}{r.checkSplit && <span className="bk-amber ml-2 text-[12px]" title="This figure came from one total split by container count. Check it, then save.">check split</span>}</p>
            {r.locked || r.sellLock || !mayEdit ? <span className="bk-muted text-[12px]">{r.currency}</span> : <span className="w-24"><Select aria-label={`Currency for ${r.type}`} value={r.currency} onChange={(e) => { setAsking(false); patch(r.type, { currency: e.target.value as 'USD' | 'INR' }) }}><option>USD</option><option>INR</option></Select></span>}
          </div>
          <RateBoxes type={r.type} qty={r.qty} currency={r.currency} f={r} buyLocked={r.locked} buyBy={r.buyBy} sellLock={r.sellLock} mayEdit={mayEdit && !busy} incentivePaid={!!parts.paid}
            rebateHint={rebHead !== 'Rebate' ? rebHead : prepaid ? 'Agent’s credit. Prepaid: not on the agent SOA' : undefined}
            ancillary={i === 0 && parts.on ? { value: anc, cur: parts.ancillaryCur } : undefined} onType={(k, v) => type(r.type, k, v)} />
        </section>
      ))}
      {lossNote}
      {asking && newBuys.length > 0 ? <LockAsk buys={newBuys} busy={busy} onYes={() => void save()} onNo={() => setAsking(false)} />
        : dirty && mayEdit && (
          <div className="flex gap-2">
            <button type="submit" className="bk-btn bk-btn-primary min-w-[7rem] justify-center" disabled={busy} data-testid="rates-save">{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className="bk-btn" disabled={busy} onClick={stop}>Cancel</button>
          </div>
        )}
      {msg && <p className={`text-[12px] ${/^Not saved|could not/.test(msg) ? 'text-er' : 'bk-muted'}`} role="status">{msg}</p>}
      <RateFoot id={{ ff: shipmentDbId! }} parts={parts} mayEdit={mayEdit && !dirty && !partsBusy} onChanged={() => void again()}
        incentive={['USD', 'INR'].map((cur) => ({ cur, n: rows.reduce((a, r) => a + (r.currency === cur && r.savedQty !== null ? r.qty * (r.incentive ?? 0) : 0), 0) })).filter((x) => x.n > 0)}
        onRaise={() => form.current?.querySelector<HTMLInputElement>('input[data-rate=rebate]')?.focus()} />
      {totals}
    </form>
  )

  const body = <>{showProfit && shipmentDbId && <KeptSell id={shipmentDbId} key={base} />}{main}</>

  if (card) return (
    <BkCard title={<>Rates card <span className="bk-muted ml-1 text-[12px] font-normal">{units}</span></>} tag={<AdminOnlyTag />}>
      <div className="space-y-3" data-testid="overview-rates">
        {body}
        {termsAsk}
        {saved && oneSidedNote}
        {onMore && <button type="button" className="bk-link text-[13px] font-semibold" onClick={onMore} data-testid="rates-more">All rates and charges</button>}
      </div>
    </BkCard>
  )
  if (simple) return <div className="bk-colours space-y-3" data-testid="simple-rates">{termsAsk}{oneSidedNote}{body}</div>

  return (
    <section className="bk-colours space-y-3 rounded-card border border-line bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-heading">Rates card <span className="ml-1 text-[12px] font-normal text-muted">{units}</span></p>
        <div className="flex flex-wrap gap-2">
          {mayEdit && prefillCandidates.length > 0 && <Button size="sm" variant="secondary" onClick={prefill}>Prefill buy from the agent’s agreement</Button>}
          <Button size="sm" variant="secondary" onClick={() => void showHistory()}>{hist ? 'Hide history' : 'History'}</Button>
        </div>
      </div>
      {termsAsk}
      {oneSidedNote}
      {/* M6 41/73/80 (SQL 0803): with no container rows yet, the types and quantities come from the booked count and size */}
      {ctx?.types_from === 'booked_count' && rows.length > 0 && <p className="text-xs text-muted">No container rows yet, so the quantities are the booked count and size. They follow the container rows once those are added.</p>}
      {body}
      {showProfit && calc.hasInr && (
        <p className="text-[11px] text-muted">{fx
          ? <>INR lines are converted at ₹{money(fx)} per USD, the company's rate of {fmtDate(ctx?.fx_date)}{ctx?.fx_exact ? '' : ' (nearest saved day; none was saved for the booking request date)'}, used for the request date {fmtDate(ctx?.request_date)}.</>
          : <span className="text-er">No USD rate is saved in Accounts, so profit on INR lines cannot be shown yet.</span>}</p>
      )}
      {changed.length > 0 && (
        <div className="rounded-btn border border-warn/40 bg-warn/10 px-3 py-2 text-[12px] text-heading">
          <p className="font-semibold">Containers changed since these rates were saved</p>
          {changed.map((r) => { const o = oldNew(r); return <p key={r.type}>{r.type}: {r.savedQty} → {r.qty} containers. Profit for this type was <span className={profitTone(o.was)}>{sym(r.currency)}{money(o.was)}</span>, now <span className={profitTone(o.now)}>{sym(r.currency)}{money(o.now)}</span>.</p> })}
          {mayEdit && <p className="text-muted">The totals follow the containers; the next save keeps the new number.</p>}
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
