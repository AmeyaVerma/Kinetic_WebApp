import { logExport } from '../../lib/exportLog'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind } from '../../lib/company'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { readStatement, sha256Hex, toIsoDate } from '../../lib/spreadsheet'
import { SECTIONS, monthTitle, saveCsv, statusCounts, summarise, type SoaAgreement, type SoaAgreementDd, type SoaDdRow, type SoaLine, type SoaMonth, type SoaRate, type SoaSection } from '../../lib/soa'

const card = 'rounded-[18px] border border-line bg-surface'
const btn = 'h-[44px] rounded-[10px] border border-line bg-surface px-6 text-[15px] font-medium text-heading disabled:opacity-50'
const primary = 'h-[44px] rounded-[10px] bg-[#0B44B8] dark:bg-[#2F6BE0] px-6 text-[15px] font-bold text-white disabled:opacity-50'
const input = 'h-9 rounded-[8px] border border-line bg-surface px-3 text-sm text-heading'
const TABS = [['summary', 'Summary'], ['rates', 'Agreed Rates'], ['lines', 'Charge Lines'], ['dd', 'Detention & Demurrage']] as const
const STATUS_COLOUR: Record<string, string> = { Matching: '#15803D', 'Above agreed': '#DC2626', 'No agreed rate': '#B7791F', 'Not matched': '#6B7A99' }
type StatusFilter = '' | 'Matching' | 'Above agreed' | 'No agreed rate' | 'Not matched'
interface UploadRow { id: string; file_name: string; rows_added: number; rows_not_matched: number; uploaded_by: string | null; uploaded_at: string; storage_path: string | null }
interface ReopenRow { id: string; kind: string; reason: string | null; by_name: string | null; at: string; old_opening: number | null; new_opening: number | null }

