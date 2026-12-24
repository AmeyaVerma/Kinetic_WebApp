import { logExport } from '../../lib/exportLog'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useTicksOn } from '../../lib/company'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { readStatement, sha256Hex, toIsoDate } from '../../lib/spreadsheet'
import { monthTitle, saveCsv, statusCounts, summarise, type SoaDdRow, type SoaGiveback, type SoaLine, type SoaMonth, type SoaSection } from '../../lib/soa'
import { GivebackTab } from './SoaGivebackUi'
import { PurchaseBillsTab } from './SoaPurchaseBills'
import { SECTION_SPECS, checkLabel } from '../../lib/soaSections'
import { AgreementPanel, DdTab, SectionTab, UnmatchedTab, type RowValues } from './SoaSectionsUi'
import { SoaBookingsTab, useSoaBookings } from './SoaBookingsTab'
import { useDataStore } from '../../store/useDataStore'
import { profitTone } from '../../lib/profitTone'
import { useBackState } from '../../lib/backState'

const card = 'rounded-[18px] border border-line bg-surface'
const btn = 'h-[44px] rounded-[10px] border border-line bg-surface px-6 text-[15px] font-medium text-heading disabled:opacity-50'
const primary = 'h-[44px] rounded-[10px] bg-acc px-6 text-[15px] font-bold text-white disabled:opacity-50'
const input = 'h-9 rounded-[8px] border border-line bg-surface px-3 text-sm text-heading'
type TabKey = 'summary' | 'bookings' | 'A' | 'B' | 'C' | 'D' | 'E' | 'giveback' | 'bills' | 'unmatched'
// 7 Dec (Phase 19B): the month's bookings list themselves; Give-backs is no longer a tab (old give-back rows still count in the Summary).
const TABS: [TabKey, string][] = [['summary', 'Summary'], ['bookings', 'Bookings'], ['A', 'Exports'], ['B', 'Imports'], ['C', 'Transhipment'], ['D', 'Detention & demurrage'], ['E', 'Other charges'], ['bills', 'Purchase invoices'], ['unmatched', 'Unmatched']]
const STATUS_TONE: Record<string, string> = { Draft: 'var(--mut)', Reopened: 'var(--wa)', Finalised: 'var(--acc)', Completed: 'var(--ok)' }
interface UploadRow { id: string; file_name: string; rows_added: number; rows_not_matched: number; uploaded_by: string | null; uploaded_at: string; storage_path: string | null }
interface CarryRow { soa_id: string; month: string; amount: number; status: string }
interface ReopenRow { id: string; kind: string; reason: string | null; by_name: string | null; at: string; old_opening: number | null; new_opening: number | null }

