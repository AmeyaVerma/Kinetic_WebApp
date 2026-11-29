import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind } from '../../lib/company'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { SECTIONS, SECTION_NAME, monthTitle, saveCsv, statusCounts, summarise, type SoaAgreement, type SoaAgreementDd, type SoaDdRow, type SoaLine, type SoaMonth, type SoaRate, type SoaSection } from '../../lib/soa'

const card = 'rounded-[18px] border border-[#DCE3EF] bg-white'
const btn = 'h-[44px] rounded-[10px] border border-[#CBD5E5] bg-white px-6 text-[15px] font-medium text-[#1C2B4A] disabled:opacity-50'
const input = 'h-9 rounded-[8px] border border-[#CBD5E5] bg-white px-3 text-sm'
const TABS = [['summary', 'Summary'], ['rates', 'Agreed Rates'], ['lines', 'Charge Lines'], ['dd', 'Detention & Demurrage']] as const
const STATUS_COLOUR = { Matching: '#15803D', 'Above agreed': '#DC2626', 'No agreed rate': '#B7791F' } as const

/** Statement of Account, Screen 2 (Admin only): one agent's month. Summary, Agreed Rates, Charge Lines and Detention & Demurrage. */
export function SoaMonthPage() {
  const kind = useCompanyKind()
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const { agentId = '', month: ym = '' } = useParams()
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('summary')
  const [filter, setFilter] = useState<'' | 'Matching' | 'Above agreed' | 'No agreed rate'>('')
  const [m, setM] = useState<SoaMonth | null>(null)
  const [agent, setAgent] = useState('')
  const [lines, setLines] = useState<SoaLine[]>([])
  const [dd, setDd] = useState<SoaDdRow[]>([])
  const [agreements, setAgreements] = useState<SoaAgreement[]>([])
  const [rates, setRates] = useState<SoaRate[]>([])
  const [ddTerms, setDdTerms] = useState<SoaAgreementDd[]>([])
  const [refs, setRefs] = useState<Map<string, string>>(new Map())
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const monthStart = `${ym}-01`

  const load = useCallback(async () => {
    const { data: mm } = await supabase.from('soa_months').select('*').eq('agent_id', agentId).eq('month', monthStart).maybeSingle()
    if (!mm) { setM(null); return }
    const month = mm as SoaMonth
    setM({ ...month, opening_balance: month.opening_balance === null ? null : Number(month.opening_balance), net_payable: month.net_payable === null ? null : Number(month.net_payable) })
    const [{ data: ag }, { data: ls }, { data: ds }, { data: agr }] = await Promise.all([
      supabase.from('agents').select('name').eq('id', agentId).maybeSingle(),
      supabase.from('soa_lines').select('*').eq('month_id', month.id).order('section').order('created_at'),
      supabase.from('soa_dd').select('*').eq('month_id', month.id).order('container_no'),
      supabase.from('soa_agreements').select('*').eq('agent_id', agentId).order('valid_from', { ascending: false }),
    ])
    setAgent((ag as { name: string } | null)?.name ?? '')
    const L = ((ls as SoaLine[]) ?? []).map((l) => ({ ...l, billed_usd: Number(l.billed_usd), agreed_usd: l.agreed_usd === null ? null : Number(l.agreed_usd), qty: Number(l.qty) }))
    setLines(L)
    setDd(((ds as SoaDdRow[]) ?? []).map((d) => ({ ...d, amount: d.amount === null ? null : Number(d.amount) })))
    const A = (agr as SoaAgreement[]) ?? []
    setAgreements(A)
    if (A.length) {
      const ids = A.map((a) => a.id)
      const [{ data: rs }, { data: dt }] = await Promise.all([supabase.from('soa_agreement_rates').select('*').in('agreement_id', ids), supabase.from('soa_agreement_dd').select('*').in('agreement_id', ids)])
      setRates(((rs as SoaRate[]) ?? []).map((r) => ({ ...r, rate: Number(r.rate) })))
      setDdTerms(((dt as SoaAgreementDd[]) ?? []).map((d) => ({ ...d, rate_per_day: Number(d.rate_per_day) })))
    }
    const sids = [...new Set(L.map((l) => l.ff_shipment_id).filter(Boolean) as string[])]
    if (sids.length) { const { data: ss } = await supabase.from('ff_shipments').select('id, ref').in('id', sids); setRefs(new Map(((ss as { id: string; ref: string }[]) ?? []).map((s) => [s.id, s.ref]))) }
  }, [agentId, monthStart])
  useEffect(() => { void load() }, [load])

  const final = m?.status === 'Final'
  const sum = useMemo(() => summarise(lines, m?.opening_balance ?? null), [lines, m?.opening_balance])
  const counts = useMemo(() => statusCounts(lines), [lines])
  // the agreement that applies to this month (valid on its first day)
  const agreement = agreements.find((a) => a.valid_from <= monthStart && (!a.valid_to || a.valid_to >= monthStart)) ?? null

  if (kind !== 'rks' || role !== 'admin') return <Navigate to="/home" replace />

  const call = async (fn: string, args: Record<string, unknown>, ok = 'Saved.') => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return false }
    setMsg({ ok: true, text: ok }); await load(); return true
  }
  const diff = (l: SoaLine) => (l.agreed_usd === null ? null : Math.round((l.billed_usd - l.agreed_usd) * 100) / 100)
  const lineRows = () => lines.map((l) => [refs.get(l.ff_shipment_id ?? '') ?? '—', l.section, l.charge, l.container ? `${l.container}'` : '', money(l.billed_usd), l.agreed_usd === null ? '—' : money(l.agreed_usd), diff(l) === null ? '—' : money(diff(l) as number), l.status])

  const excel = () => saveCsv(`SOA-${agent}-${ym}`.replace(/\s+/g, '_'), [
    [`${agent} · ${monthTitle(ym)}`, m?.status ?? '', `agreement ref ${agreement?.ref ?? '—'}`], [],
    ['Section', 'Collections (USD)', 'Expenses (USD)', 'Balance (USD)', 'Lines to review'],
    ...sum.rows.map((r) => [`${r.section}. ${r.label}`, r.collections, r.expenses, r.balance, r.review]),
    ['Balance due to / from line', sum.collections, sum.expenses, sum.balance, ''], ['Previous balance brought forward', '', '', sum.opening, ''], ['NET PAYABLE', '', '', sum.net, ''], [],
    ['Shipment', 'Section', 'Charge', 'Container', 'Billed', 'Agreed', 'Difference', 'Status', 'Source', 'Note'],
    ...lines.map((l) => [refs.get(l.ff_shipment_id ?? '') ?? '', l.section, l.charge, l.container ?? '', l.billed_usd, l.agreed_usd, diff(l), l.status, l.source, l.note ?? '']),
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
          company: co.block, agent, monthTitle: monthTitle(ym), status: m?.status ?? 'Draft', agreementRef: agreement?.ref ?? '', finalisedBy: m?.finalised_by ?? '',
          summary: { rows: sum.rows.map((r) => ({ label: `${r.section}. ${r.label}`, collections: money(r.collections), expenses: money(r.expenses), balance: money(r.balance), review: String(r.review) })), collections: money(sum.collections), expenses: money(sum.expenses), balance: money(sum.balance), opening: money(sum.opening ?? 0), net: money(sum.net) },
          counts, lines: lineRows(), generatedOn: fmtDate(new Date()),
        },
      })
      const blob = await render(el as never).toBlob()
      window.open(URL.createObjectURL(blob), '_blank')
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not build the PDF' }) }
    setBusy(false)
  }

  if (!m) return <div className="py-16 text-center text-sm text-[#6B7A99]">This month is not open yet. <Link to="/soa" className="text-[#0B44B8] hover:underline">Back to the Statement of Account</Link> and press Go.</div>
  const shown = lines.filter((l) => !filter || l.status === filter)

  return (
    <div className="-m-1 space-y-6 rounded-[18px] bg-[#F4F7FC] p-6 text-[#1C2B4A]">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/soa" className="text-xs font-medium text-[#0B44B8] hover:underline">← Statement of Account</Link>
          <h1 className="mt-1 text-[34px] font-bold leading-tight text-[#14213D]">{agent} · {monthTitle(ym)}</h1>
          <p className="text-[14px] text-[#6B7A99]">{m.status} · agreement ref {agreement?.ref ?? 'none yet'}{final && m.finalised_by ? ` · finalised by ${m.finalised_by} on ${fmtDate(m.finalised_at)}` : ''}</p>
        </div>
        <div className="flex gap-3">
          <button className={btn} onClick={excel}>Excel</button>
          <button className={btn} disabled={busy} onClick={() => void pdf()}>PDF</button>
          {!final && <button className="h-[44px] rounded-[10px] bg-[#0B44B8] px-6 text-[15px] font-bold text-white disabled:opacity-50" disabled={busy} onClick={() => setConfirming(true)}>Finalise</button>}
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        {TABS.map(([k, label]) => <button key={k} onClick={() => setTab(k)} className={`rounded-full px-7 py-3 text-[16px] font-semibold ${tab === k ? 'bg-[#0B44B8] text-white' : 'bg-[#E4E9F3] text-[#6B7A99]'}`}>{label}</button>)}
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-[#15803D]' : 'text-red-600'}`}>{msg.text}</p>}

      {tab === 'summary' && (
        <div className={`${card} p-8`}>
          <table className="w-full text-left">
            <thead><tr className="border-b-2 border-[#DCE3EF] text-[13px] uppercase tracking-wide text-[#6B7A99]"><th className="py-4">Section</th><th className="py-4 text-right">Collections (USD)</th><th className="py-4 text-right">Expenses (USD)</th><th className="py-4 text-right">Balance (USD)</th><th className="py-4 text-right">Lines to review</th></tr></thead>
            <tbody className="text-[17px]">
              {sum.rows.map((r) => <tr key={r.section} className="border-b border-[#EEF1F8]"><td className="py-5">{r.section}. {r.label}</td><td className="py-5 text-right">{money(r.collections)}</td><td className="py-5 text-right">{money(r.expenses)}</td><td className="py-5 text-right">{money(r.balance)}</td><td className="py-5 text-right">{r.review}</td></tr>)}
              <tr className="border-t-2 border-[#DCE3EF] font-bold"><td className="py-5">Balance due to / from line</td><td className="py-5 text-right">{money(sum.collections)}</td><td className="py-5 text-right">{money(sum.expenses)}</td><td className="py-5 text-right">{money(sum.balance)}</td><td /></tr>
              <tr className="border-b border-[#EEF1F8]">
                <td className="py-5">Previous balance brought forward</td><td /><td />
                <td className="py-4 text-right">
                  {m.opening_balance !== null && !(m.opening_typed && !final) ? <span className="rounded-md bg-[#FEF6DC] px-3 py-1.5">{money(m.opening_balance)}</span> : <OpeningInput m={m} final={final} onSave={(v) => call('soa_set_opening', { p_month: m.id, p_amount: v }, 'Opening balance saved.')} />}
                </td><td />
              </tr>
              <tr><td className="py-5 text-[20px] font-bold text-[#0B44B8]">NET PAYABLE</td><td /><td /><td className="py-5 text-right text-[20px] font-bold text-[#0B44B8]">{m.opening_balance === null ? '—' : money(sum.net)}</td><td /></tr>
            </tbody>
          </table>
          <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-3">
            {([['Matching the agreement', counts.matching, '#15803D', 'Matching'], ['Billed above agreed', counts.above, '#DC2626', 'Above agreed'], ['No agreed rate', counts.noRate, '#B7791F', 'No agreed rate']] as const).map(([l, n, c, f]) => (
              <button key={l} onClick={() => { setFilter(f); setTab('lines') }} className="rounded-[14px] bg-[#F4F7FC] p-6 text-left"><p className="text-[15px]">{l}</p><p className="mt-1 text-[34px] font-bold" style={{ color: c }}>{n}</p></button>
            ))}
          </div>
          {!final && <div className="mt-4"><button className={btn} disabled={busy} onClick={() => void call('soa_refresh', { p_month: m.id }, 'Lines refreshed from the bookings, invoices, bills and the D&D tab.')}>Refresh lines</button></div>}
        </div>
      )}

      {tab === 'rates' && <RatesTab agentId={agentId} agreements={agreements} rates={rates} ddTerms={ddTerms} current={agreement} onSave={(p) => call('soa_save_agreement', { p: { agent_id: agentId, ...p } }, 'Agreement saved. Refresh lines to apply it.')} />}

      {tab === 'lines' && (
        <LinesTab lines={shown} all={lines} refs={refs} final={final} filter={filter} setFilter={setFilter} monthId={m.id} agentId={agentId} busy={busy}
          onMove={(id, s, why) => call('soa_move_line', { p_line: id, p_section: s, p_reason: why }, 'Line moved.')}
          onDelete={(id) => call('soa_delete_line', { p_line: id }, 'Line deleted.')}
          onAdd={(p) => call('soa_add_line', { p: { month_id: m.id, ...p } }, 'Line added.')}
          onBill={(p) => call('soa_add_bill', { p: { agent_id: agentId, ...p } }, 'Bill added. Refresh lines to bring it in.')} diff={diff} />
      )}

      {tab === 'dd' && (
        <div className={`${card} overflow-x-auto p-6`}>
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead><tr className="border-b border-[#DCE3EF] text-[12px] uppercase tracking-wide text-[#6B7A99]"><th className="py-3">Container</th><th className="py-3">Shipment</th><th className="py-3 text-right">Free days</th><th className="py-3 text-right">Days used</th><th className="py-3 text-right">Rate / day</th><th className="py-3 text-right">Amount (USD)</th></tr></thead>
            <tbody>
              {dd.map((d) => (
                <tr key={d.id} className="border-b border-[#EEF1F8]">
                  <td className="py-3 font-mono text-xs">{d.container_no}{d.container ? ` · ${d.container}'` : ''}</td><td className="py-3 text-xs">{refs.get(d.ff_shipment_id) ?? ''}</td>
                  <td className="py-3 text-right">{d.free_days ?? '—'}</td>
                  <td className="py-3 text-right">{final ? (d.days_used ?? '—') : <DaysInput value={d.days_used} onSave={(v) => call('soa_set_dd_days', { p_id: d.id, p_days: v }, 'Days saved.')} />}</td>
                  <td className="py-3 text-right">{d.rate_per_day === null ? '—' : money(Number(d.rate_per_day))}</td><td className="py-3 text-right font-medium">{d.amount === null ? '—' : money(d.amount)}</td>
                </tr>
              ))}
              {dd.length === 0 && <tr><td colSpan={6} className="py-10 text-center text-[#6B7A99]">No containers on this agent's bookings in this month. Free days and rates come from the agreement; days used come from the lifecycle (Arrived at POD to Empty returned) and can be typed while the month is Draft.</td></tr>}
              {dd.length > 0 && <tr className="border-t-2 border-[#DCE3EF] font-bold"><td className="py-3" colSpan={5}>Total (feeds section D)</td><td className="py-3 text-right">{money(dd.reduce((n, d) => n + (d.amount ?? 0), 0))}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-[16px] bg-white p-6">
            <h3 className="text-lg font-bold">Finalise {monthTitle(ym)}?</h3>
            <p className="mt-2 text-sm text-[#475569]">This locks the month for good. There is no reopen: a correction goes into next month as a manual line with a note. The net payable ({m.opening_balance === null ? 'type the previous balance first' : money(sum.net)}) carries forward to the next month.</p>
            <div className="mt-5 flex justify-end gap-3"><button className={btn} onClick={() => setConfirming(false)}>Cancel</button>
              <button className="h-[44px] rounded-[10px] bg-[#0B44B8] px-6 font-bold text-white" onClick={async () => { setConfirming(false); await call('soa_finalise', { p_month: m.id }, 'Finalised. The month is locked.') }}>Finalise</button></div>
          </div>
        </div>
      )}
    </div>
  )
}

function OpeningInput({ m, final, onSave }: { m: SoaMonth; final: boolean; onSave: (v: number) => void }) {
  const [v, setV] = useState(m.opening_balance === null ? '' : String(m.opening_balance))
  if (final) return <span>{m.opening_balance === null ? '—' : money(m.opening_balance)}</span>
  return <span className="inline-flex items-center gap-2"><input className={`${input} w-32 bg-[#FEF6DC] text-right`} inputMode="decimal" placeholder="0.00" value={v} onChange={(e) => setV(e.target.value)} /><button className="text-sm font-semibold text-[#0B44B8]" onClick={() => { const n = Number(v); if (Number.isFinite(n) && v.trim() !== '') onSave(n) }}>Save</button></span>
}
function DaysInput({ value, onSave }: { value: number | null; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(value === null ? '' : String(value))
  useEffect(() => { setV(value === null ? '' : String(value)) }, [value])
  return <input className={`${input} w-20 text-right`} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const n = v.trim() === '' ? null : Number(v); if (n === value || (n !== null && !Number.isInteger(n))) return; onSave(n) }} />
}

function RatesTab({ agentId, agreements, rates, ddTerms, current, onSave }: {
  agentId: string; agreements: SoaAgreement[]; rates: SoaRate[]; ddTerms: SoaAgreementDd[]; current: SoaAgreement | null
  onSave: (p: Record<string, unknown>) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [ref, setRef] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [rows, setRows] = useState([{ charge_name: '', container: '20', rate: '' }])
  const [ddRows, setDdRows] = useState([{ container: '20', free_days: '', rate_per_day: '' }, { container: '40', free_days: '', rate_per_day: '' }])
  const show = (a: SoaAgreement) => (
    <div key={a.id} className="mb-5 last:mb-0">
      <p className="text-[15px] font-bold">{a.ref} {a.id === current?.id && <span className="ml-2 rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] text-[#15803D]">applies this month</span>}</p>
      <p className="text-xs text-[#6B7A99]">Valid {fmtDate(a.valid_from)} to {a.valid_to ? fmtDate(a.valid_to) : 'open'} · read-only</p>
      <table className="mt-2 w-full max-w-xl text-left text-sm"><thead><tr className="text-[12px] uppercase text-[#6B7A99]"><th className="py-1">Charge</th><th className="py-1">Container</th><th className="py-1 text-right">Agreed rate (USD)</th></tr></thead>
        <tbody>{rates.filter((r) => r.agreement_id === a.id).map((r) => <tr key={r.id} className="border-t border-[#EEF1F8]"><td className="py-1.5">{r.charge_name}</td><td>{r.container}'</td><td className="text-right">{money(r.rate)}</td></tr>)}</tbody></table>
      <p className="mt-2 text-xs text-[#6B7A99]">Detention and demurrage: {ddTerms.filter((d) => d.agreement_id === a.id).map((d) => `${d.container}' ${d.free_days} free days, USD ${money(d.rate_per_day)} per day`).join(' · ') || 'no terms'}</p>
    </div>
  )
  return (
    <div className={`${card} p-8`}>
      {agreements.length === 0 && <p className="text-sm text-[#6B7A99]">No agreement for this agent yet. Without one every line reads "No agreed rate".</p>}
      {agreements.map(show)}
      <div className="mt-5 border-t border-[#EEF1F8] pt-5">
        {!open ? <button className={btn} onClick={() => setOpen(true)}>New agreement</button> : (
          <div className="space-y-4">
            <p className="text-sm text-[#6B7A99]">A new agreement is made when rates change; the old one stays, read-only. It applies to bookings dated within its validity.</p>
            <div className="flex flex-wrap gap-3"><input className={input} placeholder="Reference e.g. LCL/KIL/2025" value={ref} onChange={(e) => setRef(e.target.value)} /><label className="text-xs text-[#6B7A99]">Valid from <input type="date" className={`${input} ml-1`} value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="text-xs text-[#6B7A99]">to <input type="date" className={`${input} ml-1`} value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
            <div className="space-y-2">{rows.map((r, i) => (
              <div key={i} className="flex flex-wrap gap-2"><input className={`${input} w-64`} placeholder="Charge (as named in Rates)" value={r.charge_name} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, charge_name: e.target.value } : x)))} />
                <select className={input} value={r.container} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, container: e.target.value } : x)))}><option value="20">20'</option><option value="40">40'</option></select>
                <input className={`${input} w-32 text-right`} placeholder="USD rate" inputMode="decimal" value={r.rate} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} /></div>))}
              <button className="text-sm font-semibold text-[#0B44B8]" onClick={() => setRows([...rows, { charge_name: '', container: '20', rate: '' }])}>+ Add a rate</button></div>
            <div className="space-y-2"><p className="text-xs font-semibold uppercase text-[#6B7A99]">Detention and demurrage</p>{ddRows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2"><span className="w-10 text-sm">{r.container}'</span><input className={`${input} w-28 text-right`} placeholder="Free days" inputMode="numeric" value={r.free_days} onChange={(e) => setDdRows(ddRows.map((x, j) => (j === i ? { ...x, free_days: e.target.value } : x)))} />
                <input className={`${input} w-36 text-right`} placeholder="USD per day" inputMode="decimal" value={r.rate_per_day} onChange={(e) => setDdRows(ddRows.map((x, j) => (j === i ? { ...x, rate_per_day: e.target.value } : x)))} /></div>))}</div>
            <div className="flex gap-3"><button className="h-10 rounded-[10px] bg-[#0B44B8] px-6 font-bold text-white" onClick={async () => {
              const ok = await onSave({ ref, valid_from: from, valid_to: to || null, rates: rows.filter((r) => r.charge_name.trim() && r.rate.trim()).map((r) => ({ charge_name: r.charge_name, container: r.container, rate: Number(r.rate) })), dd: ddRows.filter((r) => r.free_days.trim() && r.rate_per_day.trim()).map((r) => ({ container: r.container, free_days: Number(r.free_days), rate_per_day: Number(r.rate_per_day) })) })
              if (ok) setOpen(false)
            }}>Save agreement</button><button className={btn} onClick={() => setOpen(false)}>Cancel</button></div>
            <p className="hidden">{agentId}</p>
          </div>
        )}
      </div>
    </div>
  )
}

