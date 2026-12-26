import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { askWhy, hideRecord, hidingOn, RemovedFold } from '../../lib/removed'
import { money } from '../../lib/invoiceCalc'
import { todayIst } from '../../lib/kpi'
import { fmtDate } from '../../lib/dates'
import { monthTitle, saveCsv, type SoaMonth } from '../../lib/soa'
import { agentProfit, agentSideRebate, freightKind, isPrepaidTerms, loadAgentRateRows, savedAgentRate, type FreightKind } from '../../lib/agentRates'
import { useIsAdmin } from '../../components/finance/shared'
import { profitTone } from '../../lib/profitTone'

/**
 * 7 Dec (Phase 19B): the agent's SOA lists every booking with that agent in the month on its own, with Sell, Buy, Rebate and Profit from the
 * booking's rates (Phase 15). 16 Dec: every figure is typed; Profit = Sell − Buy; on collect bookings Buy should equal Payable to line − Rebate from agent (checked, not worked out). A booking belongs to a month by its BOOKING DATE (Siddharth, 7 Dec). The rows are read live, so they follow the
 * booking's rates. Buy and Rebate are Admin-only on the server (ff_agent_rates), and the SOA itself is Admin only.
 * Only USD rate lines count: the SOA is in the agent's currency. INR lines are counted separately so nothing is hidden.
 */
export interface SoaBookingRow {
  id: string; ref: string; bl: string; pol: string; pod: string; vessel: string; sizes: string; containers: number
  sell: number; buy: number; rebate: number; profit: number; inrLines: number
}
export interface SoaBookingTotals { sell: number; buy: number; rebate: number; profit: number; containers: number; bookings: number }

/** IST month boundaries as UTC timestamps: a booking made at 00:30 IST on the 1st belongs to that month. */
const monthBounds = (monthStart: string) => {
  const [y, m] = monthStart.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  return { from: `${monthStart}T00:00:00+05:30`, to: `${next}T00:00:00+05:30` }
}

export function useSoaBookings(agentId: string, monthStart: string): { rows: SoaBookingRow[] | null; totals: SoaBookingTotals; error: string } {
  const [rows, setRows] = useState<SoaBookingRow[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!agentId || !monthStart) return
    let live = true
    void (async () => {
      const { from, to } = monthBounds(monthStart)
      const { data: ss, error: e1 } = await supabase.from('ff_shipments')
        .select('id, ref, hbl_no, mbl_no, port_of_loading, origin, destination, vessel_name, voyage_no, mbl_freight_terms, freight_terms')
        .eq('agent_ref', agentId).gte('created_at', from).lt('created_at', to).is('deleted_at', null).order('created_at')
      if (!live) return
      if (e1) { setError(e1.message); setRows([]); return }
      const ships = (ss as { id: string; ref: string; hbl_no: string | null; mbl_no: string | null; port_of_loading: string | null; origin: string | null; destination: string | null; vessel_name: string | null; voyage_no: string | null; mbl_freight_terms: string | null; freight_terms: string | null }[]) ?? []
      const ids = ships.map((s) => s.id)
      const [{ data: cn }, ars, { data: ag }] = ids.length
        ? await Promise.all([
          supabase.from('ff_containers').select('ff_shipment_id, size_type').in('ff_shipment_id', ids),
          // R2: agent sell, buy and rebate per container type (Admin only on the server)
          loadAgentRateRows(ids),
          supabase.from('agents').select('party_id').eq('id', agentId).maybeSingle(),
        ])
        : [{ data: [] }, [], { data: null }]
      // 19 Dec (SQL 1975): the agent's statement only counts a rebate the agent owes us (From, no party or the agent's own party)
      const agentPartyId = (ag as { party_id: string | null } | null)?.party_id ?? null
      if (!live) return
      const out: SoaBookingRow[] = ships.map((s) => {
        const sizes = new Map<string, number>()
        for (const c of (cn as { ff_shipment_id: string; size_type: string | null }[]) ?? []) if (c.ff_shipment_id === s.id) sizes.set(c.size_type || '?', (sizes.get(c.size_type || '?') ?? 0) + 1)
        let sell = 0, buy = 0, rebate = 0, inrLines = 0
        const prepaid = isPrepaidTerms(s.mbl_freight_terms, s.freight_terms)
        for (const r of ars.filter((x) => x.ff_shipment_id === s.id)) {
          const q = sizes.get(r.container_type) ?? 0
          if (r.currency !== 'USD') { inrLines++; continue }
          const u = savedAgentRate(r, prepaid)   // 16 Dec: every figure as typed; rebate 0 on prepaid
          sell += q * u.sell; buy += q * u.buy; rebate += q * agentSideRebate(u.rebate, r.rebate_direction, r.rebate_party_id, agentPartyId)
        }
        return {
          id: s.id, ref: s.ref, bl: [s.hbl_no, s.mbl_no].filter(Boolean).join(' / '), pol: s.port_of_loading || s.origin || '', pod: s.destination || '',
          vessel: [s.vessel_name, s.voyage_no].filter(Boolean).join(' / '), sizes: [...sizes].map(([k, n]) => `${n}×${k}`).join(', '),
          containers: [...sizes.values()].reduce((a, n) => a + n, 0), sell, buy, rebate, profit: agentProfit(sell, buy), inrLines,
        }
      })
      setRows(out)
    })()
    return () => { live = false }
  }, [agentId, monthStart])
  const r = rows ?? []
  const totals: SoaBookingTotals = {
    sell: r.reduce((a, x) => a + x.sell, 0), buy: r.reduce((a, x) => a + x.buy, 0), rebate: r.reduce((a, x) => a + x.rebate, 0),
    profit: r.reduce((a, x) => a + x.profit, 0), containers: r.reduce((a, x) => a + x.containers, 0), bookings: r.length,
  }
  return { rows, totals, error }
}

