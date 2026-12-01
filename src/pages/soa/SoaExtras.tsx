import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { logExport } from '../../lib/exportLog'
import { MONTH_NAMES, monthTitle, saveCsv } from '../../lib/soa'

const card = 'rounded-[18px] border border-line bg-surface'
const btn = 'h-[40px] rounded-[10px] border border-line bg-surface px-5 text-[14px] font-medium text-heading disabled:opacity-50'
const primary = 'h-[40px] rounded-[10px] bg-[#0B44B8] dark:bg-[#2F6BE0] px-5 text-[14px] font-bold text-white disabled:opacity-50'
const input = 'h-9 rounded-[8px] border border-line bg-surface px-3 text-sm text-heading'

export interface SettleRow { agent_id: string; agent_name: string; month: string; status: string; days_since: number; soa_id: string | null }
/** G11: amber from 10 days after month end, red from 30. */
export const settleTone = (days: number) => (days >= 30 ? '#DC2626' : days >= 10 ? '#B7791F' : '#6B7A99')
export async function loadSettleRows(): Promise<SettleRow[]> {
  const { data } = await supabase.rpc('soa_agents_to_settle')
  return (data as SettleRow[] | null) ?? []
}

/** The "Agents to settle" panel above the SOA reports (Admin only: the server refuses anyone else). */
export function AgentsToSettle() {
  const navigate = useNavigate()
  const [rows, setRows] = useState<SettleRow[] | null>(null)
  const [skip, setSkip] = useState<{ row: SettleRow; reason: string } | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => setRows(await loadSettleRows()), [])
  useEffect(() => { void load() }, [load])
  const open = async (r: SettleRow) => {
    const ym = r.month.slice(0, 7)
    if (!r.soa_id && !window.confirm(`Create SOA for ${r.agent_name}, ${monthTitle(ym)}?`)) return
    const { error } = await supabase.rpc('soa_open', { p_agent: r.agent_id, p_month: r.month })
    if (error) { setErr(error.message); return }
    navigate(`/soa/${r.agent_id}/${ym}`)
  }
  const nothing = async () => {
    if (!skip) return
    const { error } = await supabase.rpc('soa_mark_nothing', { p_agent: skip.row.agent_id, p_month: skip.row.month, p_reason: skip.reason })
    if (error) { setErr(error.message); return }
    setSkip(null); await load()
  }
  if (rows === null) return null
  return (
    <div className={`${card} p-6`}>
      <p className="text-[19px] font-bold text-heading">Agents to settle</p>
      {rows.length === 0 ? <p className="mt-2 text-sm text-muted">Nothing to settle: every agent with activity in the last six months has a Completed SOA, or was marked Nothing to settle.</p> : (
        <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-[12px] uppercase tracking-wide text-muted"><th className="py-2">Agent</th><th>Month</th><th>Status</th><th className="text-right">Days since month end</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={`${r.agent_id}${r.month}`} className="border-b border-line last:border-0">
              <td className="py-2.5 font-medium">{r.agent_name}</td><td>{monthTitle(r.month.slice(0, 7))}</td><td>{r.status}</td>
              <td className="text-right font-semibold" style={{ color: settleTone(r.days_since) }}>{r.days_since}</td>
              <td className="py-2 text-right whitespace-nowrap"><button className={`${btn} mr-2 h-8 px-3`} onClick={() => void open(r)}>Open</button><button className="text-xs text-muted hover:underline" onClick={() => setSkip({ row: r, reason: '' })}>Nothing to settle</button></td>
            </tr>))}</tbody></table></div>
      )}
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      {skip && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setSkip(null) }}>
          <div className="w-full max-w-md rounded-[16px] bg-surface p-6"><h3 className="mb-3 text-lg font-bold">Nothing to settle</h3>
            <p className="mb-2 text-sm text-muted">{skip.row.agent_name} · {monthTitle(skip.row.month.slice(0, 7))}</p>
            <input className={`${input} w-full`} placeholder="Reason (required, for example: no activity)" value={skip.reason} onChange={(e) => setSkip({ ...skip, reason: e.target.value })} />
            <div className="mt-4 flex justify-end gap-2"><button className={btn} onClick={() => setSkip(null)}>Cancel</button><button className={primary} disabled={!skip.reason.trim()} onClick={() => void nothing()}>Confirm</button></div></div>
        </div>)}
    </div>
  )
}