function LinesTab({ lines, all, refs, final, filter, setFilter, busy, onMove, onDelete, onAdd, onBill, diff }: {
  lines: SoaLine[]; all: SoaLine[]; refs: Map<string, string>; final: boolean; filter: string; setFilter: (f: '' | 'Matching' | 'Above agreed' | 'No agreed rate') => void; monthId: string; agentId: string; busy: boolean
  onMove: (id: string, s: SoaSection, why: string) => Promise<boolean>; onDelete: (id: string) => Promise<boolean>
  onAdd: (p: Record<string, unknown>) => Promise<boolean>; onBill: (p: Record<string, unknown>) => Promise<boolean>; diff: (l: SoaLine) => number | null
}) {
  const [add, setAdd] = useState(false)
  const [bill, setBill] = useState(false)
  const [d, setD] = useState({ section: 'A', kind: 'collection', charge: '', container: '', qty: '1', billed_usd: '', note: '' })
  const [b, setB] = useState({ bill_no: '', bill_date: '', charge: '', container: '', qty: '1', amount_usd: '', note: '' })
  return (
    <div className={`${card} p-6`}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select className={input} value={filter} onChange={(e) => setFilter(e.target.value as never)}><option value="">All statuses ({all.length})</option><option>Matching</option><option>Above agreed</option><option>No agreed rate</option></select>
        {!final && <button className={btn} onClick={() => setAdd((v) => !v)}>Add manual line</button>}
        {!final && <button className={btn} onClick={() => setBill((v) => !v)}>Add agent bill</button>}
      </div>
      {add && !final && (
        <div className="mb-4 flex flex-wrap gap-2 rounded-[12px] bg-[#F4F7FC] p-4">
          <select className={input} value={d.section} onChange={(e) => setD({ ...d, section: e.target.value })}>{SECTIONS.map(([s, n]) => <option key={s} value={s}>{s}. {n}</option>)}</select>
          <select className={input} value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value })}><option value="collection">Collection</option><option value="expense">Expense</option></select>
          <input className={`${input} w-52`} placeholder="Charge" value={d.charge} onChange={(e) => setD({ ...d, charge: e.target.value })} />
          <select className={input} value={d.container} onChange={(e) => setD({ ...d, container: e.target.value })}><option value="">Container</option><option value="20">20'</option><option value="40">40'</option></select>
          <input className={`${input} w-20 text-right`} placeholder="Qty" value={d.qty} onChange={(e) => setD({ ...d, qty: e.target.value })} />
          <input className={`${input} w-32 text-right`} placeholder="USD amount" inputMode="decimal" value={d.billed_usd} onChange={(e) => setD({ ...d, billed_usd: e.target.value })} />
          <input className={`${input} min-w-[16rem] flex-1`} placeholder="Note (required). For a correction, name the month corrected" value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} />
          <button className="h-9 rounded-[8px] bg-[#0B44B8] px-5 text-sm font-bold text-white" disabled={busy} onClick={async () => { if (await onAdd({ ...d, billed_usd: Number(d.billed_usd), qty: Number(d.qty) })) { setAdd(false); setD({ ...d, charge: '', billed_usd: '', note: '' }) } }}>Add line</button>
        </div>
      )}
      {bill && !final && (
        <div className="mb-4 flex flex-wrap gap-2 rounded-[12px] bg-[#F4F7FC] p-4">
          <input className={`${input} w-32`} placeholder="Bill no." value={b.bill_no} onChange={(e) => setB({ ...b, bill_no: e.target.value })} />
          <input type="date" className={input} value={b.bill_date} onChange={(e) => setB({ ...b, bill_date: e.target.value })} />
          <input className={`${input} w-48`} placeholder="Charge (as in the agreement)" value={b.charge} onChange={(e) => setB({ ...b, charge: e.target.value })} />
          <select className={input} value={b.container} onChange={(e) => setB({ ...b, container: e.target.value })}><option value="">Container</option><option value="20">20'</option><option value="40">40'</option></select>
          <input className={`${input} w-20 text-right`} placeholder="Qty" value={b.qty} onChange={(e) => setB({ ...b, qty: e.target.value })} />
          <input className={`${input} w-32 text-right`} placeholder="USD amount" inputMode="decimal" value={b.amount_usd} onChange={(e) => setB({ ...b, amount_usd: e.target.value })} />
          <button className="h-9 rounded-[8px] bg-[#0B44B8] px-5 text-sm font-bold text-white" disabled={busy} onClick={async () => { if (await onBill({ ...b, amount_usd: Number(b.amount_usd), qty: Number(b.qty), container: b.container || null, ff_shipment_id: null })) { setBill(false); setB({ ...b, bill_no: '', amount_usd: '', charge: '' }) } }}>Add bill</button>
          <p className="w-full text-[11px] text-[#6B7A99]">A bill without a booking goes to E. Other bills. The agent must be linked to its party first (Agents, General). USD only.</p>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[64rem] text-left text-sm">
          <thead><tr className="border-b border-[#DCE3EF] text-[12px] uppercase tracking-wide text-[#6B7A99]"><th className="py-3">Shipment</th><th className="py-3">Section</th><th className="py-3">Charge</th><th className="py-3">Container</th><th className="py-3 text-right">Billed</th><th className="py-3 text-right">Agreed</th><th className="py-3 text-right">Difference</th><th className="py-3 pl-4">Status</th><th className="py-3">Source</th><th /></tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className="border-b border-[#EEF1F8]" title={l.note ?? ''}>
                <td className="py-2.5 font-mono text-xs">{refs.get(l.ff_shipment_id ?? '') ?? '—'}</td>
                <td className="py-2.5">{final ? l.section : <select className={`${input} h-8`} value={l.section} onChange={(e) => { const why = window.prompt('Reason for moving this line (logged)') ?? ''; if (why.trim()) void onMove(l.id, e.target.value as SoaSection, why) }}>{SECTIONS.map(([s]) => <option key={s}>{s}</option>)}</select>}</td>
                <td className="py-2.5">{l.charge}<span className="ml-1 text-[11px] text-[#6B7A99]">{l.kind}</span></td><td className="py-2.5">{l.container ? `${l.container}'` : '—'}</td>
                <td className="py-2.5 text-right">{money(l.billed_usd)}</td><td className="py-2.5 text-right">{l.agreed_usd === null ? '—' : money(l.agreed_usd)}</td><td className="py-2.5 text-right">{diff(l) === null ? '—' : money(diff(l) as number)}</td>
                <td className="py-2.5 pl-4 font-semibold" style={{ color: STATUS_COLOUR[l.status] }}>{l.status}</td><td className="py-2.5 text-xs text-[#6B7A99]">{l.source}</td>
                <td className="py-2.5 text-right">{!final && l.source === 'manual' && <button className="text-xs text-red-600 hover:underline" onClick={() => void onDelete(l.id)}>Delete</button>}</td>
              </tr>
            ))}
            {lines.length === 0 && <tr><td colSpan={10} className="py-10 text-center text-[#6B7A99]">No charge lines{filter ? ' with that status' : ' yet'}. Collections come from the agent's Collect bookings and invoices, expenses from the agent's bills; add a manual line for anything else.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