/** The old list, read in the browser: shown only while 0853 (agent_soa_month) is not on the server yet. */
function OldBookingsList({ rows, totals, error, open }: { rows: SoaBookingRow[] | null; totals: SoaBookingTotals; error: string; open: (id: string) => string }) {
  if (!rows) return <p className="text-sm text-muted">Loading the month's bookings…</p>
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Every booking with this agent made in this month (by booking date), with Sell, Buy and Rebate from agent from its rates. Profit = Sell − Buy. Rebate from agent as typed, collect bookings only. USD lines only.</p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-[18px] border border-line bg-surface">
        <table className="w-full min-w-[60rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[12px] uppercase tracking-wide text-muted">
            <th className="px-4 py-3">Booking no.</th><th className="px-3 py-3">B/L no.</th><th className="px-3 py-3">POL → POD</th><th className="px-3 py-3">Vessel / voyage</th><th className="px-3 py-3">Containers</th>
            <th className="px-3 py-3 text-right">Sell</th><th className="px-3 py-3 text-right">Buy</th><th className="px-3 py-3 text-right">Rebate from agent</th><th className="px-3 py-3 text-right">Profit</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${open(r.id)}`}>{r.ref}</Link></td>
                <td className="px-3 py-2.5 font-mono text-xs">{r.bl || '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.pol || '—'} → {r.pod || '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.vessel || '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.sizes || '—'}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs amt-sell">{money(r.sell)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs amt-buy">{money(r.buy)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs amt-rebate">{money(r.rebate)}</td>
                <td className={`px-3 py-2.5 text-right font-mono text-xs font-semibold ${profitTone(r.profit)}`}>{money(r.profit)}{r.inrLines ? <span className="ml-1 font-normal text-muted" title="INR rate lines are not counted on the USD SOA">+{r.inrLines} INR</span> : null}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-muted">No bookings with this agent in this month.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot><tr className="border-t-2 border-line font-semibold">
              <td className="px-4 py-3" colSpan={4}>Total: {totals.bookings} booking{totals.bookings === 1 ? '' : 's'}</td><td className="px-3 py-3 text-xs">{totals.containers} containers</td>
              <td className="px-3 py-3 text-right font-mono amt-sell">{money(totals.sell)}</td><td className="px-3 py-3 text-right font-mono amt-buy">{money(totals.buy)}</td><td className="px-3 py-3 text-right font-mono amt-rebate">{money(totals.rebate)}</td><td className={`px-3 py-3 text-right font-mono ${profitTone(totals.profit)}`}>{money(totals.profit)}</td>
            </tr></tfoot>
          )}
        </table>
      </div>
      <p className="text-xs text-muted">Other charges with their details (collections and disbursements with a name) go in "Other charges". The rebate debit note is raised from the booking's Rates tab.</p>
    </div>
  )
}

/* ── #25 The agent statement built from the bookings (0853) ─────────────────────────────────────────────────────────────────── */

/** One row of agent_soa_month: every amount is worked out in the database; the screen only shows and adds up what it is sent. */
export interface AgentSoaRow {
  lineNo: number; kind: 'Booking' | 'Prepaid booking' | 'Paid to agent' | 'Extra charge'; bookingId: string | null; ref: string; bl: string; lane: string; vessel: string
  made: string | null; sizes: string; containers: number | null; currency: string; sell: number | null; buy: number | null; paidToLine: number | null; rebate: number | null; profit: number | null
  paidToAgent: number | null; debitNote: number | null; narration: string; extraId: string | null; billId: string | null
}
/** agent_soa_month_total: one row per currency. Debit note = rebate + extra charges; net = debit note − paid to agent. */
export interface AgentSoaTotal { currency: string; bookings: number; containers: number; sell: number | null; buy: number; paidToLine: number; rebate: number; profit: number | null; extraCharges: number; debitNote: number; paidToAgent: number; net: number }
type Rec = Record<string, unknown>
const n0 = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))
const isMissingFn = (e: { code?: string; message?: string } | null) => !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message ?? ''))

type AgentSoaState = { state: 'loading' } | { state: 'missing' } | { state: 'refused'; message: string } | { state: 'error'; message: string } | { state: 'ready'; rows: AgentSoaRow[]; totals: AgentSoaTotal[] }

export function useAgentSoa(agentId: string, monthStart: string, reloadKey: number): AgentSoaState {
  const [st, setSt] = useState<AgentSoaState>({ state: 'loading' })
  useEffect(() => {
    if (!agentId || !monthStart) return
    let live = true
    void (async () => {
      const args = { p_agent: agentId, p_month: monthStart }
      const [r, t] = await Promise.all([supabase.rpc('agent_soa_month', args), supabase.rpc('agent_soa_month_total', args)])
      if (!live) return
      const e = r.error ?? t.error
      if (e) {
        if (isMissingFn(e)) setSt({ state: 'missing' })
        else if (e.code === '42501') setSt({ state: 'refused', message: e.message })
        else setSt({ state: 'error', message: e.message })
        return
      }
      const rows = ((r.data as Rec[] | null) ?? []).map((x): AgentSoaRow => ({
        lineNo: Number(x.line_no), kind: String(x.row_kind) as AgentSoaRow['kind'], bookingId: (x.booking_id as string | null) ?? null, ref: String(x.ref ?? ''),
        bl: String(x.bl_no ?? ''), lane: String(x.lane ?? ''), vessel: String(x.vessel ?? ''), made: (x.made as string | null) ?? null, sizes: String(x.sizes ?? ''),
        containers: n0(x.containers), currency: String(x.currency ?? 'USD'), sell: n0(x.sell), buy: n0(x.buy), paidToLine: n0(x.paid_to_line), rebate: n0(x.rebate), profit: n0(x.profit),
        paidToAgent: n0(x.paid_to_agent), debitNote: n0(x.debit_note), narration: String(x.narration ?? ''), extraId: (x.extra_id as string | null) ?? null, billId: (x.bill_id as string | null) ?? null,
      }))
      const totals = ((t.data as Rec[] | null) ?? []).map((x): AgentSoaTotal => ({
        currency: String(x.currency), bookings: Number(x.bookings ?? 0), containers: Number(x.containers ?? 0), sell: n0(x.sell), buy: Number(x.buy ?? 0), paidToLine: Number(x.paid_to_line ?? 0), profit: n0(x.profit),
        rebate: Number(x.rebate ?? 0), extraCharges: Number(x.extra_charges ?? 0), debitNote: Number(x.debit_note ?? 0), paidToAgent: Number(x.paid_to_agent ?? 0), net: Number(x.net ?? 0),
      }))
      setSt({ state: 'ready', rows, totals })
    })()
    return () => { live = false }
  }, [agentId, monthStart, reloadKey])
  return st
}

const amt = (v: number | null) => (v === null ? '' : money(v))
const th = 'px-3 py-3'
const td = 'px-3 py-2.5'

interface TabProps {
  agentId: string; agentName: string; monthStart: string; month: SoaMonth | null; editable: boolean; onChanged: () => void
  rows: SoaBookingRow[] | null; totals: SoaBookingTotals; error: string; open: (id: string) => string
}

/**
 * The agent's month, built from the bookings (#25). Admin only: the money comes from agent_soa_month, which refuses everyone else.
 * Before 0853 is applied, the old browser-side list shows instead.
 */
export function SoaBookingsTab(p: TabProps) {
  const admin = useIsAdmin()
  const [reload, setReload] = useState(0)
  const st = useAgentSoa(admin ? p.agentId : '', p.monthStart, reload)
  if (!admin) return <p className="rounded-[18px] border border-line bg-surface px-4 py-6 text-sm text-muted">The agent statement's buy, paid to line, rebate and debit note are for Admins only.</p>
  if (st.state === 'loading') return <p className="text-sm text-muted">Loading the month's statement…</p>
  if (st.state === 'missing') return <OldBookingsList rows={p.rows} totals={p.totals} error={p.error} open={p.open} />
  if (st.state === 'refused') return <p className="rounded-[18px] border border-line bg-surface px-4 py-6 text-sm text-muted">{st.message}</p>
  if (st.state === 'error') return <p className="text-sm text-red-600">{st.message}</p>
  return <AgentStatement {...p} rows={st.rows} totals={st.totals} refresh={() => { setReload((x) => x + 1); p.onChanged() }} />
}

function AgentStatement({ agentId, agentName, monthStart, month, editable, open, rows, totals, refresh }: Omit<TabProps, 'rows' | 'totals' | 'onChanged'> & { rows: AgentSoaRow[]; totals: AgentSoaTotal[]; refresh: () => void }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [dn, setDn] = useState<{ id: string; no: string; status: string; total: number | null } | null>(null)
  const ym = monthStart.slice(0, 7)
  const usd = totals.find((t) => t.currency === 'USD')
  const others = totals.filter((t) => t.currency !== 'USD' && (t.debitNote || t.paidToAgent))
  const bookings = useMemo(() => rows.filter((r) => r.kind === 'Booking' || r.kind === 'Prepaid booking'), [rows])

  // 20 Dec (Ameya): every booking shows Prepaid or Collect, and the month counts them (HBL and MBL collect = Collect; MBL prepaid = Prepaid)
  const [terms, setTerms] = useState<Map<string, FreightKind>>(new Map())
  const bookingIds = useMemo(() => [...new Set(bookings.map((b) => b.bookingId).filter((x): x is string => !!x))].sort().join(','), [bookings])
  useEffect(() => {
    if (!bookingIds) { setTerms(new Map()); return }
    let live = true
    void supabase.from('ff_shipments').select('id, hbl_freight_terms, mbl_freight_terms, freight_terms').in('id', bookingIds.split(',')).then(({ data }) => {
      if (live) setTerms(new Map(((data as { id: string; hbl_freight_terms: string | null; mbl_freight_terms: string | null; freight_terms: string | null }[] | null) ?? []).map((t) => [t.id, freightKind(t)])))
    })
    return () => { live = false }
  }, [bookingIds])
  const kindOf = (r: AgentSoaRow): FreightKind => (r.kind === 'Prepaid booking' ? 'Prepaid' : (r.bookingId && terms.get(r.bookingId)) || 'Collect')
  const termCount = (cur: string) => {
    const seen = new Map<string, FreightKind>()
    for (const r of bookings) if (r.currency === cur) seen.set(r.bookingId ?? r.ref, kindOf(r))
    const v = [...seen.values()]
    return [v.filter((k) => k === 'Collect').length && `${v.filter((k) => k === 'Collect').length} collect`, v.filter((k) => k === 'Prepaid').length && `${v.filter((k) => k === 'Prepaid').length} prepaid`, v.filter((k) => k === 'Not set').length && `${v.filter((k) => k === 'Not set').length} terms not set`].filter(Boolean).join(', ')
  }
  const tagCls: Record<FreightKind, string> = { Collect: 'bg-chip-transit-bg text-chip-transit-fg', Prepaid: 'bg-chip-customs-bg text-chip-customs-fg', 'Not set': 'bg-chip-booked-bg text-chip-booked-fg' }

  const dnId = month?.debit_note_id ?? null
  useEffect(() => {
    if (!dnId) { setDn(null); return }
    let live = true
    void supabase.from('invoices').select('id, invoice_no, erp_ref, status, grand_total').eq('id', dnId).maybeSingle().then(({ data }) => {
      const d = data as { id: string; invoice_no: string | null; erp_ref: string | null; status: string; grand_total: number | null } | null
      if (live) setDn(d ? { id: d.id, no: d.invoice_no || d.erp_ref || 'Draft', status: d.status, total: d.grand_total === null ? null : Number(d.grand_total) } : null)
    })
    return () => { live = false }
  }, [dnId])

  const removeLine = async (id: string) => {
    const why = hidingOn() ? await askWhy('this line') : window.confirm('Remove this line from the statement?') ? '' : null
    if (why === null) return
    setBusy(true); setMsg(null)
    const error = hidingOn() ? await hideRecord('soa_extra', id, why).then((m) => (m ? { message: m } : null)) : (await supabase.from('soa_agent_extras').delete().eq('id', id)).error
    setBusy(false)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Line removed.' })
    if (!error) refresh()
  }

  // The month's debit note: one USD debit note to the agent, a line per booking rebate and per extra charge (save_invoice, Draft).
  const raiseDebitNote = async () => {
    if (!month || !usd || usd.debitNote <= 0) return
    setBusy(true); setMsg(null)
    try {
      const { data: ag } = await supabase.from('agents').select('party_id').eq('id', agentId).maybeSingle()
      const partyId = (ag as { party_id: string | null } | null)?.party_id
      if (!partyId) { setMsg({ ok: false, text: `Link ${agentName || 'the agent'} to its party first (Agents > General > Edit).` }); return }
      const today = todayIst()
      const { data: fx } = await supabase.from('fx_rates').select('rate_inr').eq('currency', 'USD').eq('rate_date', today).maybeSingle()
      const rate = Number((fx as { rate_inr: number } | null)?.rate_inr ?? 0)
      if (!rate) { setMsg({ ok: false, text: `There is no USD rate for ${fmtDate(today)}. Save today's rate in Accounts first; the debit note uses that day's rate only.` }); return }
      const lines = rows.filter((r) => r.currency === 'USD' && (r.debitNote ?? 0) > 0).map((r) => ({
        item_id: null, particulars: r.kind === 'Extra charge' ? 'Extra charge' : 'Rebate from agent', sac_code: null,
        narration: r.kind === 'Extra charge' ? [r.ref, r.narration].filter(Boolean).join(' · ') : [r.ref, r.sizes].filter(Boolean).join(' · '),
        qty: 1, uom: 'NOS', rate: r.debitNote, currency: 'USD', ex_rate: rate, discount: 0, discount_pct: 0, gst_rate: 0,
      }))
      const { data: id, error } = await supabase.rpc('save_invoice', { p: {
        doc_type: 'debit_note', ff_shipment_id: null, party_id: partyId, invoice_date: today, currency: 'USD', exchange_rate: rate,
        notes: `Agent statement ${monthTitle(ym)}: rebates and extra charges`, against_invoice_id: null, lines,
      } })
      if (error) { setMsg({ ok: false, text: error.message }); return }
      const link = await supabase.rpc('soa_link_debit_note', { p_month: month.id, p_invoice: id as string })
      setMsg(link.error ? { ok: false, text: `The draft debit note is made, but it could not be kept on this month: ${link.error.message}` } : { ok: true, text: `Draft debit note for USD ${money(usd.debitNote)} made for ${agentName || 'the agent'}. Issue it from Accounts > Invoicing.` })
      refresh()
    } finally { setBusy(false) }
  }

  const download = () => {
    // Sell and Profit are the last two columns: this file is for Admins, so delete them before sending it to the agent
    const head = ['Line', 'Kind', 'Booking no.', 'B/L no.', 'POL → POD', 'Booking date', 'Containers', 'Currency', 'Buy', 'Payable to line', 'Rebate from agent', 'Paid to agent', 'Debit note', 'Narration', 'Sell', 'Profit']
    const body = rows.map((r) => [r.lineNo, r.kind, r.ref, r.bl, r.lane, r.made ? fmtDate(r.made) : '', r.sizes || (r.containers ?? ''), r.currency, r.buy, r.paidToLine, r.rebate, r.paidToAgent, r.debitNote, r.narration, r.sell, r.profit])
    const foot = totals.map((t) => ['', `Total ${t.currency}`, `${t.bookings} bookings`, '', '', '', t.containers, t.currency, t.buy, t.paidToLine, t.rebate, t.paidToAgent, t.debitNote, `Net ${money(t.net)}`, t.sell, t.profit])
    void saveCsv(`Agent SOA ${agentName} ${ym}`, [head, ...body, ...foot])
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Every booking with this agent made in {monthTitle(ym)} (booking date), from its agent rates (freight). Collect: Buy, Payable to line and Rebate from agent as typed, × containers. Prepaid: Sell and Buy only, no payable to line and no rebate. Profit = Sell − Buy. The month's debit note = rebates + extra charges.</p>
      {msg && <p className={`text-sm ${msg.ok ? 'text-ok' : 'text-red-600'}`}>{msg.text}</p>}
      <div className="overflow-x-auto rounded-[18px] border border-line bg-surface">
        <table className="w-full min-w-[76rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[12px] uppercase tracking-wide text-muted">
            <th className="px-4 py-3">Booking no.</th><th className={th}>B/L no.</th><th className={th}>POL → POD</th><th className={th}>Containers</th><th className={th}>Cur.</th>
            <th className={`${th} text-right`}>Sell</th><th className={`${th} text-right`}>Buy</th><th className={`${th} text-right`}>Profit</th><th className={`${th} text-right`}>Payable to line</th><th className={`${th} text-right`}>Rebate from agent</th><th className={`${th} text-right`}>Paid to agent</th><th className={`${th} text-right`}>Debit note</th><th className={th} />
          </tr></thead>
          <tbody>
            {rows.map((r) => r.kind === 'Booking' || r.kind === 'Prepaid booking' ? (
              <tr key={r.lineNo} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5 font-mono text-xs">
                  {r.bookingId ? <Link className="text-link hover:underline" to={`/freight/${open(r.bookingId)}`}>{r.ref}</Link> : r.ref}
                  <span className={`ml-2 rounded-full px-2 py-0.5 font-sans text-[11px] font-semibold ${tagCls[kindOf(r)]}`} title={kindOf(r) === 'Not set' ? 'MBL freight terms not filled: counted as collect' : undefined}>{kindOf(r) === 'Not set' ? 'Terms not set' : kindOf(r)}</span>
                </td>
                <td className={`${td} font-mono text-xs`}>{r.bl || '—'}</td>
                <td className={`${td} text-xs`}>{r.lane || '—'}</td>
                <td className={`${td} text-xs`}>{r.sizes || (r.containers ? `${r.containers}` : '—')}</td>
                <td className={`${td} text-xs`}>{r.currency}</td>
                <td className={`${td} text-right font-mono text-xs amt-sell`}>{r.sell === null ? <span className="text-muted">—</span> : amt(r.sell)}</td>
                <td className={`${td} text-right font-mono text-xs amt-buy`}>{amt(r.buy)}</td>
                <td className={`${td} text-right font-mono text-xs font-semibold ${profitTone(r.profit)}`}>{r.profit === null ? <span className="font-normal text-muted">—</span> : amt(r.profit)}</td>
                <td className={`${td} text-right font-mono text-xs amt-line`}>{r.kind === 'Prepaid booking' || r.paidToLine === null ? <span className="text-muted" title={r.kind === 'Prepaid booking' ? 'Prepaid: Sell and Buy only' : 'Payable to line not filled: no rebate'}>—</span> : amt(r.paidToLine)}</td>
                <td className={`${td} text-right font-mono text-xs amt-rebate`}>{r.kind === 'Prepaid booking' ? <span className="text-muted" title="Prepaid: no rebate">—</span> : amt(r.rebate)}</td>
                <td className={td} />
                <td className={`${td} text-right font-mono text-xs font-semibold amt-rebate`}>{r.kind === 'Prepaid booking' ? '' : amt(r.debitNote)}</td>
                <td className={td} />
              </tr>
            ) : (
              <tr key={r.lineNo} className="border-b border-line last:border-0 bg-[var(--surface-2,transparent)]">
                <td className="px-4 py-2 pl-8 text-xs text-muted" colSpan={4}>
                  <span className="mr-2 rounded-full border border-line px-2 py-0.5 text-[11px]">{r.kind}</span>
                  {r.narration}{r.kind === 'Extra charge' && r.ref ? <span className="ml-2 font-mono">({r.ref})</span> : null}{r.billId ? <span className="ml-2">(bill from the agent)</span> : null}
                </td>
                <td className="px-3 py-2 text-xs">{r.currency}</td>
                <td colSpan={5} />
                <td className="px-3 py-2 text-right font-mono text-xs amt-buy">{amt(r.paidToAgent)}</td>
                <td className="px-3 py-2 text-right font-mono text-xs font-semibold">{amt(r.kind === 'Extra charge' ? r.debitNote : null)}</td>
                <td className="px-3 py-2 text-right">{r.extraId && editable && <button type="button" disabled={busy} className="text-xs text-link hover:underline disabled:opacity-50" onClick={() => void removeLine(r.extraId!)}>Remove</button>}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={13} className="px-4 py-8 text-center text-muted">No bookings or lines with this agent in this month.</td></tr>}
          </tbody>
          {totals.length > 0 && (
            <tfoot>{totals.map((t) => (
              <tr key={t.currency} className="border-t-2 border-line font-semibold">
                <td className="px-4 py-3" colSpan={3}>Total {t.currency}: {t.bookings} booking{t.bookings === 1 ? '' : 's'}{termCount(t.currency) ? <span className="ml-1 font-normal text-muted">({termCount(t.currency)})</span> : null}</td><td className="px-3 py-3 text-xs">{t.containers} containers</td><td className="px-3 py-3 text-xs">{t.currency}</td>
                <td className="px-3 py-3 text-right font-mono amt-sell">{t.sell === null ? '—' : money(t.sell)}</td><td className="px-3 py-3 text-right font-mono amt-buy">{money(t.buy)}</td><td className={`px-3 py-3 text-right font-mono ${profitTone(t.profit)}`}>{t.profit === null ? '—' : money(t.profit)}</td>
                <td className="px-3 py-3 text-right font-mono amt-line">{money(t.paidToLine)}</td><td className="px-3 py-3 text-right font-mono amt-rebate">{money(t.rebate)}</td>
                <td className="px-3 py-3 text-right font-mono amt-buy">{money(t.paidToAgent)}</td><td className="px-3 py-3 text-right font-mono amt-rebate">{money(t.debitNote)}</td><td />
              </tr>
            ))}</tfoot>
          )}
        </table>
      </div>
      <RemovedFold kinds={['soa_extra']} parent={agentId || undefined} version={busy} onBack={refresh} />

      <div className="grid gap-3 md:grid-cols-[1fr_auto]">
        <div className="rounded-[18px] border border-line bg-surface px-4 py-3 text-sm">
          <p className="font-semibold text-heading">Debit note for {monthTitle(ym)}: USD {money(usd?.debitNote ?? 0)}</p>
          <p className="mt-1 text-muted">Rebates from the agent USD {money(usd?.rebate ?? 0)} + extra charges USD {money(usd?.extraCharges ?? 0)}. Paid to agent USD {money(usd?.paidToAgent ?? 0)}, so the net is USD {money(usd?.net ?? 0)}.</p>
          {others.map((t) => <p key={t.currency} className="mt-1 text-muted amt-buy amt-rebate">In {t.currency}: debit note {money(t.debitNote)}, paid to agent {money(t.paidToAgent)}, net {money(t.net)}. These are not on the USD debit note.</p>)}
          {dn && <p className="mt-2 text-heading">Debit note {dn.no} ({dn.status}{dn.total !== null ? `, USD ${money(dn.total)}` : ''}) is kept on this month. <Link className="text-link hover:underline" to="/accounts">Open Invoicing</Link></p>}
          {dn && usd && dn.total !== null && Math.abs(dn.total - usd.debitNote) > 0.005 && <p className="mt-1 text-red-600">The debit note no longer matches the month total. Correct it with a credit or debit note.</p>}
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <button type="button" className="h-[40px] rounded-[10px] border border-line bg-surface px-5 text-[14px] font-medium text-heading" onClick={download}>Excel</button>
          {!dn && month && (usd?.debitNote ?? 0) > 0 && (
            <button type="button" disabled={busy} className="h-[40px] rounded-[10px] bg-acc px-5 text-[14px] font-bold text-white disabled:opacity-50" onClick={() => void raiseDebitNote()}>Raise the month's debit note</button>
          )}
          {!month && <p className="max-w-[16rem] text-xs text-muted">Open this month for the agent to raise its debit note.</p>}
        </div>
      </div>

      {editable && <AddLine agentId={agentId} monthStart={monthStart} bookings={bookings} onAdded={refresh} />}
      {!editable && month && <p className="text-xs text-muted">This month is {month.status === 'Completed' ? 'settled' : 'approved'}, so its lines are fixed. Reopen it to change them.</p>}
    </div>
  )
}

/** #109 extra charges and #111 paid-to-agent lines typed by hand, each with its narration (soa_agent_extras, Admin only). */
function AddLine({ agentId, monthStart, bookings, onAdded }: { agentId: string; monthStart: string; bookings: AgentSoaRow[]; onAdded: () => void }) {
  const [kind, setKind] = useState<'Extra charge' | 'Paid to agent'>('Extra charge')
  const [booking, setBooking] = useState('')
  const [narration, setNarration] = useState('')
  const [currency, setCurrency] = useState<'USD' | 'INR'>('USD')
  const [amount, setAmount] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const refs = useMemo(() => [...new Map(bookings.filter((b) => b.bookingId).map((b) => [b.bookingId as string, b.ref])).entries()], [bookings])
  const add = useCallback(async () => {
    const value = Number(amount)
    if (!narration.trim()) { setErr('Type what the line is for.'); return }
    if (!(value > 0)) { setErr('Type an amount more than zero.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.from('soa_agent_extras').insert({ agent_id: agentId, month: monthStart, kind, ff_shipment_id: booking || null, narration: narration.trim(), currency, amount: value })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setNarration(''); setAmount(''); setBooking('')
    onAdded()
  }, [agentId, monthStart, kind, booking, narration, currency, amount, onAdded])
  const input = 'h-9 rounded-[8px] border border-line bg-surface px-3 text-sm text-heading'
  return (
    <div className="rounded-[18px] border border-line bg-surface px-4 py-3">
      <p className="text-sm font-semibold text-heading">Add a line</p>
      <p className="text-xs text-muted">An extra charge goes on the debit note. A paid-to-agent line (for example on a prepaid booking) is shown beside it and taken off the net.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <select aria-label="Kind" className={input} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option>Extra charge</option><option>Paid to agent</option></select>
        <select aria-label="Booking" className={input} value={booking} onChange={(e) => setBooking(e.target.value)}><option value="">No booking</option>{refs.map(([id, ref]) => <option key={id} value={id}>{ref}</option>)}</select>
        <input aria-label="Narration" className={`${input} min-w-[14rem] flex-1`} placeholder="Narration" value={narration} onChange={(e) => setNarration(e.target.value)} />
        <select aria-label="Currency" className={input} value={currency} onChange={(e) => setCurrency(e.target.value as typeof currency)}><option>USD</option><option>INR</option></select>
        <input aria-label="Amount" className={`${input} w-28 text-right`} inputMode="decimal" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button type="button" disabled={busy} className="h-9 rounded-[8px] bg-acc px-4 text-sm font-bold text-white disabled:opacity-50" onClick={() => void add()}>Add</button>
      </div>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
    </div>
  )
}