/** Statement of Account, Screen 2 (Admin only): one agent's month across all its ports. */
export function SoaMonthPage() {
  const kind = useCompanyKind()
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const { agentId = '', month: ym = '' } = useParams()
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('summary')
  const [filter, setFilter] = useState<StatusFilter>('')
  const [port, setPort] = useState('')
  const [m, setM] = useState<SoaMonth | null>(null)
  const [agent, setAgent] = useState('')
  const [lines, setLines] = useState<SoaLine[]>([])
  const [dd, setDd] = useState<SoaDdRow[]>([])
  const [agreements, setAgreements] = useState<SoaAgreement[]>([])
  const [rates, setRates] = useState<SoaRate[]>([])
  const [ddTerms, setDdTerms] = useState<SoaAgreementDd[]>([])
  const [uploads, setUploads] = useState<UploadRow[]>([])
  const [log, setLog] = useState<ReopenRow[]>([])
  const [refs, setRefs] = useState<Map<string, string>>(new Map())
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [reopening, setReopening] = useState<{ reason: string; later: string[] } | null>(null)
  const [uploading, setUploading] = useState(false)
  const monthStart = `${ym}-01`

  const load = useCallback(async () => {
    const { data: mm } = await supabase.from('soa_months').select('*').eq('agent_id', agentId).eq('month', monthStart).maybeSingle()
    if (!mm) { setM(null); return }
    const month = mm as SoaMonth
    setM({ ...month, opening_balance: month.opening_balance === null ? null : Number(month.opening_balance), net_payable: month.net_payable === null ? null : Number(month.net_payable) })
    const [{ data: ag }, { data: ls }, { data: ds }, { data: agr }, { data: up }, { data: lg }] = await Promise.all([
      supabase.from('agents').select('name').eq('id', agentId).maybeSingle(),
      supabase.from('soa_lines').select('*').eq('month_id', month.id).order('section').order('created_at'),
      supabase.from('soa_dd').select('*').eq('month_id', month.id).order('container_no'),
      supabase.from('soa_agreements').select('*').eq('agent_id', agentId).order('valid_from', { ascending: false }),
      supabase.from('soa_uploads').select('id, file_name, rows_added, rows_not_matched, uploaded_by, uploaded_at, storage_path').eq('month_id', month.id).order('uploaded_at', { ascending: false }),
      supabase.from('soa_reopens').select('id, kind, reason, by_name, at, old_opening, new_opening').eq('month_id', month.id).order('at', { ascending: false }),
    ])
    setAgent((ag as { name: string } | null)?.name ?? '')
    const L = ((ls as SoaLine[]) ?? []).map((l) => ({ ...l, billed_usd: Number(l.billed_usd), agreed_usd: l.agreed_usd === null ? null : Number(l.agreed_usd), qty: Number(l.qty) }))
    setLines(L)
    setDd(((ds as SoaDdRow[]) ?? []).map((d) => ({ ...d, amount: d.amount === null ? null : Number(d.amount) })))
    setUploads((up as UploadRow[]) ?? [])
    setLog((lg as ReopenRow[]) ?? [])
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

  const editable = m?.status !== 'Final'
  const ports = useMemo(() => [...new Set([...lines.map((l) => l.port), ...agreements.map((a) => a.port)].filter(Boolean))].sort(), [lines, agreements])
  const portLines = useMemo(() => (port ? lines.filter((l) => l.port === port) : lines), [lines, port])
  const sum = useMemo(() => summarise(portLines, m?.opening_balance ?? null), [portLines, m?.opening_balance])
  const sumAll = useMemo(() => summarise(lines, m?.opening_balance ?? null), [lines, m?.opening_balance])
  const counts = useMemo(() => statusCounts(lines), [lines])
  const current = agreements.filter((a) => a.valid_from <= monthStart && (!a.valid_to || a.valid_to >= monthStart))
  const refText = current.length ? [...new Map(current.map((a) => [a.port, a.ref])).values()].join(', ') : 'none yet'

  if (kind !== 'rks' || role !== 'admin') return <Navigate to="/home" replace />

  const call = async (fn: string, args: Record<string, unknown>, ok = 'Saved.') => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return false }
    setMsg({ ok: true, text: ok }); await load(); return true
  }
  const diff = (l: SoaLine) => (l.agreed_usd === null ? null : Math.round((l.billed_usd - l.agreed_usd) * 100) / 100)
  const lineRows = () => lines.map((l) => [refs.get(l.ff_shipment_id ?? '') ?? '—', l.section, `${l.port ? l.port + ' · ' : ''}${l.charge}`, l.container ? `${l.container}'` : '', money(l.billed_usd), l.agreed_usd === null ? '—' : money(l.agreed_usd), diff(l) === null ? '—' : money(diff(l) as number), l.status])

  const excel = () => saveCsv(`SOA-${agent}-${ym}`.replace(/\s+/g, '_'), [
    [`${agent} · ${monthTitle(ym)}`, m?.status ?? '', `agreement ref ${refText}`], [],
    ['Section', 'Collections (USD)', 'Expenses (USD)', 'Balance (USD)', 'Lines to review'],
    ...sumAll.rows.map((r) => [`${r.section}. ${r.label}`, r.collections, r.expenses, r.balance, r.review]),
    ['Balance due to / from line', sumAll.collections, sumAll.expenses, sumAll.balance, ''], ['Previous balance brought forward', '', '', sumAll.opening, ''], ['NET PAYABLE', '', '', sumAll.net, ''], [],
    ['Port', 'Shipment', 'BL', 'Section', 'Charge', 'Container', 'Billed', 'Agreed', 'Difference', 'Status', 'Source', 'Note'],
    ...lines.map((l) => [l.port, refs.get(l.ff_shipment_id ?? '') ?? '', l.bl_no ?? '', l.section, l.charge, l.container ?? '', l.billed_usd, l.agreed_usd, diff(l), l.status, l.source, l.note ?? '']),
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
          company: co.block, agent, monthTitle: monthTitle(ym), status: m?.status ?? 'Draft', agreementRef: refText, finalisedBy: m?.finalised_by ?? '',
          summary: { rows: sumAll.rows.map((r) => ({ label: `${r.section}. ${r.label}`, collections: money(r.collections), expenses: money(r.expenses), balance: money(r.balance), review: String(r.review) })), collections: money(sumAll.collections), expenses: money(sumAll.expenses), balance: money(sumAll.balance), opening: money(sumAll.opening ?? 0), net: money(sumAll.net) },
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

  if (!m) return <div className="py-16 text-center text-sm text-muted">This month is not open yet. <Link to="/soa" className="text-[#0B44B8] dark:text-[#7DA8FF] hover:underline">Back to the Statement of Account</Link> and press Go.</div>
  const final = m.status === 'Final'
  const shown = lines.filter((l) => (!filter || l.status === filter) && (!port || l.port === port))

  return (
    <div className="-m-1 space-y-6 rounded-[18px] bg-surface-2 p-6 text-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/soa" className="text-xs font-medium text-[#0B44B8] dark:text-[#7DA8FF] hover:underline">← Statement of Account</Link>
          <h1 className="mt-1 text-2xl font-bold text-heading">{agent} · {monthTitle(ym)}</h1>
          <p className="text-[14px] text-muted">{m.status} · agreement ref {refText}{final && m.finalised_by ? ` · finalised by ${m.finalised_by} on ${fmtDate(m.finalised_at)}` : ''}</p>
        </div>
        <div className="flex gap-3">
          <button className={btn} onClick={excel}>Excel</button>
          <button className={btn} disabled={busy} onClick={() => void pdf()}>PDF</button>
          {final ? <button className={primary} disabled={busy} onClick={() => void askReopen()}>Reopen</button> : <button className={primary} disabled={busy} onClick={() => setConfirming(true)}>Finalise</button>}
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        {TABS.map(([k, label]) => <button key={k} onClick={() => setTab(k)} className={`rounded-full px-7 py-3 text-[16px] font-semibold ${tab === k ? 'bg-[#0B44B8] dark:bg-[#2F6BE0] text-white' : 'bg-surface-2 text-muted'}`}>{label}</button>)}
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-[#15803D]' : 'text-red-600'}`}>{msg.text}</p>}

      {tab === 'summary' && (
        <div className={`${card} p-8`}>
          {ports.length > 1 && (
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">Port:</span>
              {['', ...ports].map((p) => <button key={p || 'all'} onClick={() => setPort(p)} className={`rounded-full px-4 py-1.5 font-semibold ${port === p ? 'bg-[#0B44B8] dark:bg-[#2F6BE0] text-white' : 'bg-surface-2 text-muted'}`}>{p || 'All'}</button>)}</div>
          )}
          <table className="w-full text-left">
            <thead><tr className="border-b-2 border-line text-[13px] uppercase tracking-wide text-muted"><th className="py-4">Section</th><th className="py-4 text-right">Collections (USD)</th><th className="py-4 text-right">Expenses (USD)</th><th className="py-4 text-right">Balance (USD)</th><th className="py-4 text-right">Lines to review</th></tr></thead>
            <tbody className="text-[17px]">
              {sum.rows.map((r) => <tr key={r.section} className="border-b border-line"><td className="py-5">{r.section}. {r.label}</td><td className="py-5 text-right">{money(r.collections)}</td><td className="py-5 text-right">{money(r.expenses)}</td><td className="py-5 text-right">{money(r.balance)}</td><td className="py-5 text-right">{r.review}</td></tr>)}
              <tr className="border-t-2 border-line font-bold"><td className="py-5">Balance due to / from line</td><td className="py-5 text-right">{money(sum.collections)}</td><td className="py-5 text-right">{money(sum.expenses)}</td><td className="py-5 text-right">{money(sum.balance)}</td><td /></tr>
              <tr className="border-b border-line">
                <td className="py-5">Previous balance brought forward</td><td /><td />
                <td className="py-4 text-right">{m.opening_balance !== null && !(m.opening_typed && editable && false) ? <span className="rounded-md bg-[#FEF6DC] px-3 py-1.5">{money(m.opening_balance)}</span> : <OpeningInput m={m} onSave={(v) => call('soa_set_opening', { p_month: m.id, p_amount: v }, 'Opening balance saved.')} />}</td><td />
              </tr>
              <tr><td className="py-5 text-[20px] font-bold text-[#0B44B8] dark:text-[#7DA8FF]">NET PAYABLE{port ? ' (all ports)' : ''}</td><td /><td /><td className="py-5 text-right text-[20px] font-bold text-[#0B44B8] dark:text-[#7DA8FF]">{m.opening_balance === null ? '—' : money(sumAll.net)}</td><td /></tr>
            </tbody>
          </table>
          <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-3">
            {([['Matching the agreement', counts.matching, '#15803D', 'Matching'], ['Billed above agreed', counts.above, '#DC2626', 'Above agreed'], ['No agreed rate', counts.noRate, '#B7791F', 'No agreed rate']] as const).map(([l, n, c, f]) => (
              <button key={l} onClick={() => { setFilter(f); setTab('lines') }} className="rounded-[14px] bg-surface-2 p-6 text-left"><p className="text-[15px]">{l}</p><p className="mt-1 text-[34px] font-bold" style={{ color: c }}>{n}</p></button>
            ))}
          </div>
          <p className="mt-3 text-[14px] text-muted">{counts.notMatched} line{counts.notMatched === 1 ? '' : 's'} not matched to a booking. <button className="font-medium text-[#0B44B8] dark:text-[#7DA8FF] hover:underline" onClick={() => { setFilter('Not matched'); setTab('lines') }}>Show</button></p>
          {editable && <div className="mt-4"><button className={btn} disabled={busy} onClick={() => void call('soa_refresh', { p_month: m.id }, 'Detention and demurrage refreshed from the lines’ bookings.')}>Refresh D&amp;D</button></div>}
          {log.length > 0 && (
            <div className="mt-6 border-t border-line pt-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Reopen and recalculation log</p>
              <ul className="mt-2 space-y-1 text-sm">{log.map((x) => <li key={x.id}><span className="text-muted">{fmtDateTime(x.at)} · {x.by_name ?? '—'} ·</span> {x.kind === 'reopen' ? `Reopened: ${x.reason}` : `${x.reason} (brought forward ${x.old_opening === null ? '—' : money(Number(x.old_opening))} to ${x.new_opening === null ? '—' : money(Number(x.new_opening))})`}</li>)}</ul></div>
          )}
        </div>
      )}

      {tab === 'rates' && <RatesTab agents={agentId} agreements={agreements} rates={rates} ddTerms={ddTerms} current={current} onSave={(p) => call('soa_save_agreement', { p: { agent_id: agentId, ...p } }, 'Agreement saved. Lines already entered keep their status until they are saved again.')} />}

      {tab === 'lines' && (
        <LinesTab lines={shown} all={lines} refs={refs} editable={editable} filter={filter} setFilter={setFilter} port={port} setPort={setPort} ports={ports} busy={busy} uploads={uploads}
          onMove={(id, s, why) => call('soa_move_line', { p_line: id, p_section: s, p_reason: why }, 'Line moved.')}
          onDelete={(id) => call('soa_delete_line', { p_line: id }, 'Line deleted.')}
          onLink={async (id, ref) => { const { data } = await supabase.from('ff_shipments').select('id').ilike('ref', ref.trim()).is('deleted_at', null).limit(1); const s = (data as { id: string }[] | null)?.[0]; if (!s) { setMsg({ ok: false, text: 'No booking with that number in this company.' }); return false } return call('soa_link_line', { p_line: id, p_ff: s.id }, 'Line linked to the booking.') }}
          onAdd={async (p) => { let ff: string | null = null; if (p.booking_ref) { const { data } = await supabase.from('ff_shipments').select('id').ilike('ref', String(p.booking_ref).trim()).is('deleted_at', null).limit(1); ff = (data as { id: string }[] | null)?.[0]?.id ?? null; if (!ff) { setMsg({ ok: false, text: 'No booking with that number in this company.' }); return false } } return call('soa_add_line', { p: { month_id: m.id, ...p, booking_ref: undefined, ff_shipment_id: ff } }, 'Line added.') }}
          onUpload={() => setUploading(true)} onRemoveUpload={(id) => call('soa_remove_upload', { p_upload: id }, 'Upload removed with its lines.')} diff={diff} />
      )}

      {tab === 'dd' && (
        <div className={`${card} overflow-x-auto p-6`}>
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead><tr className="border-b border-line text-[12px] uppercase tracking-wide text-muted"><th className="py-3">Container</th><th className="py-3">Shipment</th><th className="py-3">Port</th><th className="py-3 text-right">Free days</th><th className="py-3 text-right">Days used</th><th className="py-3 text-right">Rate / day</th><th className="py-3 text-right">Amount (USD)</th></tr></thead>
            <tbody>
              {dd.map((d) => (
                <tr key={d.id} className="border-b border-line">
                  <td className="py-3 font-mono text-xs">{d.container_no}{d.container ? ` · ${d.container}'` : ''}</td><td className="py-3 text-xs">{refs.get(d.ff_shipment_id) ?? ''}</td><td className="py-3 text-xs">{(d as unknown as { port: string }).port || '—'}</td>
                  <td className="py-3 text-right">{d.free_days ?? '—'}</td>
                  <td className="py-3 text-right">{!editable ? (d.days_used ?? '—') : <DaysInput value={d.days_used} onSave={(v) => call('soa_set_dd_days', { p_id: d.id, p_days: v }, 'Days saved.')} />}</td>
                  <td className="py-3 text-right">{d.rate_per_day === null ? '—' : money(Number(d.rate_per_day))}</td><td className="py-3 text-right font-medium">{d.amount === null ? '—' : money(d.amount)}</td>
                </tr>
              ))}
              {dd.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-muted">No containers yet. They appear for the bookings that this month's lines are tied to (press Refresh D&amp;D on the Summary). Free days and rate come from the port's agreement; days used come from the lifecycle (Arrived at POD to Empty returned) and can be typed while the month is open.</td></tr>}
              {dd.length > 0 && <tr className="border-t-2 border-line font-bold"><td className="py-3" colSpan={6}>Total (feeds section D)</td><td className="py-3 text-right">{money(dd.reduce((n, d) => n + (d.amount ?? 0), 0))}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {confirming && (
        <Modal title={`Finalise ${monthTitle(ym)}?`} onClose={() => setConfirming(false)}>
          <p className="text-sm text-body">This locks the month. An Admin can reopen it later with a reason, and that is logged. The net payable ({m.opening_balance === null ? 'type the previous balance first' : money(sumAll.net)}) carries forward to the next month.</p>
          <div className="mt-5 flex justify-end gap-3"><button className={btn} onClick={() => setConfirming(false)}>Cancel</button>
            <button className={primary} onClick={async () => { setConfirming(false); await call('soa_finalise', { p_month: m.id }, 'Finalised. The month is locked.') }}>Finalise</button></div>
        </Modal>
      )}
      {reopening && (
        <Modal title={`Reopen ${monthTitle(ym)}?`} onClose={() => setReopening(null)}>
          {reopening.later.length > 0 && <p className="mb-3 rounded-md bg-[#FEF3C7] px-3 py-2 text-sm text-[#B45309]">{reopening.later.join(' and ')} {reopening.later.length === 1 ? 'is' : 'are'} Final; their brought-forward balance will change when this month is finalised again. Those changes are logged too.</p>}
          <input className={`${input} w-full`} placeholder="Reason for reopening (required, logged)" value={reopening.reason} onChange={(e) => setReopening({ ...reopening, reason: e.target.value })} />
          <div className="mt-5 flex justify-end gap-3"><button className={btn} onClick={() => setReopening(null)}>Cancel</button>
            <button className={primary} disabled={!reopening.reason.trim()} onClick={async () => { const why = reopening.reason; setReopening(null); await call('soa_reopen', { p_month: m.id, p_reason: why }, 'Reopened. Finalise again when the changes are done.') }}>Reopen</button></div>
        </Modal>
      )}
      {uploading && <UploadDialog agentId={agentId} monthId={m.id} ports={ports} onClose={() => setUploading(false)} onDone={(t) => { setUploading(false); setMsg({ ok: true, text: t }); void load() }} />}
    </div>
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
  return <span className="inline-flex items-center gap-2"><input className={`${input} w-32 bg-[#FEF6DC] text-right`} inputMode="decimal" placeholder="0.00" value={v} onChange={(e) => setV(e.target.value)} /><button className="text-sm font-semibold text-[#0B44B8] dark:text-[#7DA8FF]" onClick={() => { const n = Number(v); if (Number.isFinite(n) && v.trim() !== '') onSave(n) }}>Save</button></span>
}
function DaysInput({ value, onSave }: { value: number | null; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(value === null ? '' : String(value))
  useEffect(() => { setV(value === null ? '' : String(value)) }, [value])
  return <input className={`${input} w-20 text-right`} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { const n = v.trim() === '' ? null : Number(v); if (n === value || (n !== null && !Number.isInteger(n))) return; onSave(n) }} />
}

function RatesTab({ agreements, rates, ddTerms, current, onSave }: {
  agents: string; agreements: SoaAgreement[]; rates: SoaRate[]; ddTerms: SoaAgreementDd[]; current: SoaAgreement[]; onSave: (p: Record<string, unknown>) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [port, setPort] = useState('')
  const [ref, setRef] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [rows, setRows] = useState([{ charge_name: '', container: '20', rate: '' }])
  const [ddRows, setDdRows] = useState([{ container: '20', free_days: '', rate_per_day: '' }, { container: '40', free_days: '', rate_per_day: '' }])
  const [seaPorts, setSeaPorts] = useState<string[]>([])
  useEffect(() => { void supabase.from('sea_ports').select('name').order('name').limit(1000).then(({ data }) => setSeaPorts(((data as { name: string }[]) ?? []).map((p) => p.name))) }, [])
  const byPort = [...new Set(agreements.map((a) => a.port))]
  const show = (a: SoaAgreement) => (
    <div key={a.id} className="mb-4 last:mb-0">
      <p className="text-[15px] font-bold">{a.ref} {current.some((c) => c.id === a.id) && <span className="ml-2 rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] text-[#15803D]">applies this month</span>}</p>
      <p className="text-xs text-muted">Valid {fmtDate(a.valid_from)} to {a.valid_to ? fmtDate(a.valid_to) : 'open'} · read-only</p>
      <table className="mt-2 w-full max-w-xl text-left text-sm"><thead><tr className="text-[12px] uppercase text-muted"><th className="py-1">Charge</th><th className="py-1">Container</th><th className="py-1 text-right">Agreed rate (USD)</th></tr></thead>
        <tbody>{rates.filter((r) => r.agreement_id === a.id).map((r) => <tr key={r.id} className="border-t border-line"><td className="py-1.5">{r.charge_name}</td><td>{r.container}'</td><td className="text-right">{money(r.rate)}</td></tr>)}</tbody></table>
      <p className="mt-2 text-xs text-muted">Detention and demurrage: {ddTerms.filter((d) => d.agreement_id === a.id).map((d) => `${d.container}' ${d.free_days} free days, USD ${money(d.rate_per_day)} per day`).join(' · ') || 'no terms'}</p>
    </div>
  )
  return (
    <div className="space-y-4">
      {byPort.length === 0 && <div className={`${card} p-8 text-sm text-muted`}>No agreement for this agent yet. Without one a line reads "No agreed rate". Make one agreement per port.</div>}
      {byPort.map((p) => <div key={p} className={`${card} p-8`}><p className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-muted">Port: {p}</p>{agreements.filter((a) => a.port === p).map(show)}</div>)}
      <div className={`${card} p-8`}>
        {!open ? <button className={btn} onClick={() => setOpen(true)}>New agreement</button> : (
          <div className="space-y-4">
            <p className="text-sm text-muted">One agreement per port. A new agreement is made when rates change; the old one stays, read-only. It applies to lines dated within its validity.</p>
            <div className="flex flex-wrap gap-3"><input className={input} list="soa-ports" placeholder="Port" value={port} onChange={(e) => setPort(e.target.value)} /><datalist id="soa-ports">{seaPorts.map((p) => <option key={p} value={p} />)}</datalist>
              <input className={input} placeholder="Reference e.g. LTS/SOH/2026" value={ref} onChange={(e) => setRef(e.target.value)} /><label className="text-xs text-muted">Valid from <input type="date" className={`${input} ml-1`} value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="text-xs text-muted">to <input type="date" className={`${input} ml-1`} value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
            <div className="space-y-2">{rows.map((r, i) => (
              <div key={i} className="flex flex-wrap gap-2"><input className={`${input} w-64`} placeholder="Charge" value={r.charge_name} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, charge_name: e.target.value } : x)))} />
                <select className={input} value={r.container} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, container: e.target.value } : x)))}><option value="20">20'</option><option value="40">40'</option></select>
                <input className={`${input} w-32 text-right`} placeholder="USD rate" inputMode="decimal" value={r.rate} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} /></div>))}
              <button className="text-sm font-semibold text-[#0B44B8] dark:text-[#7DA8FF]" onClick={() => setRows([...rows, { charge_name: '', container: '20', rate: '' }])}>+ Add a rate</button></div>
            <div className="space-y-2"><p className="text-xs font-semibold uppercase text-muted">Detention and demurrage</p>{ddRows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2"><span className="w-10 text-sm">{r.container}'</span><input className={`${input} w-28 text-right`} placeholder="Free days" inputMode="numeric" value={r.free_days} onChange={(e) => setDdRows(ddRows.map((x, j) => (j === i ? { ...x, free_days: e.target.value } : x)))} />
                <input className={`${input} w-36 text-right`} placeholder="USD per day" inputMode="decimal" value={r.rate_per_day} onChange={(e) => setDdRows(ddRows.map((x, j) => (j === i ? { ...x, rate_per_day: e.target.value } : x)))} /></div>))}</div>
            <div className="flex gap-3"><button className="h-10 rounded-[10px] bg-[#0B44B8] dark:bg-[#2F6BE0] px-6 font-bold text-white" onClick={async () => {
              const ok = await onSave({ port, ref, valid_from: from, valid_to: to || null, rates: rows.filter((r) => r.charge_name.trim() && r.rate.trim()).map((r) => ({ charge_name: r.charge_name, container: r.container, rate: Number(r.rate) })), dd: ddRows.filter((r) => r.free_days.trim() && r.rate_per_day.trim()).map((r) => ({ container: r.container, free_days: Number(r.free_days), rate_per_day: Number(r.rate_per_day) })) })
              if (ok) setOpen(false)
            }}>Save agreement</button><button className={btn} onClick={() => setOpen(false)}>Cancel</button></div>
          </div>
        )}
      </div>
    </div>
  )
}