/** Statement of Account, Screen 2 (Admin only): one agent's month. Draft -> Finalised (awaiting receipt) -> Completed. */
export function SoaMonthPage() {
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const access = useAccess()
  const rksMonth = useTicksOn() // KP5: ticks decide for Kinetic too
  const { agentId = '', month: ym = '' } = useParams()
  const [tab, setTab] = useBackState<TabKey>('soa-month.tab', new URLSearchParams(window.location.search).get('prior') ? 'giveback' : 'summary')
  const [m, setM] = useState<SoaMonth | null>(null)
  const [agent, setAgent] = useState('')
  const [lines, setLines] = useState<SoaLine[]>([])
  const [dd, setDd] = useState<SoaDdRow[]>([])
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [log, setLog] = useState<ReopenRow[]>([])
  const [refs, setRefs] = useState<Map<string, string>>(new Map())
  const [dups, setDups] = useState<Map<string, string>>(new Map())
  const [gbs, setGbs] = useState<SoaGiveback[]>([])
  const [carry, setCarry] = useState<CarryRow[]>([])
  const [carriedTo, setCarriedTo] = useState<string | null>(null)
  const [withDisputed, setWithDisputed] = useState(false)
  const [noCarry, setNoCarry] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [reopening, setReopening] = useState<{ reason: string; later: string[] } | null>(null)
  const [receipting, setReceipting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const monthStart = `${ym}-01`
  const bk = useSoaBookings(agentId, monthStart)
  const ffShipments = useDataStore((s) => s.ffShipments)
  const openFf = (dbId: string) => ffShipments.find((f) => f.dbId === dbId)?.id ?? dbId

  const load = useCallback(async () => {
    const { data: mm } = await supabase.from('soa_months').select('*').eq('agent_id', agentId).eq('month', monthStart).maybeSingle()
    if (!mm) { setM(null); return }
    const month = mm as SoaMonth
    setM({ ...month, opening_balance: month.opening_balance === null ? null : Number(month.opening_balance), net_payable: month.net_payable === null ? null : Number(month.net_payable) })
    const [{ data: ag }, { data: ls }, { data: ds }, { data: up }, { data: lg }, { data: du }, { data: gb }, { data: cl }] = await Promise.all([
      supabase.from('agents').select('name').eq('id', agentId).maybeSingle(),
      supabase.from('soa_lines').select('*').eq('month_id', month.id).order('section').order('created_at'),
      supabase.from('soa_dd').select('*').eq('month_id', month.id).order('container_no'),
      supabase.from('soa_uploads').select('id, file_name, rows_added, rows_not_matched, uploaded_by, uploaded_at, storage_path').eq('month_id', month.id).order('uploaded_at', { ascending: false }),
      supabase.from('soa_reopens').select('id, kind, reason, by_name, at, old_opening, new_opening').eq('month_id', month.id).order('at', { ascending: false }),
      supabase.rpc('soa_duplicates', { p_month: month.id }),
      supabase.from('soa_giveback').select('*').eq('soa_id', month.id).order('created_at'),
      supabase.rpc('soa_carry_list', { p_month: month.id }),
    ])
    setGbs(((gb as SoaGiveback[]) ?? []).map((g) => ({ ...g, owed_amount: Number(g.owed_amount), containers: Number(g.containers) })))
    setCarry(((cl as CarryRow[]) ?? []).map((c) => ({ ...c, amount: Number(c.amount) })))
    if (month.carried_to_soa_id) { const { data: ct } = await supabase.from('soa_months').select('month').eq('id', month.carried_to_soa_id as string).maybeSingle(); setCarriedTo((ct as { month: string } | null)?.month ?? null) } else setCarriedTo(null)
    setAgent((ag as { name: string } | null)?.name ?? '')
    const L = ((ls as SoaLine[]) ?? []).map((l) => ({ ...l, billed_usd: Number(l.billed_usd), agreed_usd: l.agreed_usd === null ? null : Number(l.agreed_usd), qty: Number(l.qty), extra: l.extra ?? {} }))
    setLines(L)
    setDd(((ds as SoaDdRow[]) ?? []).map((d) => ({ ...d, amount: d.amount === null ? null : Number(d.amount), recovery: d.recovery === null ? null : Number(d.recovery), rate_per_day: d.rate_per_day === null ? null : Number(d.rate_per_day) })))
    setUploads((up as UploadRow[]) ?? [])
    setLog((lg as ReopenRow[]) ?? [])
    setDups(new Map(((du as { line_id: string; other_month: string }[]) ?? []).map((x) => [x.line_id, monthTitle(x.other_month.slice(0, 7))])))
    const sids = [...new Set(L.map((l) => l.ff_shipment_id).filter(Boolean) as string[])]
    if (sids.length) { const { data: ss } = await supabase.from('ff_shipments').select('id, ref').in('id', sids); setRefs(new Map(((ss as { id: string; ref: string }[]) ?? []).map((s) => [s.id, s.ref]))) }
  }, [agentId, monthStart])
  useEffect(() => { void load() }, [load])

  const editable = m?.status === 'Draft' || m?.status === 'Reopened'
  const bf = useMemo(() => carry.reduce((n, c) => n + c.amount, 0), [carry])
  const sum = useMemo(() => summarise(lines, m?.opening_balance ?? null, gbs, bf), [lines, m?.opening_balance, gbs, bf])
  const counts = useMemo(() => statusCounts(lines), [lines])
  const unmatchedOpen = lines.filter((l) => l.status === 'Not matched' && !l.overhead).length

  if (rksMonth ? (access.loaded && !access.can('soa.page.view')) : role !== 'admin') return <Navigate to="/home" replace />

  const call = async (fn: string, args: Record<string, unknown>, ok = 'Saved.') => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return false }
    setMsg({ ok: true, text: ok }); await load(); return true
  }
  const bookingId = async (ref: string) => { const { data } = await supabase.from('ff_shipments').select('id').ilike('ref', ref.trim()).is('deleted_at', null).limit(1); return (data as { id: string }[] | null)?.[0]?.id ?? null }
  const addRow = async (section: Exclude<SoaSection, 'D'>, v: RowValues) => {
    if (!m) return false
    setBusy(true); setMsg(null)
    let ff: string | null = null
    if (v.booking.trim()) { ff = await bookingId(v.booking); if (!ff) { setBusy(false); setMsg({ ok: false, text: 'No booking with that number in this company.' }); return false } }
    const spec = SECTION_SPECS[section]
    const row = crypto.randomUUID()
    const core = (k: string) => v.info[k]?.trim() || null
    const extra: Record<string, unknown> = { row }
    for (const c of spec.info) if (!c.core && v.info[c.key]?.trim()) extra[c.key] = v.info[c.key].trim()
    const base = { month_id: m.id, section, ff_shipment_id: ff, bl_no: core('bl_no'), invoice_no: core('invoice_no'), container_no: core('container_no'), container: v.info.size || null, qty: 1, port: v.info.pol || '', extra }
    const parts = section === 'E'
      ? [{ kind: v.kind ?? 'expense', charge: v.info.type.trim(), billed_usd: Number(v.amount) }]
      : spec.money.filter((c) => Number(v.money[c.key]) > 0).map((c) => ({ kind: c.side, charge: c.charge, billed_usd: Number(v.money[c.key]) }))
    for (const p of parts) {
      const { error } = await supabase.rpc('soa_add_line', { p: { ...base, ...p } })
      if (error) { setBusy(false); setMsg({ ok: false, text: error.message }); await load(); return false }
    }
    setBusy(false); setMsg({ ok: true, text: 'Row added.' }); await load(); return true
  }
  const diff = (l: SoaLine) => (l.agreed_usd === null ? null : Math.round((l.billed_usd - l.agreed_usd) * 100) / 100)
  const lineRows = () => lines.map((l) => [refs.get(l.ff_shipment_id ?? '') ?? '—', l.section, `${l.charge}${l.kind === 'expense' ? ' (exp.)' : ''}`, l.container ? `${l.container}'` : '', money(l.billed_usd), l.agreed_usd === null ? '—' : money(l.agreed_usd), diff(l) === null ? '—' : money(diff(l) as number), checkLabel(l.status, l.accepted)])

  const excel = () => saveCsv(`SOA-${agent}-${ym}${m?.status === 'Draft' || m?.status === 'Reopened' ? '-DRAFT' : ''}`.replace(/\s+/g, '_'), [
    [`${agent} · ${monthTitle(ym)}`, m?.status ?? '', m?.status === 'Draft' || m?.status === 'Reopened' ? 'DRAFT' : ''], [],
    ['Section', 'Collections (USD)', 'Expenses (USD)', 'Balance (USD)', 'Lines to review'],
    ...sum.rows.map((r) => [`${r.section}. ${r.label}`, r.collections, r.expenses, r.balance, r.review]),
    ['Balance due to / from line', sum.collections, sum.expenses, sum.balance, ''], ...carry.map((c) => [`Brought forward from ${monthTitle(c.month.slice(0, 7))}`, '', '', c.amount, '']), ['Less: give-backs', '', '', -sum.giveBacks, ''], ['Disputed, not deducted', '', '', sum.disputed, ''], ['Previous balance brought forward', '', '', sum.opening, ''], ['NET PAYABLE', '', '', sum.net, ''], [],
    ['Section', 'Shipment', 'BL', 'Container', 'Invoice', 'Charge', 'Type', 'Billed', 'Agreed', 'Variance', 'Check', 'Reason accepted / overhead'],
    ...lines.map((l) => [l.section, refs.get(l.ff_shipment_id ?? '') ?? '', l.bl_no ?? '', l.container_no ?? '', l.invoice_no ?? '', l.charge, l.kind, l.billed_usd, l.agreed_usd, diff(l), checkLabel(l.status, l.accepted), l.accept_reason ?? l.overhead_reason ?? '']),
  ])
  const pdf = async () => {
    setBusy(true)
    try {
      const [{ pdf: render }, { createElement }, { SoaDocument }, { loadInvoiceFonts }, { loadCompany }] = await Promise.all([
        import('@react-pdf/renderer'), import('react'), import('../../lib/pdf/templates/SoaDocument'), import('../../lib/pdf/templates/InvoiceDocument'), import('../../lib/ffDocs'),
      ])
      const [fonts, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
      const el = createElement(SoaDocument, {
        f: fonts, logo: co.logoUrl,
        p: {
          company: co.block, agent, monthTitle: monthTitle(ym), status: m?.status ?? 'Draft', agreementRef: 'agent profile', finalisedBy: m?.finalised_by ?? '', draft: editable,
          summary: { rows: sum.rows.map((r) => ({ label: `${r.section}. ${r.label}`, collections: money(r.collections), expenses: money(r.expenses), balance: money(r.balance), review: String(r.review) })), collections: money(sum.collections), expenses: money(sum.expenses), balance: money(sum.balance), opening: money(sum.opening ?? 0), net: money(sum.net), giveBacks: money(sum.giveBacks), disputed: money(sum.disputed), carried: carry.map((c) => [`Brought forward from ${monthTitle(c.month.slice(0, 7))}`, money(c.amount)]) },
          counts, lines: lineRows(), generatedOn: fmtDate(new Date()),
        },
      })
      const blob = await render(el as never).toBlob()
      logExport('pdf', `SOA ${agent} ${monthTitle(ym)}`)
      window.open(URL.createObjectURL(blob), '_blank')
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not build the PDF' }) }
    setBusy(false)
  }
  const askReopen = async () => {
    if (!m) return
    const { data } = await supabase.rpc('soa_later_final', { p_month: m.id })
    setReopening({ reason: '', later: ((data as { month: string }[]) ?? []).map((x) => monthTitle(x.month.slice(0, 7))) })
  }
  const openReceipt = async () => { if (m?.receipt_path) { const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(m.receipt_path, 120, { download: m.receipt_name ?? 'receipt' }); if (data) window.open(data.signedUrl, '_blank') } }

  if (!m) return <div className="py-16 text-center text-sm text-muted">This month is not open yet. <Link to="/soa" className="text-acc hover:underline">Back to the Statement of Account</Link> and press Go.</div>
  const showAgreement = tab !== 'summary' && tab !== 'D' && tab !== 'giveback'

  return (
    <div className="-m-1 space-y-6 rounded-[18px] bg-surface-2 p-6 text-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/soa" className="text-xs font-medium text-acc hover:underline">← Statement of Account</Link>
          <h1 className="mt-1 text-2xl font-bold text-heading">{agent} · {monthTitle(ym)}</h1>
          <p className="text-[14px] text-muted"><b style={{ color: STATUS_TONE[m.status] }}>{m.status === 'Finalised' ? 'Finalised, awaiting receipt' : m.status}</b> · {m.currency}{m.finalised_by && m.status !== 'Draft' && m.status !== 'Reopened' ? ` · finalised by ${m.finalised_by} on ${fmtDate(m.finalised_at)}` : ''}{m.status === 'Completed' && m.completed_by ? ` · completed by ${m.completed_by} on ${fmtDate(m.completed_at)}` : ''}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button className={btn} onClick={excel}>Excel</button>
          <button className={btn} disabled={busy} onClick={() => void pdf()}>PDF</button>
          {editable && <button className={btn} disabled={busy} onClick={() => void call('soa_recheck', { p_month: m.id }, 'Draft saved. The cross-check was refreshed from the agent\'s agreed charges.')}>Save draft</button>}
          {editable && <button className={btn} onClick={() => setUploading(true)}>Upload statement</button>}
          {editable && <button className={primary} disabled={busy} onClick={() => setConfirming(true)}>Finalise</button>}
          {m.status === 'Finalised' && !m.receipt_path && <button className={primary} disabled={busy} onClick={() => setReceipting(true)}>Upload payment receipt</button>}
          {m.status === 'Finalised' && m.receipt_path && <button className={primary} disabled={busy} onClick={() => void call('soa_complete', { p_month: m.id }, 'Completed. The closing balance carries forward.')}>Complete</button>}
          {(m.status === 'Finalised' || m.status === 'Completed') && <button className={btn} disabled={busy} onClick={() => void askReopen()}>Reopen</button>}
        </div>
      </div>

      {(carriedTo || m.carry_excluded) && (
        <div className="flex flex-wrap gap-2 text-sm">
          {carriedTo && !m.carry_excluded && m.carry_closed && <span className="rounded-full bg-oks px-3 py-1 font-semibold text-ok">Closed with {monthTitle(carriedTo.slice(0, 7))}: carried forward and settled there</span>}
          {carriedTo && !m.carry_excluded && !m.carry_closed && <span className="rounded-full bg-was px-3 py-1 font-semibold text-wa">Carried to {monthTitle(carriedTo.slice(0, 7))}: closes when that SOA is Completed</span>}
          {m.carry_excluded && <span className="rounded-full bg-ers px-3 py-1 font-semibold text-er">Excluded by Admin: {m.carry_exclude_reason} ({m.carry_exclude_by}, {fmtDate(m.carry_exclude_at)})</span>}
        </div>
      )}
      {m.status !== 'Completed' && !m.carry_excluded && <div><button className="text-sm font-semibold text-er hover:underline" onClick={() => setNoCarry('')}>Do not carry forward</button></div>}
      <div className="flex flex-wrap gap-2">
        {TABS.map(([k, label]) => <button key={k} onClick={() => setTab(k)} className={`rounded-full px-5 py-2.5 text-[15px] font-semibold ${tab === k ? 'bg-acc text-white' : 'bg-surface text-muted'}`}>{label}{k === 'unmatched' && unmatchedOpen > 0 ? ` (${unmatchedOpen})` : ''}</button>)}
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-ok' : 'text-red-600'}`}>{msg.text}</p>}

      {tab === 'summary' && (
        <div className={`${card} p-8`}>
          <div className="mb-6 flex flex-wrap gap-8 rounded-[14px] bg-surface-2 p-5">
            <div><p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Bookings this month</p><p className="mt-1 text-[22px] font-bold">{bk.totals.bookings} <span className="text-sm font-medium text-muted">· {bk.totals.containers} containers</span></p></div>
            <div><p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Sell</p><p className="mt-1 text-[22px] font-bold amt-sell">{money(bk.totals.sell)}</p></div>
            <div><p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Buy</p><p className="mt-1 text-[22px] font-bold amt-buy">{money(bk.totals.buy)}</p></div>
            <div><p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Rebate from agent</p><p className="mt-1 text-[22px] font-bold amt-rebate">{money(bk.totals.rebate)}</p></div>
            <div><p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Profit</p><p className={`mt-1 text-[22px] font-bold ${profitTone(bk.totals.profit)}`}>{money(bk.totals.profit)}</p></div>
            <button className="self-end text-sm font-semibold text-acc hover:underline" onClick={() => setTab('bookings')}>See the bookings</button>
          </div>
          <table className="w-full text-left">
            <thead><tr className="border-b-2 border-line text-[13px] uppercase tracking-wide text-muted"><th className="py-4">Section</th><th className="py-4 text-right">Collections (USD)</th><th className="py-4 text-right">Expenses (USD)</th><th className="py-4 text-right">Balance (USD)</th><th className="py-4 text-right">Lines to review</th></tr></thead>
            <tbody className="text-[17px]">
              {sum.rows.map((r) => <tr key={r.section} className="border-b border-line"><td className="py-5">{r.section}. {r.label}</td><td className="py-5 text-right">{money(r.collections)}</td><td className="py-5 text-right">{money(r.expenses)}</td><td className="py-5 text-right">{money(r.balance)}</td><td className="py-5 text-right">{r.review}</td></tr>)}
              <tr className="border-t-2 border-line font-bold"><td className="py-5">Balance due to / from line</td><td className="py-5 text-right">{money(sum.collections)}</td><td className="py-5 text-right">{money(sum.expenses)}</td><td className="py-5 text-right">{money(sum.balance)}</td><td /></tr>
              {carry.map((c) => <tr key={c.soa_id} className="border-b border-line"><td className="py-4">Brought forward from {monthTitle(c.month.slice(0, 7))} <span className="ml-1 text-xs text-muted">({c.status === 'Finalised' ? 'awaiting receipt' : c.status}; read-only)</span></td><td /><td /><td className="py-4 text-right"><span className="rounded-md bg-[#FEF6DC] px-3 py-1.5">{money(c.amount)}</span></td><td /></tr>)}
              {sum.giveBacks > 0 && <tr className="border-b border-line">
                <td className="py-5">Less: give-backs <span className="ml-1 text-xs text-muted">(agreed rows, from before 7 Dec)</span></td><td /><td /><td className="py-5 text-right">− {money(sum.giveBacks)}</td><td />
              </tr>}
              {sum.disputed > 0 && <tr className="border-b border-line text-wa"><td className="py-4">Disputed, not deducted</td><td /><td /><td className="py-4 text-right">{money(sum.disputed)}</td><td /></tr>}
              <tr className="border-b border-line">
                <td className="py-5">Previous balance brought forward{editable ? <span className="ml-2 text-xs text-muted">(carried from the last Completed SOA; editable while Draft)</span> : null}</td><td /><td />
                <td className="py-4 text-right">{editable ? <OpeningInput m={m} onSave={(v) => call('soa_set_opening', { p_month: m.id, p_amount: v }, 'Previous balance saved.')} /> : <span className="rounded-md bg-[#FEF6DC] px-3 py-1.5">{m.opening_balance === null ? '—' : money(m.opening_balance)}</span>}</td><td />
              </tr>
              <tr><td className="py-5 text-[20px] font-bold text-acc">NET PAYABLE</td><td /><td /><td className="py-5 text-right text-[20px] font-bold text-acc">{m.opening_balance === null ? '—' : money(sum.net)}</td><td /></tr>
            </tbody>
          </table>
          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-5">
            {([['OK', counts.matching, 'var(--ok)'], ['OVER', counts.above, 'var(--er)'], ['UNDER', counts.below, 'var(--wa)'], ['NO RATE', counts.noRate, 'var(--wa)'], ['NOT MATCHED', counts.notMatched, 'var(--mut)']] as const).map(([l, n, c]) => (
              <button key={l} onClick={() => setTab(l === 'NOT MATCHED' ? 'unmatched' : 'A')} className="rounded-[14px] bg-surface-2 p-5 text-left"><p className="text-[13px] font-semibold" style={{ color: c }}>{l}</p><p className="mt-1 text-[30px] font-bold" style={{ color: c }}>{n}</p></button>
            ))}
          </div>
          {m.receipt_path && <p className="mt-5 text-sm">Payment receipt: <button className="font-semibold text-acc hover:underline" onClick={() => void openReceipt()}>{m.receipt_name ?? 'receipt'}</button> <span className="text-muted">attached {fmtDate(m.receipt_at)}</span></p>}
          {m.status === 'Finalised' && !m.receipt_path && <p className="mt-5 rounded-md bg-was px-3 py-2 text-sm text-wa">Finalised, awaiting the payment receipt. Upload it, then press Complete.</p>}
          {uploads.length > 0 && (
            <div className="mt-6 border-t border-line pt-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Uploaded statements</p>
              <ul className="mt-2 space-y-1.5 text-sm">{uploads.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center gap-3"><span className="font-medium">{u.file_name}</span><span className="text-muted">{u.rows_added} lines · {u.rows_not_matched} not matched · {u.uploaded_by ?? '—'} · {fmtDateTime(u.uploaded_at)}</span>
                  {u.storage_path && <button className="text-xs font-semibold text-acc hover:underline" onClick={async () => { const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(u.storage_path as string, 120, { download: u.file_name }); if (data) window.open(data.signedUrl, '_blank') }}>Download original</button>}
                  {editable && <button className="text-xs text-red-600 hover:underline" onClick={() => { if (window.confirm('Remove this upload and all its lines?')) void call('soa_remove_upload', { p_upload: u.id }, 'Upload removed with its lines.') }}>Remove upload</button>}</li>))}</ul></div>
          )}
          {log.length > 0 && (
            <div className="mt-6 border-t border-line pt-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted">History</p>
              <ul className="mt-2 space-y-1 text-sm">{log.map((x) => <li key={x.id}><span className="text-muted">{fmtDateTime(x.at)} · {x.by_name ?? '—'} ·</span> {x.kind === 'reopen' || x.kind === 'reopen_completed' ? `Reopened: ${x.reason}` : x.kind === 'chain' ? `${x.reason} (brought forward ${x.old_opening === null ? '—' : money(Number(x.old_opening))} to ${x.new_opening === null ? '—' : money(Number(x.new_opening))})` : x.reason}</li>)}</ul></div>
          )}
        </div>
      )}

      <div className={showAgreement ? 'grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]' : ''}>
        <div className="min-w-0">
          {(tab === 'A' || tab === 'B' || tab === 'C' || tab === 'E') && (
            <SectionTab key={tab} section={tab} lines={lines} editable={editable} refs={refs} dups={dups} busy={busy} onAddRow={addRow}
              onAccept={(id, why, on) => call('soa_accept_line', { p_line: id, p_reason: why, p_on: on }, on ? 'Difference accepted.' : 'Acceptance undone.')}
              onDelete={(id) => call('soa_delete_line', { p_line: id }, 'Line deleted.')} />
          )}
          {tab === 'bookings' && <SoaBookingsTab agentId={agentId} agentName={agent} monthStart={monthStart} month={m} editable={!m || editable} onChanged={() => void load()} rows={bk.rows} totals={bk.totals} error={bk.error} open={openFf} />}
          {tab === 'bills' && <PurchaseBillsTab agentId={agentId} month={monthStart} />}
          {tab === 'giveback' && <GivebackTab month={m} agentName={agent} rows={gbs} refs={refs} onChanged={load} onMsg={(ok, text) => setMsg({ ok, text })} />}
          {tab === 'D' && <DdTab dd={dd} refs={refs} editable={editable} busy={busy} onRefresh={() => void call('soa_refresh', { p_month: m.id }, 'Containers refreshed from the bookings.')} onSave={(id, slabs, c) => call('soa_set_dd_slabs', { p_id: id, p_slabs: slabs, p_commission: c }, 'Slabs saved.')} />}
          {tab === 'unmatched' && <UnmatchedTab lines={lines} editable={editable} busy={busy}
            onLink={async (id, ref) => { const ff = await bookingId(ref); if (!ff) { setMsg({ ok: false, text: 'No booking with that number in this company.' }); return false } return call('soa_link_line', { p_line: id, p_ff: ff }, 'Line linked to the booking.') }}
            onOverhead={(id, why, on) => call('soa_set_overhead', { p_line: id, p_reason: why, p_on: on }, on ? 'Marked Overhead.' : 'Overhead mark removed.')} />}
        </div>
        {showAgreement && <AgreementPanel agentId={agentId} monthStart={monthStart} />}
      </div>

      {confirming && (
        <Modal title={`Finalise ${monthTitle(ym)}?`} onClose={() => setConfirming(false)}>
          <p className="text-sm text-body">This runs the checks (every line matched or marked Overhead, every NO RATE accepted or fixed) and makes the SOA read-only, awaiting the payment receipt. An Admin can reopen it with a reason. Net payable: {m.opening_balance === null ? 'type the previous balance first' : money(sum.net)}.</p>
          {gbs.some((g) => g.dispute_status === 'Disputed') && (
            <div className="mt-3 rounded-md bg-was px-3 py-2 text-sm text-wa">
              <p className="font-semibold">Disputed give-backs (not deducted):</p>
              <ul className="list-disc pl-5">{gbs.filter((g) => g.dispute_status === 'Disputed').map((g) => <li key={g.id}>{g.booking_ref ?? g.container_no} · {money(g.owed_amount)}{g.dispute_note ? ` · ${g.dispute_note}` : ''}</li>)}</ul>
              <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={withDisputed} onChange={(e) => setWithDisputed(e.target.checked)} />Finalise with disputed rows (they carry to next month as Disputed)</label>
            </div>
          )}
          {carry.length > 0 && <p className="mt-3 text-sm text-muted">Brought forward: {carry.map((c) => `${monthTitle(c.month.slice(0, 7))} ${money(c.amount)}`).join(', ')}. This SOA's receipt must cover them; those SOAs close when this one is Completed.</p>}
          <div className="mt-5 flex justify-end gap-3"><button className={btn} onClick={() => setConfirming(false)}>Cancel</button>
            <button className={primary} disabled={gbs.some((g) => g.dispute_status === 'Disputed') && !withDisputed} onClick={async () => { setConfirming(false); await call('soa_finalise', { p_month: m.id, p_with_disputed: withDisputed }, 'Finalised, awaiting the payment receipt.') }}>Finalise</button></div>
        </Modal>
      )}
      {reopening && (
        <Modal title={`Reopen ${monthTitle(ym)}?`} onClose={() => setReopening(null)}>
          {m.status === 'Completed' && <p className="mb-3 rounded-md bg-was px-3 py-2 text-sm text-wa">A Completed SOA needs a second Admin to approve the reopening. It stays Completed until they do.</p>}
          {reopening.later.length > 0 && <p className="mb-3 rounded-md bg-was px-3 py-2 text-sm text-wa">{reopening.later.join(' and ')} {reopening.later.length === 1 ? 'is' : 'are'} Finalised or Completed; their brought-forward balance will change when this month is completed again. Those changes are logged too.</p>}
          <input className={`${input} w-full`} placeholder="Reason for reopening (required, logged)" value={reopening.reason} onChange={(e) => setReopening({ ...reopening, reason: e.target.value })} />
          <div className="mt-5 flex justify-end gap-3"><button className={btn} onClick={() => setReopening(null)}>Cancel</button>
            <button className={primary} disabled={!reopening.reason.trim()} onClick={async () => {
              const why = reopening.reason; setReopening(null); setBusy(true); setMsg(null)
              const { data, error } = await supabase.rpc('soa_reopen', { p_month: m.id, p_reason: why })
              setBusy(false)
              if (error) { setMsg({ ok: false, text: error.message }); return }
              setMsg({ ok: true, text: data === 'approval' ? 'Sent to a second Admin for approval (Approvals). The SOA stays Completed until they approve.' : 'Reopened. Finalise again when the changes are done.' }); await load()
            }}>{m.status === 'Completed' ? 'Ask a second Admin' : 'Reopen'}</button></div>
        </Modal>
      )}
      {noCarry !== null && (
        <Modal title="Do not carry forward" onClose={() => setNoCarry(null)}>
          <p className="mb-3 text-sm text-muted">The unsettled amount of {monthTitle(ym)} is left out of the next SOA and shown here as Excluded by Admin. A second Admin approves when one exists.</p>
          <input className={`${input} w-full`} placeholder="Reason (required, for example: paid by other means)" value={noCarry} onChange={(e) => setNoCarry(e.target.value)} />
          <div className="mt-5 flex justify-end gap-3"><button className={btn} onClick={() => setNoCarry(null)}>Cancel</button>
            <button className={primary} disabled={!noCarry.trim()} onClick={async () => {
              const why = noCarry; setNoCarry(null); setBusy(true); setMsg(null)
              const { data, error } = await supabase.rpc('soa_no_carry', { p_month: m.id, p_reason: why })
              setBusy(false)
              if (error) { setMsg({ ok: false, text: error.message }); return }
              setMsg({ ok: true, text: data === 'approval' ? 'Sent to a second Admin for approval (Approvals).' : 'Excluded from carry-forward.' }); await load()
            }}>Confirm</button></div>
        </Modal>
      )}
      {receipting && <ReceiptDialog tenantKey={`${useAuthStore.getState().activeCompanyId}/soa/${agentId}`} monthId={m.id} onClose={() => setReceipting(false)} onDone={() => { setReceipting(false); setMsg({ ok: true, text: 'Receipt attached. You can now press Complete.' }); void load() }} />}
      {uploading && <UploadDialog agentId={agentId} monthId={m.id} ports={[]} onClose={() => setUploading(false)} onDone={(t) => { setUploading(false); setMsg({ ok: true, text: t }); void load() }} />}
    </div>
  )
}