interface YearRow { month: string; soa_id: string | null; status: string; opening: number | null; soa_total: number | null; giveback: number | null; net_payable: number | null; receipt_name: string | null; receipt_at: string | null }
interface Stmt { id: string; financial_year: string; version: number; file_path: string | null; generated_at: string; signed_file_path: string | null; confirmed_at: string | null; confirmed_by: string | null }
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))
export const currentFy = () => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${String((y + 1) % 100).padStart(2, '0')}` }

/** G13: year-end statement per agent and financial year (Admin only). Built from Completed SOAs; months not completed are listed in red first. */
export function YearEndDialog({ agents, agentId: startAgent, onClose }: { agents: { id: string; name: string }[]; agentId?: string; onClose: () => void }) {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const [agentId, setAgentId] = useState(startAgent ?? '')
  const [fy, setFy] = useState(currentFy())
  const [data, setData] = useState<YearRow[] | null>(null)
  const [stmts, setStmts] = useState<Stmt[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const agent = agents.find((a) => a.id === agentId)?.name ?? ''

  const load = useCallback(async () => {
    setData(null); setStmts([])
    if (!agentId || !/^\d{4}-\d{2}$/.test(fy)) return
    const [{ data: d, error }, { data: s }] = await Promise.all([
      supabase.rpc('soa_year_statement_data', { p_agent: agentId, p_fy: fy }),
      supabase.from('agent_year_statement').select('id, financial_year, version, file_path, generated_at, signed_file_path, confirmed_at, confirmed_by').eq('agent_id', agentId).eq('financial_year', fy).order('version', { ascending: false }),
    ])
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setData(((d as YearRow[]) ?? []).map((r) => ({ ...r, opening: n(r.opening), soa_total: n(r.soa_total), giveback: n(r.giveback), net_payable: n(r.net_payable) })))
    setStmts((s as Stmt[]) ?? [])
  }, [agentId, fy])
  useEffect(() => { void load() }, [load])

  const done = (data ?? []).filter((r) => r.status === 'Completed')
  const notDone = (data ?? []).filter((r) => r.status !== 'Completed').map((r) => `${MONTH_NAMES[Number(r.month.slice(5, 7)) - 1].slice(0, 3)} ${r.month.slice(0, 4)} (${r.status === 'No SOA' ? 'no SOA' : r.status})`)
  const opening = done[0]?.opening ?? 0
  const closing = done.length ? (done[done.length - 1].net_payable ?? 0) : 0

  const givebackRows = async () => {
    const ids = done.map((r) => r.soa_id).filter(Boolean) as string[]
    if (!ids.length) return [] as string[][]
    const { data: g } = await supabase.from('soa_giveback').select('booking_ref, container_no, type, owed_amount, dispute_status').in('soa_id', ids).order('created_at')
    return ((g as { booking_ref: string | null; container_no: string | null; type: string; owed_amount: number; dispute_status: string }[]) ?? []).map((x) => [x.booking_ref ?? '—', x.container_no ?? '—', x.type, money(Number(x.owed_amount)), x.dispute_status === 'Disputed' ? 'Disputed' : 'Settled'])
  }
  const monthRows = () => (data ?? []).map((r) => r.status === 'Completed'
    ? [monthTitle(r.month.slice(0, 7)), money(r.soa_total ?? 0), money(r.giveback ?? 0), r.receipt_name ?? '—', money(r.net_payable ?? 0)]
    : [monthTitle(r.month.slice(0, 7)), 'Not completed', '', r.status === 'No SOA' ? 'no SOA' : r.status, ''])

  const excel = async () => {
    const gb = await givebackRows()
    await saveCsv(`Year-end-${agent}-${fy}`.replace(/\s+/g, '_'), [
      [`Year-end statement ${agent} FY ${fy}`], [], ['Month', 'SOA total', 'Give-backs deducted', 'Payment receipt', 'Closing balance'], ...monthRows(), [], ['Opening balance', opening], ['Closing balance 31 March', closing], [],
      ['Booking', 'Container', 'Type', 'Owed', 'Status'], ...gb,
    ])
  }
  const pdf = async () => {
    setBusy(true); setMsg(null)
    try {
      const version = (stmts[0]?.version ?? 0) + 1
      const gb = await givebackRows()
      const [{ pdf: render }, { createElement }, { SoaYearDocument }, { loadInvoiceFonts }, { loadCompany }] = await Promise.all([
        import('@react-pdf/renderer'), import('react'), import('../../lib/pdf/templates/SoaYearDocument'), import('../../lib/pdf/templates/InvoiceDocument'), import('../../lib/ffDocs'),
      ])
      const [fonts, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
      const blob = await render(createElement(SoaYearDocument, { f: fonts, logo: co.logoUrl, p: { company: co.block, agent, fy, version, generatedOn: fmtDate(new Date()), opening: money(opening), closing: money(closing), months: monthRows(), givebacks: gb, notCompleted: notDone } }) as never).toBlob()
      const path = `${tenant}/soa/year/${agentId}/${fy}-v${version}-${Date.now()}.pdf`
      const up = await supabase.storage.from('ff-doc-files').upload(path, blob, { contentType: 'application/pdf', upsert: false })
      if (up.error) throw new Error(up.error.message)
      const { error } = await supabase.rpc('soa_year_stmt_record', { p_agent: agentId, p_fy: fy, p_path: path })
      if (error) { await supabase.storage.from('ff-doc-files').remove([path]); throw new Error(error.message) }
      logExport('pdf', `Year-end statement ${agent} ${fy}`)
      window.open(URL.createObjectURL(blob), '_blank')
      setMsg({ ok: true, text: `Version ${version} generated and stored.` }); await load()
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not build the statement.' }) }
    setBusy(false)
  }
  const openFile = async (path: string) => { const { data: u } = await supabase.storage.from('ff-doc-files').createSignedUrl(path, 120); if (u) window.open(u.signedUrl, '_blank') }
  const uploadSigned = async (s: Stmt, f: File | null) => {
    if (!f) return
    setBusy(true); setMsg(null)
    const path = `${tenant}/soa/year/${agentId}/signed-${fy}-v${s.version}-${Date.now()}-${f.name.replace(/[^A-Za-z0-9._-]+/g, '_')}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, f, { contentType: f.type || 'application/octet-stream', upsert: false })
    if (up.error) { setBusy(false); setMsg({ ok: false, text: up.error.message }); return }
    const { error } = await supabase.rpc('soa_year_stmt_sign', { p_id: s.id, p_path: path })
    setBusy(false)
    if (error) { await supabase.storage.from('ff-doc-files').remove([path]); setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: 'Signed copy stored: the statement is Confirmed.' }); await load()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="w-full max-w-3xl rounded-[16px] bg-surface p-6">
        <h3 className="mb-3 text-lg font-bold">Year-end statement</h3>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-[11px] text-muted">Agent<select className={`${input} mt-0.5 block w-60`} value={agentId} onChange={(e) => setAgentId(e.target.value)}><option value="">Select agent</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label className="text-[11px] text-muted">Financial year<input className={`${input} mt-0.5 block w-28`} value={fy} onChange={(e) => setFy(e.target.value)} placeholder="2026-27" /></label>
        </div>
        {data && (
          <div className="mt-4 space-y-3">
            {notDone.length > 0 && <p className="rounded-md bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">Not completed: {notDone.join(', ')}. The statement is built from Completed SOAs only; these months show as Not completed.</p>}
            <div className="overflow-x-auto rounded-md border border-line"><table className="w-full text-sm"><thead><tr className="bg-surface-2 text-left text-[12px] uppercase text-muted"><th className="p-2">Month</th><th className="text-right">SOA total</th><th className="text-right">Give-backs</th><th className="pl-4">Receipt</th><th className="pr-2 text-right">Closing</th></tr></thead>
              <tbody>{data.map((r) => <tr key={r.month} className="border-t border-line">{r.status === 'Completed'
                ? <><td className="p-2">{monthTitle(r.month.slice(0, 7))}</td><td className="text-right font-mono">{money(r.soa_total ?? 0)}</td><td className="text-right font-mono">{money(r.giveback ?? 0)}</td><td className="pl-4">{r.receipt_name ?? '—'}</td><td className="pr-2 text-right font-mono font-semibold">{money(r.net_payable ?? 0)}</td></>
                : <><td className="p-2">{monthTitle(r.month.slice(0, 7))}</td><td colSpan={4} className="font-semibold text-red-600">Not completed ({r.status})</td></>}</tr>)}</tbody></table></div>
            <p className="text-sm">Opening balance <b>{money(opening)}</b> · Closing balance on 31 March <b>{money(closing)}</b></p>
            <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy || done.length === 0} onClick={() => void pdf()}>{busy ? 'Working…' : 'Generate PDF'}</button><button className={btn} disabled={done.length === 0} onClick={() => void excel()}>Excel</button></div>
            {stmts.length > 0 && <div className="border-t border-line pt-3"><p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Generated statements</p>
              <ul className="space-y-2 text-sm">{stmts.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-3"><b>Version {s.version}</b><span className="text-muted">{fmtDate(s.generated_at)}</span>
                  {s.file_path && <button className="text-xs font-semibold text-[#0B44B8] hover:underline" onClick={() => void openFile(s.file_path as string)}>Open PDF</button>}
                  {s.confirmed_at ? <><span className="rounded-full bg-[#15803D1A] px-2.5 py-0.5 text-[11px] font-bold text-[#15803D]">Confirmed {fmtDate(s.confirmed_at)}</span>{s.signed_file_path && <button className="text-xs font-semibold text-[#0B44B8] hover:underline" onClick={() => void openFile(s.signed_file_path as string)}>Signed copy</button>}</>
                    : <label className="text-xs text-muted">Upload signed copy <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="text-xs" onChange={(e) => void uploadSigned(s, e.target.files?.[0] ?? null)} /></label>}
                </li>))}</ul></div>}
          </div>)}
        {msg && <p className={`mt-3 text-sm ${msg.ok ? 'text-[#15803D]' : 'text-red-600'}`}>{msg.text}</p>}
        <div className="mt-4 flex justify-end"><button className={btn} onClick={onClose}>Close</button></div>
      </div>
    </div>
  )
}
