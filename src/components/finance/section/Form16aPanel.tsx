import { useBackState } from '../../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { useAccess } from '../../../lib/access'
import { useAuthStore } from '../../../store/useAuthStore'
import { uploadProblem } from '../../../lib/uploadRules'
import { signedUrl } from '../../../lib/ffDocs'
import { openInTab } from '../../../lib/openFile'
import { fmtDate } from '../../../lib/dates'
import { money } from '../../../lib/invoiceCalc'
import { Button } from '../../ui/Button'
import { isFx } from './fxFinance'

/**
 * Change 2 (19 Dec 2026, SQL 1520): Form 16A from customers, tracked each quarter. One row per customer and quarter in which they cut TDS
 * on our invoices (the receipt date decides the quarter). Due 15 days after the quarter's TDS return date: Q1 15 Aug, Q2 15 Nov,
 * Q3 15 Feb, Q4 15 Jun. Missing after that, the bell reminds Finance and Admin every week until it is recorded here.
 */
interface Row {
  party_id: string; party_name: string | null; fy_code: string; quarter: number; tds_inr: number; receipts: number; due_on: string; status: 'Received' | 'Missing' | 'Not due yet'
  cert_no: string | null; received_on: string | null; file_path: string | null; file_name: string | null; saved_by_name: string | null; saved_at: string | null
}
const fyLabel = (c: string) => `FY 20${c.slice(0, 2)}-${c.slice(2)}`
const currentFy = () => {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
  return `${String(y % 100).padStart(2, '0')}${String((y + 1) % 100).padStart(2, '0')}`
}
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)
const TONE: Record<Row['status'], string> = { Received: 'bg-oks text-ok', Missing: 'bg-ers text-er', 'Not due yet': 'bg-surface-2 text-muted' }

