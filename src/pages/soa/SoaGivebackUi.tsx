import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyKind } from '../../lib/company'
import { fmtDateTime } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { readStatement } from '../../lib/spreadsheet'
import { GIVEBACK_TYPES, givebackStatus, givebackTotals, monthTitle, saveCsv, type GivebackType, type SoaGiveback, type SoaMonth } from '../../lib/soa'

const card = 'rounded-[18px] border border-line bg-surface'
const btn = 'h-[40px] rounded-[10px] border border-line bg-surface px-5 text-[14px] font-medium text-heading disabled:opacity-50'
const primary = 'h-[40px] rounded-[10px] bg-acc px-5 text-[14px] font-bold text-white disabled:opacity-50'
const input = 'h-9 rounded-[8px] border border-line bg-surface px-3 text-sm text-heading'
const link = 'text-xs font-semibold text-acc hover:underline'
const CHIP: Record<string, string> = { LINKED: 'var(--ok)', 'NOT MATCHED': 'var(--er)', ERROR: 'var(--er)', SKIPPED: 'var(--mut)' }
export const GbChip = ({ label }: { label: string }) => <span className="rounded-full px-2.5 py-0.5 text-[11px] font-bold" style={{ color: CHIP[label], background: `${CHIP[label]}1A` }}>{label}</span>

interface Eval { ok: boolean; chip: string; reason: string | null; owed?: number; booking_id?: string | null; info?: { booking_ref?: string; customer?: string; lane?: string; containers?: number; freight_terms?: string; prepaid?: boolean; other_agent?: string }; row?: number }
interface Form { id?: string; type: GivebackType; booking_ref: string; container_no: string; containers: string; agent_rate: string; line_billed: string; days: string; rate_per_day: string; reason: string; owed: string; line_invoice_no: string; original_month: string; other_agent_ok: boolean }
const blank = (type: GivebackType = 'Rate difference'): Form => ({ type, booking_ref: '', container_no: '', containers: '', agent_rate: '', line_billed: '', days: '', rate_per_day: '', reason: '', owed: '', line_invoice_no: '', original_month: '', other_agent_ok: false })
const payload = (f: Form, monthId: string, invoice?: string) => ({ ...f, month_id: monthId, invoice_file_path: invoice ?? '' })
const fromRow = (g: SoaGiveback): Form => ({ id: g.id, type: g.type, booking_ref: g.booking_ref ?? '', container_no: g.container_no ?? '', containers: String(g.containers), agent_rate: g.agent_rate === null ? '' : String(g.agent_rate), line_billed: g.line_billed_rate === null ? '' : String(g.line_billed_rate), days: g.days === null ? '' : String(g.days), rate_per_day: g.rate_per_day === null ? '' : String(g.rate_per_day), reason: g.reason ?? '', owed: g.type === 'Other' || g.type === 'Prior period' ? String(g.owed_amount) : '', line_invoice_no: g.line_invoice_no ?? '', original_month: g.original_month ?? '', other_agent_ok: true })
const TEMPLATE = ['Type', 'Booking no.', 'Container no.', 'Containers', 'Agent rate', 'Line billed', 'Days', 'Rate per day', 'Reason', 'Line invoice no.']

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}><div className="w-full max-w-5xl rounded-[16px] bg-surface p-6"><h3 className="mb-3 text-lg font-bold">{title}</h3>{children}</div></div>
}