function LinesTab({ lines, all, refs, editable, filter, setFilter, port, setPort, ports, busy, uploads, onMove, onDelete, onLink, onAdd, onUpload, onRemoveUpload, diff }: {
  lines: SoaLine[]; all: SoaLine[]; refs: Map<string, string>; editable: boolean; filter: StatusFilter; setFilter: (f: StatusFilter) => void; port: string; setPort: (p: string) => void; ports: string[]; busy: boolean; uploads: UploadRow[]
  onMove: (id: string, s: SoaSection, why: string) => Promise<boolean>; onDelete: (id: string) => Promise<boolean>; onLink: (id: string, ref: string) => Promise<boolean>
  onAdd: (p: Record<string, unknown>) => Promise<boolean>; onUpload: () => void; onRemoveUpload: (id: string) => Promise<boolean>; diff: (l: SoaLine) => number | null
}) {
  const [add, setAdd] = useState(false)
  const [src, setSrc] = useState('')
  const [d, setD] = useState({ section: 'A', kind: 'collection', port: '', charge: '', container: '', qty: '1', billed_usd: '', booking_ref: '', bl_no: '', note: '' })
  const shown = lines.filter((l) => !src || l.source === src)
  return (
    <div className={`${card} p-6`}>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select className={input} value={filter} onChange={(e) => setFilter(e.target.value as StatusFilter)}><option value="">All statuses ({all.length})</option><option>Matching</option><option>Above agreed</option><option>No agreed rate</option><option>Not matched</option></select>
        <select className={input} value={port} onChange={(e) => setPort(e.target.value)}><option value="">All ports</option>{ports.map((p) => <option key={p}>{p}</option>)}</select>
        <select className={input} value={src} onChange={(e) => setSrc(e.target.value)}><option value="">All sources</option><option value="typed">Typed</option><option value="uploaded">Uploaded</option><option value="dd">D&amp;D</option></select>
        {editable && <button className={btn} onClick={() => setAdd((v) => !v)}>+ Add line</button>}
        {editable && <button className={btn} onClick={onUpload}>Upload statement</button>}
      </div>
      {add && editable && (
        <div className="mb-4 flex flex-wrap gap-2 rounded-[12px] bg-surface-2 p-4">
          <input className={`${input} w-36`} list="soa-line-ports" placeholder="Port" value={d.port} onChange={(e) => setD({ ...d, port: e.target.value })} /><datalist id="soa-line-ports">{ports.map((p) => <option key={p} value={p} />)}</datalist>
          <select className={input} value={d.section} onChange={(e) => setD({ ...d, section: e.target.value })}>{SECTIONS.map(([s, n]) => <option key={s} value={s}>{s}. {n}</option>)}</select>
          <select className={input} value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value })}><option value="collection">Collection</option><option value="expense">Expense</option></select>
          <input className={`${input} w-44`} placeholder="Charge" value={d.charge} onChange={(e) => setD({ ...d, charge: e.target.value })} />
          <select className={input} value={d.container} onChange={(e) => setD({ ...d, container: e.target.value })}><option value="">Container</option><option value="20">20'</option><option value="40">40'</option></select>
          <input className={`${input} w-16 text-right`} placeholder="Qty" value={d.qty} onChange={(e) => setD({ ...d, qty: e.target.value })} />
          <input className={`${input} w-28 text-right`} placeholder="USD amount" inputMode="decimal" value={d.billed_usd} onChange={(e) => setD({ ...d, billed_usd: e.target.value })} />
          <input className={`${input} w-36`} placeholder="Booking no. (optional)" value={d.booking_ref} onChange={(e) => setD({ ...d, booking_ref: e.target.value })} />
          <input className={`${input} w-32`} placeholder="BL no. (optional)" value={d.bl_no} onChange={(e) => setD({ ...d, bl_no: e.target.value })} />
          <input className={`${input} min-w-[14rem] flex-1`} placeholder="Note (a correction names the month corrected)" value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} />
          <button className="h-9 rounded-[8px] bg-[#0B44B8] dark:bg-[#2F6BE0] px-5 text-sm font-bold text-white" disabled={busy} onClick={async () => { if (await onAdd({ ...d, billed_usd: Number(d.billed_usd), qty: Number(d.qty), container: d.container || null })) { setAdd(false); setD({ ...d, charge: '', billed_usd: '', booking_ref: '', bl_no: '', note: '' }) } }}>Add line</button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[72rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[12px] uppercase tracking-wide text-muted"><th className="py-3">Port</th><th className="py-3">Shipment</th><th className="py-3">BL</th><th className="py-3">Section</th><th className="py-3">Charge</th><th className="py-3">Cont.</th><th className="py-3 text-right">Billed</th><th className="py-3 text-right">Agreed</th><th className="py-3 text-right">Difference</th><th className="py-3 pl-4">Status</th><th className="py-3">Source</th><th /></tr></thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id} className="border-b border-line" title={l.note ?? ''}>
                <td className="py-2.5 text-xs">{l.port || '—'}</td><td className="py-2.5 font-mono text-xs">{refs.get(l.ff_shipment_id ?? '') ?? '—'}</td><td className="py-2.5 font-mono text-xs">{l.bl_no ?? '—'}</td>
                <td className="py-2.5">{!editable ? l.section : <select className={`${input} h-8`} value={l.section} onChange={(e) => { const why = window.prompt('Reason for moving this line (logged)') ?? ''; if (why.trim()) void onMove(l.id, e.target.value as SoaSection, why) }}>{SECTIONS.map(([s]) => <option key={s}>{s}</option>)}</select>}</td>
                <td className="py-2.5">{l.charge}<span className="ml-1 text-[11px] text-muted">{l.kind}</span></td><td className="py-2.5">{l.container ? `${l.container}'` : '—'}</td>
                <td className="py-2.5 text-right">{money(l.billed_usd)}</td><td className="py-2.5 text-right">{l.agreed_usd === null ? '—' : money(l.agreed_usd)}</td><td className="py-2.5 text-right">{diff(l) === null ? '—' : money(diff(l) as number)}</td>
                <td className="py-2.5 pl-4 font-semibold" style={{ color: STATUS_COLOUR[l.status] }}>{l.status}</td><td className="py-2.5 text-xs text-muted">{l.source}{l.source_row ? ` · row ${l.source_row}` : ''}</td>
                <td className="py-2.5 text-right whitespace-nowrap">
                  {editable && l.status === 'Not matched' && <button className="mr-2 text-xs font-semibold text-[#0B44B8] dark:text-[#7DA8FF] hover:underline" onClick={() => { const r = window.prompt('Booking number to link this line to'); if (r?.trim()) void onLink(l.id, r) }}>Link</button>}
                  {editable && l.source === 'typed' && <button className="text-xs text-red-600 hover:underline" onClick={() => void onDelete(l.id)}>Delete</button>}
                </td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={12} className="py-10 text-center text-muted">No charge lines{filter || port || src ? ' with those filters' : ' yet'}. Add a line or upload the agent's statement.</td></tr>}
          </tbody>
        </table>
      </div>
      {uploads.length > 0 && (
        <div className="mt-5 border-t border-line pt-4"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Uploaded statements</p>
          <ul className="mt-2 space-y-1.5 text-sm">{uploads.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-3"><span className="font-medium">{u.file_name}</span><span className="text-muted">{u.rows_added} lines · {u.rows_not_matched} not matched · {u.uploaded_by ?? '—'} · {fmtDateTime(u.uploaded_at)}</span>
              {u.storage_path && <button className="text-xs font-semibold text-[#0B44B8] dark:text-[#7DA8FF] hover:underline" onClick={async () => { const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(u.storage_path as string, 120, { download: u.file_name }); if (data) window.open(data.signedUrl, '_blank') }}>Download original</button>}
              {editable && <button className="text-xs text-red-600 hover:underline" onClick={() => { if (window.confirm('Remove this upload and all its lines?')) void onRemoveUpload(u.id) }}>Remove upload</button>}</li>))}</ul></div>
      )}
    </div>
  )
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
              <tbody>{parsed.ok.slice(0, 200).map((r) => <tr key={r.row} className="border-t border-line"><td className="p-1.5">{r.row}</td><td>{r.booking_no}</td><td>{r.bl_no}</td><td>{r.charge}</td><td>{r.container}</td><td className="text-right">{money(Number(r.amount))}</td><td className={`pl-3 font-semibold ${isMatched(r) ? 'text-[#15803D]' : 'text-muted'}`}>{isMatched(r) ? 'Matched' : 'Not matched'}</td></tr>)}</tbody></table></div>
            <div className="flex gap-3"><button className={primary} disabled={busy || parsed.ok.length === 0} onClick={() => void doImport()}>{busy ? 'Importing…' : `Import ${parsed.ok.length} lines`}</button><button className={btn} onClick={() => setStep('map')}>Edit mapping</button></div>
          </div>
        )}
      </div>
    </Modal>
  )
}