export function Form16aPanel() {
  const access = useAccess()
  const canSave = access.can(isFx() ? 'cfs.invoices.use' : 'acc.receipts.use')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [fy, setFy] = useBackState('form16a-panel.fy', 'all')
  const [show, setShow] = useBackState<'all' | 'Missing' | 'Not due yet' | 'Received'>('form16a-panel.show', 'all')
  const [editing, setEditing] = useState<string | null>(null)
  const [cert, setCert] = useState('')
  const [on, setOn] = useState(todayIst())
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await (isFx() ? supabase.rpc('cfs_form16a_list') : supabase.rpc('tds_form16a_list', { p_fy: null }))
    if (error) { setMsg(error.message); setRows([]); return }
    setRows(((data as Row[]) ?? []).map((r) => ({ ...r, tds_inr: Number(r.tds_inr), quarter: Number(r.quarter) })))
  }, [])
  useEffect(() => { void load() }, [load])

  const fys = useMemo(() => [...new Set([currentFy(), ...(rows ?? []).map((r) => r.fy_code)])].sort().reverse(), [rows])
  const shown = (rows ?? []).filter((r) => (fy === 'all' || r.fy_code === fy) && (show === 'all' || r.status === show))
  const missing = (rows ?? []).filter((r) => r.status === 'Missing').length
  const keyOf = (r: Row) => `${r.party_id}-${r.fy_code}-${r.quarter}`

  const save = async (r: Row) => {
    setMsg('')
    if (file) { const p = uploadProblem(file); if (p) { setMsg(p); return } }
    if (!file && !cert.trim()) { setMsg('Upload the Form 16A or enter its certificate number.'); return }
    setBusy(true)
    let path: string | null = null
    if (file) {
      const tenant = useAuthStore.getState().activeCompanyId
      path = `${tenant}/receipts/form16a/${r.party_id}/${r.fy_code}-Q${r.quarter}-${Date.now()}-${safeName(file.name)}`
      const up = await supabase.storage.from(isFx() ? 'cfs-files' : 'ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
      if (up.error) { setBusy(false); setMsg(up.error.message); return }
    }
    const args = { p_party: r.party_id, p_fy: r.fy_code, p_quarter: r.quarter, p_cert: cert, p_on: on, p_path: path, p_name: file?.name ?? null }
    const { error } = await (isFx() ? supabase.rpc('cfs_form16a_save', args) : supabase.rpc('save_form16a', args))
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setEditing(null); setCert(''); setFile(null); setOn(todayIst())
    setMsg(`Form 16A recorded for ${r.party_name ?? 'the customer'}, Q${r.quarter} ${fyLabel(r.fy_code)}.`)
    await load()
  }

  const sel = 'rounded-btn border border-line bg-surface px-2.5 py-1.5 text-xs text-heading'
  return (
    <section className="rounded-card border border-line bg-surface p-4 shadow-card" data-testid="form16a-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-heading">Form 16A from customers</h2>
          <p className="text-xs text-muted">Each quarter a customer cut TDS on our invoices. Due 15 days after the quarter's TDS return date (Q1 15 Aug, Q2 15 Nov, Q3 15 Feb, Q4 15 Jun).{isFx() ? '' : ' Missing ones are reminded on the bell every week.'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {missing > 0 && <span className="rounded-badge bg-ers px-2 py-0.5 text-[11px] font-semibold text-er">{missing} missing</span>}
          <select aria-label="Financial year" className={sel} value={fy} onChange={(e) => setFy(e.target.value)}>
            <option value="all">All years</option>
            {fys.map((c) => <option key={c} value={c}>{fyLabel(c)}</option>)}
          </select>
          <select aria-label="Status" className={sel} value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
            <option value="all">Every status</option><option>Missing</option><option>Not due yet</option><option>Received</option>
          </select>
        </div>
      </div>
      {rows === null ? <p className="mt-3 text-xs text-muted">Loading…</p> : shown.length === 0 ? (
        <p className="mt-3 text-xs text-muted">{(rows ?? []).length === 0 ? 'No customer has cut TDS on a receipt yet.' : 'Nothing matches these filters.'}</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="py-2 pr-3">Customer</th><th className="pr-3">Quarter</th><th className="pr-3 text-right">TDS (₹)</th><th className="pr-3">Due</th><th className="pr-3">Status</th><th className="pr-3">Certificate</th><th /></tr></thead>
            <tbody>
              {shown.map((r) => {
                const k = keyOf(r)
                return (
                  <tr key={k} className="border-b border-line align-top last:border-0">
                    <td className="py-2 pr-3 text-heading">{r.party_name ?? '—'}</td>
                    <td className="pr-3">Q{r.quarter} {fyLabel(r.fy_code)}<span className="block text-[10px] text-muted">{r.receipts} receipt{r.receipts === 1 ? '' : 's'}</span></td>
                    <td className="pr-3 text-right font-mono">{money(r.tds_inr)}</td>
                    <td className="pr-3">{fmtDate(r.due_on)}</td>
                    <td className="pr-3"><span className={`rounded-badge px-2 py-0.5 text-[10px] font-semibold ${TONE[r.status]}`}>{r.status}</span></td>
                    <td className="pr-3">
                      {r.status === 'Received' ? (
                        <span>{r.cert_no ?? ''}{r.file_path && <button className="ml-1 text-link hover:underline" onClick={async () => { if (!(await openInTab(() => (isFx() ? supabase.storage.from('cfs-files').createSignedUrl(r.file_path as string, 300).then((x) => x.data?.signedUrl) : signedUrl(r.file_path as string))))) setMsg('The file could not be opened.') }}>{r.file_name ?? 'View'}</button>}
                          <span className="block text-[10px] text-muted">{r.received_on ? `Received ${fmtDate(r.received_on)}` : ''}{r.saved_by_name ? ` · ${r.saved_by_name}` : ''}</span></span>
                      ) : '—'}
                    </td>
                    <td className="text-right">
                      {canSave && (editing === k ? (
                        <div className="flex flex-col items-end gap-1.5">
                          <input value={cert} onChange={(e) => setCert(e.target.value)} placeholder="Certificate number" maxLength={60} className={`${sel} w-44`} />
                          <label className="flex items-center gap-1 text-[11px] text-muted">Received on <input type="date" max={todayIst()} value={on} onChange={(e) => setOn(e.target.value)} className={sel} /></label>
                          <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="w-52 text-[11px]" />
                          <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button><Button size="sm" disabled={busy} className="disabled:opacity-50" onClick={() => void save(r)}>{busy ? 'Saving…' : 'Save'}</Button></span>
                        </div>
                      ) : <button className="font-semibold text-link hover:underline" onClick={() => { setEditing(k); setCert(r.cert_no ?? ''); setOn(r.received_on ?? todayIst()); setFile(null); setMsg('') }}>{r.status === 'Received' ? 'Change' : 'Record Form 16A'}</button>)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {msg && <p className={`mt-2 text-xs ${/recorded/.test(msg) ? 'text-primary' : 'text-red-600'}`}>{msg}</p>}
    </section>
  )
}