/** The Give-backs sub-tab (G1 to G12, G15): what an agent owes RKS. Admin only; the database refuses everyone else. */
export function GivebackTab({ month, agentName, rows, refs, onChanged, onMsg }: {
  month: SoaMonth; agentName: string; rows: SoaGiveback[]; refs: Map<string, string>; onChanged: () => Promise<void> | void; onMsg: (ok: boolean, text: string) => void
}) {
  const editable = month.status === 'Draft' || month.status === 'Reopened'
  // Siddharth 182: Import from Excel is for Admins only; staff add give-backs one by one.
  const rksCo = useCompanyKind() === 'rks'
  const isAdminRole = useAuthStore((s) => (s.viewAsRole ?? s.profile?.role) === 'admin')
  const mayImport = !rksCo || isAdminRole
  const [sp] = useSearchParams()
  const priorFrom = sp.get('prior') ?? ''
  const [form, setForm] = useState<Form | null>(priorFrom && editable ? { ...blank('Prior period'), original_month: `${priorFrom}-01` } : null)
  const [ev, setEv] = useState<Eval | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [notes, setNotes] = useState<{ id: string; title: string; list: { by_name: string; at: string; status: string; note: string | null }[] } | null>(null)
  const [dispute, setDispute] = useState<{ id: string; note: string } | null>(null)
  const [defaultRate, setDefaultRate] = useState<number | null>(null)
  const [dates, setDates] = useState<{ pod: string | null; empty: string | null } | null>(null)
  const tot = useMemo(() => givebackTotals(rows), [rows])
  const navigate = useNavigate()
  const tenant = useAuthStore((s) => s.activeCompanyId)

  useEffect(() => { void supabase.from('agent_agreed_charges').select('rate, charge').eq('agent_id', month.agent_id).ilike('charge', '%freight%').order('valid_from', { ascending: false }).limit(1).then(({ data }) => setDefaultRate((data as { rate: number }[] | null)?.[0] ? Number((data as { rate: number }[])[0].rate) : null)) }, [month.agent_id])
  // live LINKED / NOT MATCHED chip and the owed amount, decided by the server
  useEffect(() => {
    if (!form) { setEv(null); return }
    if (!form.booking_ref.trim() && !form.container_no.trim()) { setEv(null); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc('soa_gb_preview', { p_month: month.id, p_rows: [{ ...form }] })
      setEv(((data as Eval[] | null) ?? [])[0] ?? null)
    }, 350)
    return () => clearTimeout(t)
  }, [form, month.id])
  // G9.3: the discharge and empty-return dates are shown for the Admin to check the days, never written into the row
  useEffect(() => {
    setDates(null)
    const id = ev?.booking_id
    if (!id || !form || !['Detention', 'Demurrage'].includes(form.type)) return
    void supabase.rpc('ff_step_eff', { p_ff: id }).then(({ data }) => {
      const d = (data as { step_code: string; eff: string | null }[]) ?? []
      setDates({ pod: d.find((x) => x.step_code === 'imp_discharged')?.eff ?? null, empty: d.find((x) => x.step_code === 'imp_empty_drop')?.eff ?? null })
    })
  }, [ev?.booking_id, form?.type]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: keyof Form, v: string | boolean) => setForm((f) => (f ? { ...f, [k]: v } : f))
  const save = async () => {
    if (!form) return
    setBusy(true)
    let invoice = ''
    if (file) {
      if (file.size > 15 * 1024 * 1024) { setBusy(false); onMsg(false, 'The invoice copy is over 15 MB.'); return }
      const path = `${tenant}/soa/giveback/${month.id.slice(0, 8)}-${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_')}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, file, { upsert: false, contentType: file.type || 'application/octet-stream' })
      if (up.error) { setBusy(false); onMsg(false, up.error.message); return }
      invoice = path
    }
    const { error } = await supabase.rpc('soa_gb_save', { p: payload(form, month.id, invoice) })
    setBusy(false)
    if (error) { onMsg(false, error.message); return }
    onMsg(true, form.id ? 'Give-back updated.' : 'Give-back added.'); setForm(null); setFile(null); await onChanged()
  }
  const del = async (id: string) => {
    if (!window.confirm('Delete this give-back?')) return
    const { error } = await supabase.rpc('soa_gb_delete', { p_id: id }); if (error) onMsg(false, error.message); else { onMsg(true, 'Give-back deleted.'); await onChanged() }
  }
  const setStatus = async (id: string, status: 'Agreed' | 'Disputed', note: string) => {
    const { error } = await supabase.rpc('soa_gb_set_dispute', { p_id: id, p_status: status, p_note: note })
    if (error) { onMsg(false, error.message); return }
    setDispute(null); onMsg(true, status === 'Disputed' ? 'Marked Disputed: not deducted until it is Agreed.' : 'Marked Agreed: deducted again.'); await onChanged()
  }
  const openNotes = async (g: SoaGiveback) => {
    const { data } = await supabase.from('soa_giveback_notes').select('by_name, at, status, note').eq('giveback_id', g.id).order('at', { ascending: false })
    setNotes({ id: g.id, title: g.booking_ref ?? g.container_no ?? 'Give-back', list: (data as { by_name: string; at: string; status: string; note: string | null }[]) ?? [] })
  }
  const openInvoice = async (path: string) => { const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(path, 120); if (data) window.open(data.signedUrl, '_blank') }
  const status = givebackStatus(month.status)
  const exportRows = () => saveCsv(`Give-backs-${agentName}-${month.month.slice(0, 7)}`.replace(/\s+/g, '_'), [
    ['Type', 'Booking no.', 'Container no.', 'Containers', 'Agent rate', 'Line billed', 'Days', 'Rate per day', 'Reason', 'Line invoice no.', 'Owed (USD)', 'Linked', 'Original month', 'Agreed / Disputed', 'Note', 'Status'],
    ...rows.map((g) => [g.type, g.booking_ref ?? '', g.container_no ?? '', g.containers, g.agent_rate, g.line_billed_rate, g.days, g.rate_per_day, g.reason ?? '', g.line_invoice_no ?? '', g.owed_amount, g.matched ? 'LINKED' : 'NOT MATCHED', g.original_month?.slice(0, 7) ?? '', g.dispute_status, g.dispute_note ?? '', status]),
  ])
  const goPrior = async () => {
    const now = new Date(); const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    if (!window.confirm(`Add as prior period in ${monthTitle(ym)} (the open month)? The row keeps ${monthTitle(month.month.slice(0, 7))} for reporting.`)) return
    const { error } = await supabase.rpc('soa_open', { p_agent: month.agent_id, p_month: `${ym}-01` })
    if (error) { onMsg(false, error.message); return }
    navigate(`/soa/${month.agent_id}/${ym}?prior=${month.month.slice(0, 7)}`)
  }
  const ratePh = defaultRate === null ? '' : String(defaultRate)

  return (
    <div className="space-y-4">
      <div className={`${card} p-6`}>
        <p className="text-sm text-muted">What the agent owes RKS: rate differences and detention or demurrage recoveries. The agent's own charges and recoveries from consignees stay in the Detention and demurrage tab. Admin only.</p>
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-[14px] bg-surface-2 p-4"><p className="text-[12px] text-muted">Give-backs (Agreed)</p><p className="mt-1 text-[24px] font-bold">{money(tot.agreed)}</p></div>
          <div className="rounded-[14px] bg-surface-2 p-4"><p className="text-[12px] text-muted">Disputed</p><p className="mt-1 text-[24px] font-bold text-wa">{tot.disputedCount} · {money(tot.disputed)}</p></div>
          <div className="rounded-[14px] bg-surface-2 p-4"><p className="text-[12px] text-muted">Rows</p><p className="mt-1 text-[24px] font-bold">{rows.length}</p></div>
          <div className="rounded-[14px] bg-surface-2 p-4"><p className="text-[12px] text-muted">Status</p><p className="mt-1 text-[24px] font-bold">{status}</p></div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {editable && <button className={primary} onClick={() => setForm(blank())}>+ Add give-back</button>}
          {editable && mayImport && <button className={btn} onClick={() => setImporting(true)}>Import from Excel</button>}
          <button className={btn} onClick={() => saveCsv('Give-backs-template', [TEMPLATE, ['Rate difference', 'RKSF2627000012', '', '4', '920', '950', '', '', '', 'INV-1'], ['Detention', 'RKSF2627000012', 'CSQU3054383', '', '', '', '5', '20', '', '']])}>Download template</button>
          <button className={btn} onClick={exportRows}>Excel</button>
          {month.status === 'Completed' && <button className={btn} onClick={() => void goPrior()}>Add as prior period in the open month</button>}
        </div>
        {month.status === 'Completed' && <p className="mt-3 rounded-md bg-was px-3 py-2 text-sm text-wa">This month is Completed and takes no new rows. A late row goes into the open month as a Prior period and keeps this month for reporting.</p>}
      </div>

      {form && editable && (
        <div className={`${card} p-6`}>
          <p className="mb-3 text-[15px] font-bold">{form.id ? 'Edit give-back' : 'Add give-back'}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-[11px] text-muted">Type<select className={`${input} mt-0.5 block`} value={form.type} onChange={(e) => set('type', e.target.value)}>{GIVEBACK_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label className="text-[11px] text-muted">Booking no.<input className={`${input} mt-0.5 block w-44`} placeholder="RKSF2627000012" value={form.booking_ref} onChange={(e) => set('booking_ref', e.target.value)} /></label>
            <label className="text-[11px] text-muted">Container no.{['Detention', 'Demurrage'].includes(form.type) ? ' *' : ''}<input className={`${input} mt-0.5 block w-40`} placeholder="ABCD1234567" value={form.container_no} onChange={(e) => set('container_no', e.target.value.toUpperCase())} /></label>
            <label className="text-[11px] text-muted">Containers<input className={`${input} mt-0.5 block w-24 text-right`} inputMode="numeric" value={form.containers} onChange={(e) => set('containers', e.target.value)} /></label>
            {form.type === 'Rate difference' && <>
              <label className="text-[11px] text-muted">Agent rate (USD per container)<input className={`${input} mt-0.5 block w-36 text-right`} inputMode="decimal" placeholder={ratePh} value={form.agent_rate} onChange={(e) => set('agent_rate', e.target.value)} />{defaultRate !== null && !form.agent_rate && <button className="text-[11px] text-acc hover:underline" onClick={() => set('agent_rate', String(defaultRate))}>use agreed {defaultRate}</button>}</label>
              <label className="text-[11px] text-muted">Line billed (USD per container)<input className={`${input} mt-0.5 block w-36 text-right`} inputMode="decimal" value={form.line_billed} onChange={(e) => set('line_billed', e.target.value)} /></label></>}
            {['Detention', 'Demurrage'].includes(form.type) && <>
              <label className="text-[11px] text-muted">Days<input className={`${input} mt-0.5 block w-24 text-right`} inputMode="numeric" value={form.days} onChange={(e) => set('days', e.target.value)} /></label>
              <label className="text-[11px] text-muted">Rate per day (USD)<input className={`${input} mt-0.5 block w-32 text-right`} inputMode="decimal" value={form.rate_per_day} onChange={(e) => set('rate_per_day', e.target.value)} /></label></>}
            {['Other', 'Prior period'].includes(form.type) && <label className="text-[11px] text-muted">Owed (USD)<input className={`${input} mt-0.5 block w-32 text-right`} inputMode="decimal" value={form.owed} onChange={(e) => set('owed', e.target.value)} /></label>}
            {form.type === 'Prior period' && <label className="text-[11px] text-muted">Original month<input type="month" className={`${input} mt-0.5 block`} value={form.original_month.slice(0, 7)} onChange={(e) => set('original_month', e.target.value ? `${e.target.value}-01` : '')} /></label>}
            {['Other', 'Prior period'].includes(form.type) && <label className="text-[11px] text-muted">Reason *<input className={`${input} mt-0.5 block w-64`} value={form.reason} onChange={(e) => set('reason', e.target.value)} /></label>}
            <label className="text-[11px] text-muted">Line invoice no.<input className={`${input} mt-0.5 block w-36`} value={form.line_invoice_no} onChange={(e) => set('line_invoice_no', e.target.value)} /></label>
            <label className="text-[11px] text-muted">Invoice copy<input type="file" className="mt-0.5 block text-xs" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.docx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            {ev && <GbChip label={ev.chip} />}
            {ev?.info?.booking_ref && <span className="text-muted">{ev.info.booking_ref} · {ev.info.customer ?? '—'} · {ev.info.lane} · {ev.info.containers} container(s) · {ev.info.freight_terms ?? '—'}</span>}
            {ev?.owed ? <span>Owed <b className="text-[18px]">{money(ev.owed)}</b> USD</span> : ev && !ev.ok ? <span className={ev.chip === 'SKIPPED' ? 'text-muted' : 'text-red-600'}>{ev.reason}</span> : null}
          </div>
          {ev?.info?.prepaid && <p className="mt-2 rounded-md bg-was px-3 py-2 text-sm text-wa">This booking is Prepaid; give-backs usually apply to Collect.</p>}
          {ev?.info?.other_agent && <label className="mt-2 flex items-center gap-2 rounded-md bg-was px-3 py-2 text-sm text-wa"><input type="checkbox" checked={form.other_agent_ok} onChange={(e) => set('other_agent_ok', e.target.checked)} />This booking belongs to {ev.info.other_agent}, not {agentName}. Tick to continue anyway.</label>}
          {dates && <p className="mt-2 text-sm text-muted">Containers discharged: {dates.pod ?? 'not recorded'} · Empty container returned: {dates.empty ?? 'not recorded'}{dates.pod && dates.empty ? ` · ${Math.round((new Date(dates.empty).getTime() - new Date(dates.pod).getTime()) / 86400000)} days between` : ''} (for checking; not written into the row)</p>}
          <div className="mt-4 flex gap-2"><button className={primary} disabled={busy || !ev?.ok} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button><button className={btn} onClick={() => { setForm(null); setFile(null) }}>Cancel</button></div>
        </div>
      )}

      <div className={`${card} overflow-x-auto`}>
        <table className="w-full min-w-[60rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[12px] uppercase tracking-wide text-muted"><th className="px-4 py-3">Type</th><th className="px-3">Booking</th><th className="px-3">Container</th><th className="px-3 text-right">Cont.</th><th className="px-3 text-right">Agent rate</th><th className="px-3 text-right">Line billed</th><th className="px-3 text-right">Owed (USD)</th><th className="px-3">Link</th><th className="px-3">Agreed?</th><th className="px-3">Status</th><th className="px-3" /></tr></thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.id} className="border-b border-line last:border-0 align-top">
                <td className="px-4 py-3">{g.type}{g.type === 'Prior period' && g.original_month ? <span className="block text-xs text-muted">for {monthTitle(g.original_month.slice(0, 7))}</span> : null}{g.carried_from_id ? <span className="block text-xs text-wa">carried from last month</span> : null}{g.reason ? <span className="block text-xs text-muted">{g.reason}</span> : null}{g.days ? <span className="block text-xs text-muted">{g.days} days × {g.rate_per_day}</span> : null}</td>
                <td className="px-3 py-3 font-mono text-xs">{g.booking_id ? <Link className="text-acc hover:underline" to={`/freight/${g.booking_id}`}>{refs.get(g.booking_id) ?? g.booking_ref}</Link> : g.booking_ref ?? '—'}</td>
                <td className="px-3 py-3 font-mono text-xs">{g.container_no ?? '—'}</td>
                <td className="px-3 py-3 text-right font-mono">{g.containers}</td>
                <td className="px-3 py-3 text-right font-mono">{g.agent_rate === null ? '—' : money(g.agent_rate)}</td>
                <td className="px-3 py-3 text-right font-mono">{g.line_billed_rate === null ? '—' : money(g.line_billed_rate)}</td>
                <td className="px-3 py-3 text-right font-mono font-bold text-heading">{money(g.owed_amount)}</td>
                <td className="px-3 py-3"><GbChip label={g.matched ? 'LINKED' : 'NOT MATCHED'} /></td>
                <td className="px-3 py-3"><span className={g.dispute_status === 'Disputed' ? 'font-semibold text-wa' : ''}>{g.dispute_status}</span>{g.dispute_note ? <span className="block max-w-[14rem] text-xs text-muted">{g.dispute_note}</span> : null}<button className={link} onClick={() => void openNotes(g)}>history</button></td>
                <td className="px-3 py-3">{status}</td>
                <td className="px-3 py-3 text-right whitespace-nowrap">
                  {g.invoice_file_path && <button className={`${link} mr-2`} onClick={() => void openInvoice(g.invoice_file_path as string)}>invoice</button>}
                  {editable && <>
                    <button className={`${link} mr-2`} onClick={() => setDispute({ id: g.id, note: g.dispute_note ?? '' })}>{g.dispute_status === 'Agreed' ? 'dispute' : 'agree'}</button>
                    <button className={`${link} mr-2`} onClick={() => { setForm(fromRow(g)); setFile(null) }}>edit</button>
                    <button className="text-xs text-red-600 hover:underline" onClick={() => void del(g.id)}>delete</button></>}
                </td>
              </tr>))}
            {rows.length === 0 && <tr><td colSpan={11} className="px-6 py-10 text-center text-muted">No give-backs in this SOA yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {dispute && (() => { const g = rows.find((r) => r.id === dispute.id); if (!g) return null; const toDisputed = g.dispute_status === 'Agreed'; return (
        <Modal title={toDisputed ? 'Mark as Disputed' : 'Mark as Agreed'} onClose={() => setDispute(null)}>
          <p className="mb-2 text-sm text-muted">{toDisputed ? 'A Disputed row stays on the tab but is not deducted until it is Agreed.' : 'The amount is deducted again.'}</p>
          <textarea className={`${input} h-24 w-full py-2`} maxLength={300} placeholder="Note (up to 300 characters)" value={dispute.note} onChange={(e) => setDispute({ ...dispute, note: e.target.value })} />
          <div className="mt-4 flex justify-end gap-2"><button className={btn} onClick={() => setDispute(null)}>Cancel</button><button className={primary} disabled={toDisputed && !dispute.note.trim()} onClick={() => void setStatus(g.id, toDisputed ? 'Disputed' : 'Agreed', dispute.note)}>{toDisputed ? 'Mark Disputed' : 'Mark Agreed'}</button></div>
        </Modal>) })()}
      {notes && <Modal title={`History: ${notes.title}`} onClose={() => setNotes(null)}>
        {notes.list.length === 0 ? <p className="text-sm text-muted">No note yet.</p> : <ul className="space-y-1.5 text-sm">{notes.list.map((n, i) => <li key={i}><span className="text-muted">{fmtDateTime(n.at)} · {n.by_name} ·</span> <b>{n.status}</b>{n.note ? `: ${n.note}` : ''}</li>)}</ul>}
        <div className="mt-4 flex justify-end"><button className={btn} onClick={() => setNotes(null)}>Close</button></div></Modal>}
      {importing && <ImportDialog month={month} tenant={tenant ?? ''} onClose={() => setImporting(false)} onImported={() => void onChanged()} onDone={async (t) => { setImporting(false); onMsg(true, t); await onChanged() }} />}
    </div>
  )
}

/* ── G10: Excel import with a preview. Nothing is saved until Import is pressed. ───────────── */
interface ImpRow extends Form { row: number; on: boolean }
const HEAD: Record<string, keyof Form> = { type: 'type', 'booking no.': 'booking_ref', 'booking no': 'booking_ref', 'container no.': 'container_no', 'container no': 'container_no', containers: 'containers', 'agent rate': 'agent_rate', 'line billed': 'line_billed', days: 'days', 'rate per day': 'rate_per_day', reason: 'reason', 'line invoice no.': 'line_invoice_no', 'line invoice no': 'line_invoice_no', owed: 'owed' }

function ImportDialog({ month, tenant, onClose, onDone, onImported }: { month: SoaMonth; tenant: string; onClose: () => void; onDone: (text: string) => void; onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [rows, setRows] = useState<ImpRow[]>([])
  const [res, setRes] = useState<Eval[]>([])
  const [keep, setKeep] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState<{ added: number; flagged: number; skipped: number; errors: number } | null>(null)
  const ver = useRef(0)

  const pick = async (f: File | null) => {
    setErr(''); setFile(f); setRows([]); setRes([]); if (!f) return
    try {
      const t = await readStatement(f)
      if (t.length < 2) { setErr('The file has no data rows.'); return }
      if (t.length - 1 > 500) { setErr('At most 500 rows can be imported at once.'); return }
      const head = t[0].map((h) => String(h ?? '').trim().toLowerCase())
      const idx: Partial<Record<keyof Form, number>> = {}
      head.forEach((h, i) => { const k = HEAD[h]; if (k) idx[k] = i })
      if (idx.booking_ref === undefined && idx.container_no === undefined) { setErr('The file needs a Booking no. or Container no. column. Use the template.'); return }
      const out: ImpRow[] = []
      t.slice(1).forEach((r, i) => {
        if (!r.some((x) => String(x ?? '').trim())) return
        const get = (k: keyof Form) => (idx[k] === undefined ? '' : String(r[idx[k] as number] ?? '').trim())
        const type = (GIVEBACK_TYPES.find((x) => x.toLowerCase() === get('type').toLowerCase()) ?? (get('type') || 'Rate difference')) as GivebackType
        out.push({ ...blank(type), row: i + 2, on: true, booking_ref: get('booking_ref'), container_no: get('container_no').toUpperCase(), containers: get('containers'), agent_rate: get('agent_rate'), line_billed: get('line_billed'), days: get('days'), rate_per_day: get('rate_per_day'), reason: get('reason'), owed: get('owed'), line_invoice_no: get('line_invoice_no') })
      })
      setRows(out)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not read the file.') }
  }
  const check = useCallback(async (list: ImpRow[]) => {
    const v = ++ver.current
    const { data, error } = await supabase.rpc('soa_gb_preview', { p_month: month.id, p_rows: list.map((r) => ({ ...r })) })
    if (v !== ver.current) return
    if (error) { setErr(error.message); return }
    setRes((data as Eval[]) ?? [])
  }, [month.id])
  useEffect(() => { if (!rows.length) return; const t = setTimeout(() => void check(rows), 400); return () => clearTimeout(t) }, [rows, check])

  const edit = (i: number, k: keyof ImpRow, v: string | boolean) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  const chipOf = (i: number) => res[i]?.chip ?? '…'
  const counts = (c: string) => rows.filter((_, i) => chipOf(i) === c).length
  const importable = rows.filter((r, i) => r.on && res[i]?.ok)
  const go = async () => {
    setBusy(true); setErr('')
    let keepPath: string | null = null
    if (keep && file) {
      keepPath = `${tenant}/soa/giveback/import-${month.id.slice(0, 8)}-${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_')}`
      const up = await supabase.storage.from('ff-doc-files').upload(keepPath, file, { upsert: false, contentType: file.type || 'application/octet-stream' })
      if (up.error) { setBusy(false); setErr(up.error.message); return }
    }
    const { data, error } = await supabase.rpc('soa_gb_import', { p_month: month.id, p_rows: importable.map((r) => ({ ...r })), p_file_name: file?.name ?? null, p_keep_path: keepPath })
    setBusy(false)
    if (error) { if (keepPath) await supabase.storage.from('ff-doc-files').remove([keepPath]); setErr(error.message); return }
    // the server only saw the rows that were ticked and valid, so skipped and error counts come from the preview the Admin looked at
    setSummary({ ...(data as { added: number; flagged: number }), skipped: counts('SKIPPED'), errors: counts('ERROR') })
    onImported()
  }
  const failed = () => saveCsv('Give-backs-skipped-and-errors', [[...TEMPLATE, 'Result', 'Reason'], ...rows.map((r, i) => [r.type, r.booking_ref, r.container_no, r.containers, r.agent_rate, r.line_billed, r.days, r.rate_per_day, r.reason, r.line_invoice_no, chipOf(i), res[i]?.reason ?? '']).filter((_, i) => ['ERROR', 'SKIPPED'].includes(chipOf(i)))])
  const cell = (i: number, k: keyof ImpRow, w: string) => <input className={`${input} h-7 ${w} px-1.5 text-xs`} value={String(rows[i][k] ?? '')} onChange={(e) => edit(i, k, e.target.value)} />

  if (summary) return (
    <Modal title="Import finished" onClose={() => onDone(`Imported ${summary.added} give-back row(s).`)}>
      <p className="text-sm"><b>{summary.added}</b> added · <b>{summary.flagged}</b> flagged NOT MATCHED · <b>{summary.skipped}</b> skipped · <b>{summary.errors}</b> with errors</p>
      <div className="mt-4 flex justify-end gap-2">{(summary.skipped + summary.errors > 0 || counts('ERROR') + counts('SKIPPED') > 0) && <button className={btn} onClick={failed}>Download skipped and error rows</button>}<button className={primary} onClick={() => onDone(`Imported ${summary.added} give-back row(s) (${summary.flagged} not matched, ${summary.skipped} skipped, ${summary.errors} with errors).`)}>Close</button></div>
    </Modal>)
  return (
    <Modal title="Import give-backs from Excel" onClose={onClose}>
      <p className="mb-2 text-sm text-muted">{monthTitle(month.month.slice(0, 7))} · .xlsx or .csv, up to 500 rows, columns as in the template. Nothing is saved until you press Import.</p>
      <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      {rows.length > 0 && <>
        <p className="mt-3 text-sm"><b>{counts('LINKED')}</b> LINKED · <b>{counts('NOT MATCHED')}</b> NOT MATCHED · <b className={counts('ERROR') ? 'text-red-600' : ''}>{counts('ERROR')}</b> ERROR · <b>{counts('SKIPPED')}</b> SKIPPED</p>
        <div className="mt-2 max-h-80 overflow-auto rounded-md border border-line">
          <table className="w-full text-xs"><thead><tr className="bg-surface-2 text-left"><th className="p-1.5" /><th>Row</th><th>Type</th><th>Booking</th><th>Container</th><th>Cont.</th><th>Agent rate</th><th>Billed</th><th>Days</th><th>Per day</th><th>Reason</th><th>Result</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.row} className="border-t border-line align-top">
                <td className="p-1.5"><input type="checkbox" checked={r.on} onChange={(e) => edit(i, 'on', e.target.checked)} /></td><td>{r.row}</td>
                <td><select className={`${input} h-7 px-1 text-xs`} value={r.type} onChange={(e) => edit(i, 'type', e.target.value)}>{GIVEBACK_TYPES.map((t) => <option key={t}>{t}</option>)}</select></td>
                <td>{cell(i, 'booking_ref', 'w-32')}</td><td>{cell(i, 'container_no', 'w-28')}</td><td>{cell(i, 'containers', 'w-12')}</td><td>{cell(i, 'agent_rate', 'w-16')}</td><td>{cell(i, 'line_billed', 'w-16')}</td><td>{cell(i, 'days', 'w-12')}</td><td>{cell(i, 'rate_per_day', 'w-16')}</td><td>{cell(i, 'reason', 'w-28')}</td>
                <td className="pr-2"><GbChip label={chipOf(i) === '…' ? 'SKIPPED' : chipOf(i)} />{res[i]?.reason ? <span className="block max-w-[14rem] text-[11px] text-muted">{res[i].reason}</span> : null}{res[i]?.ok && res[i].owed ? <span className="block font-bold">{money(res[i].owed as number)}</span> : null}{res[i]?.info?.other_agent && !r.other_agent_ok ? <label className="block text-[11px]"><input type="checkbox" checked={r.other_agent_ok} onChange={(e) => edit(i, 'other_agent_ok', e.target.checked)} /> other agent: tick</label> : null}</td>
              </tr>))}</tbody></table>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />Keep a copy with this SOA</label>
      </>}
      <div className="mt-4 flex justify-end gap-2"><button className={btn} onClick={onClose}>Cancel</button><button className={primary} disabled={busy || importable.length === 0} onClick={() => void go()}>{busy ? 'Importing…' : `Import ${importable.length} row(s)`}</button></div>
    </Modal>
  )
}