export function ReceiptDialog({ tenantKey, monthId, onClose, onDone }: { tenantKey: string; monthId: string; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async () => {
    if (!file) return
    if (file.size > 15 * 1024 * 1024) { setErr('The file is over 15 MB.'); return }
    setBusy(true); setErr('')
    const path = `${tenantKey}/receipt-${monthId.slice(0, 8)}-${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_')}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { upsert: false, contentType: file.type || 'application/octet-stream' })
    if (up.error) { setBusy(false); setErr(up.error.message); return }
    const { error } = await supabase.rpc('soa_attach_receipt', { p_month: monthId, p_path: path, p_name: file.name })
    setBusy(false)
    if (error) { await supabase.storage.from('ff-doc-files').remove([path]); setErr(error.message); return }
    onDone()
  }
  return (
    <Modal title="Upload payment receipt" onClose={onClose}>
      <p className="mb-3 text-sm text-muted">The proof that this SOA was paid or settled (PDF, JPG, PNG, or Excel). It is needed before the SOA can be Completed.</p>
      <input type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      <div className="mt-5 flex justify-end gap-3"><button className={btn} onClick={onClose}>Cancel</button><button className={primary} disabled={!file || busy} onClick={() => void go()}>{busy ? 'Uploading…' : 'Attach receipt'}</button></div>
    </Modal>
  )
}

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`w-full ${wide ? 'max-w-4xl' : 'max-w-md'} rounded-[16px] bg-surface p-6`}><h3 className="mb-3 text-lg font-bold">{title}</h3>{children}</div>
    </div>
  )
}

function OpeningInput({ m, onSave }: { m: SoaMonth; onSave: (v: number) => void }) {
  const [v, setV] = useState(m.opening_balance === null ? '' : String(m.opening_balance))
  return <span className="inline-flex items-center gap-2"><input className={`${input} w-32 bg-[#FEF6DC] text-right`} inputMode="decimal" placeholder="0.00" value={v} onChange={(e) => setV(e.target.value)} /><button className="text-sm font-semibold text-acc" onClick={() => { const n = Number(v); if (Number.isFinite(n) && v.trim() !== '') onSave(n) }}>Save</button></span>
}

/* ── Upload statement: choose a file, map columns (remembered per agent), preview, import ───────────── */
const FIELDS: [string, string, boolean][] = [
  ['booking_no', 'Booking no.', false], ['bl_no', 'BL no.', false], ['container_no', 'Container no.', false], ['charge', 'Charge', true], ['container', 'Container type', false],
  ['qty', 'Quantity', false], ['amount', 'Amount', true], ['kind', 'Debit / credit or collection / expense', false], ['port', 'Port', false], ['date', 'Date', false], ['currency', 'Currency', false],
]
interface Parsed { row: number; booking_no: string; bl_no: string; charge: string; container: string; qty: string; amount: string; kind: string; port: string; date: string; currency: string }

function UploadDialog({ agentId, monthId, onClose, onDone }: { agentId: string; monthId: string; ports: string[]; onClose: () => void; onDone: (text: string) => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [table, setTable] = useState<string[][] | null>(null)
  const [map, setMap] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState(false)
  const [step, setStep] = useState<'file' | 'map' | 'preview'>('file')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [matched, setMatched] = useState<{ byRef: Set<string>; byBl: Set<string> }>({ byRef: new Set(), byBl: new Set() })
  useEffect(() => { void supabase.from('soa_column_maps').select('mapping').eq('agent_id', agentId).maybeSingle().then(({ data }) => { if (data) { setMap((data as { mapping: Record<string, string> }).mapping); setSaved(true) } }) }, [agentId])
  const header = table?.[0]?.map((h) => String(h ?? '').trim()) ?? []

  const pick = async (f: File | null) => {
    setErr(''); setFile(f); if (!f) return
    try {
      const t = await readStatement(f)
      if (t.length < 2) { setErr('The file has no data rows.'); return }
      setTable(t); setStep(saved && Object.values(map).every((h) => !h || t[0].map((x) => String(x ?? '').trim()).includes(h)) ? 'preview' : 'map')
      if (saved) await buildMatches(t)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not read the file.') }
  }
  const parse = (t: string[][]): { ok: Parsed[]; refused: { row: number; why: string }[] } => {
    const ok: Parsed[] = [], refused: { row: number; why: string }[] = []
    const head = (t[0] ?? []).map((h) => String(h ?? '').trim())
    const col = (name: string) => (map[name] ? head.indexOf(map[name]) : -1)
    t.slice(1).forEach((r, i) => {
      const get = (n: string) => (col(n) >= 0 ? String(r[col(n)] ?? '').trim() : '')
      const rowNo = i + 2
      const amount = get('amount').replace(/[$,\s]/g, '')
      const cur = (get('currency') || 'USD').toUpperCase()
      if (!r.some((x) => String(x ?? '').trim())) return
      if (amount === '' || !Number.isFinite(Number(amount)) || Number(amount) < 0) { refused.push({ row: rowNo, why: `amount "${get('amount')}" is not a valid positive number` }); return }
      if (cur !== 'USD' && cur !== 'US$' && cur !== 'USD$') { refused.push({ row: rowNo, why: `currency ${cur} (USD only)` }); return }
      ok.push({ row: rowNo, booking_no: get('booking_no'), bl_no: get('bl_no'), charge: get('charge'), container: get('container'), qty: get('qty').replace(/,/g, ''), amount, kind: get('kind'), port: get('port'), date: toIsoDate(get('date')), currency: 'USD' })
    })
    return { ok, refused }
  }
  const buildMatches = async (t: string[][]) => {
    const { ok } = parse(t)
    const refs = [...new Set(ok.map((r) => r.booking_no).filter(Boolean))], bls = [...new Set(ok.map((r) => r.bl_no).filter(Boolean))]
    const byRef = new Set<string>(), byBl = new Set<string>()
    if (refs.length) { const { data } = await supabase.from('ff_shipments').select('ref').is('deleted_at', null).in('ref', refs.slice(0, 500)); for (const s of (data as { ref: string }[]) ?? []) byRef.add(s.ref.toLowerCase()) }
    if (bls.length) { const { data } = await supabase.from('ff_shipments').select('hbl_no, mbl_no').is('deleted_at', null).or(`hbl_no.in.(${bls.slice(0, 200).map((b) => `"${b}"`).join(',')}),mbl_no.in.(${bls.slice(0, 200).map((b) => `"${b}"`).join(',')})`); for (const s of (data as { hbl_no: string | null; mbl_no: string | null }[]) ?? []) { if (s.hbl_no) byBl.add(s.hbl_no.toLowerCase()); if (s.mbl_no) byBl.add(s.mbl_no.toLowerCase()) } }
    setMatched({ byRef, byBl })
  }
  // matching is looked up whenever the preview is showing: the file, the mapping or the step may have changed since the last lookup
  useEffect(() => { if (table && step === 'preview') void buildMatches(table) }, [table, step, map]) // eslint-disable-line react-hooks/exhaustive-deps
  const parsed = table && step === 'preview' ? parse(table) : null
  const isMatched = (r: Parsed) => (r.booking_no && matched.byRef.has(r.booking_no.toLowerCase())) || (r.bl_no && matched.byBl.has(r.bl_no.toLowerCase()))
  const nm = parsed ? parsed.ok.filter((r) => !isMatched(r)).length : 0

  const doImport = async () => {
    if (!file || !parsed) return
    setBusy(true); setErr('')
    const checksum = await sha256Hex(file)
    const tenant = useAuthStore.getState().activeCompanyId
    const path = `${tenant}/soa/${agentId}/${checksum.slice(0, 16)}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_')}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { upsert: false, contentType: file.type || 'application/octet-stream' })
    const stored = up.error ? '' : path
    await supabase.rpc('soa_save_mapping', { p_agent: agentId, p_mapping: map })
    const { data, error } = await supabase.rpc('soa_import', { p: { month_id: monthId, file_name: file.name, checksum, storage_path: stored, rows: parsed.ok } })
    setBusy(false)
    if (error) { if (stored) await supabase.storage.from('ff-doc-files').remove([stored]); setErr(error.message); return }
    const res = data as { added: number; not_matched: number }
    onDone(`Imported ${res.added} lines (${res.not_matched} not matched). ${parsed.refused.length ? `${parsed.refused.length} rows were refused.` : ''}`)
  }

  return (
    <Modal title="Upload statement" onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        <p className="text-muted">The agent's own Excel statement (.xlsx or .csv, USD only). Lines are matched to our bookings by booking number, else BL number. Admin only.</p>
        <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
        {err && <p className="text-red-600">{err}</p>}
        {table && step === 'map' && (
          <div className="space-y-2">
            <p className="font-semibold">Match the file's columns to the line fields{saved ? ' (your saved mapping did not fit this file)' : ' (saved for this agent)'}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{FIELDS.map(([k, label, req]) => (
              <label key={k} className="flex items-center gap-2"><span className="w-56 text-body">{label}{req ? ' *' : ''}</span>
                <select className={`${input} flex-1`} value={map[k] ?? ''} onChange={(e) => setMap({ ...map, [k]: e.target.value })}><option value="">(none)</option>{header.map((h, i) => <option key={i} value={h}>{h || `Column ${i + 1}`}</option>)}</select></label>))}</div>
            <button className={primary} disabled={!map.charge || !map.amount || (!map.booking_no && !map.bl_no)} onClick={async () => { setStep('preview'); await buildMatches(table) }}>Preview</button>
            {(!map.booking_no && !map.bl_no) && <p className="text-xs text-muted">Map a booking no. or BL no. column so lines can be matched.</p>}
          </div>
        )}
        {parsed && step === 'preview' && (
          <div className="space-y-3">
            <p><b>{parsed.ok.length}</b> rows to add · <b>{parsed.ok.length - nm}</b> matched · <b className="text-muted">{nm}</b> not matched · <b className={parsed.refused.length ? 'text-red-600' : ''}>{parsed.refused.length}</b> refused</p>
            {parsed.refused.length > 0 && <ul className="max-h-28 overflow-y-auto rounded-md bg-red-50 p-2 text-xs text-red-700">{parsed.refused.map((r) => <li key={r.row}>Row {r.row}: {r.why}</li>)}</ul>}
            <div className="max-h-56 overflow-auto rounded-md border border-line"><table className="w-full text-xs"><thead><tr className="bg-surface-2 text-left"><th className="p-1.5">Row</th><th>Booking</th><th>BL</th><th>Charge</th><th>Container</th><th className="text-right">Amount</th><th className="pl-3">Match</th></tr></thead>
              <tbody>{parsed.ok.slice(0, 200).map((r) => <tr key={r.row} className="border-t border-line"><td className="p-1.5">{r.row}</td><td>{r.booking_no}</td><td>{r.bl_no}</td><td>{r.charge}</td><td>{r.container}</td><td className="text-right">{money(Number(r.amount))}</td><td className={`pl-3 font-semibold ${isMatched(r) ? 'text-ok' : 'text-muted'}`}>{isMatched(r) ? 'Matched' : 'Not matched'}</td></tr>)}</tbody></table></div>
            <div className="flex gap-3"><button className={primary} disabled={busy || parsed.ok.length === 0} onClick={() => void doImport()}>{busy ? 'Importing…' : `Import ${parsed.ok.length} lines`}</button><button className={btn} onClick={() => setStep('map')}>Edit mapping</button></div>
          </div>
        )}
      </div>
    </Modal>
  )
}
