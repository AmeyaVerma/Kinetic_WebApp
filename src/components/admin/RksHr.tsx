import { useBackState } from '../../lib/backState'
import { RowOpen } from '../ui/RowOpen'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { askText } from '../ui/askText'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { designationOf, loadEmployees, type EmpRow } from './RksPeopleSalary'

/**
 * RKS HR (SQL 2050): the monthly attendance calendar and the employment agreements. Admins and HR (the box hr.rks.use, Chitra) only;
 * the database refuses everyone else (rks_salary_ok). Until 2050 is applied the parts say so.
 */

const missingTable = (m: string) => /does not exist|schema cache|relation .* not|could not find the function/i.test(m)
const inputCls = 'w-full rounded-input border border-line bg-surface px-3 py-1.5 text-sm'
const pad = (n: number) => String(n).padStart(2, '0')
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayIso = () => isoDay(new Date())
const thisMonth = () => todayIso().slice(0, 7)
const monthName = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
const shiftMonth = (m: string, by: number) => { const d = new Date(m + '-01T00:00:00'); d.setMonth(d.getMonth() + by); return isoDay(d).slice(0, 7) }
const daysOf = (m: string) => { const first = new Date(m + '-01T00:00:00'); const n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate(); return Array.from({ length: n }, (_, i) => `${m}-${pad(i + 1)}`) }
const isSunday = (d: string) => new Date(d + 'T00:00:00').getDay() === 0
const activeEmp = (e: EmpRow) => !!(e.name ?? '').trim() && !['Exited', 'Inactive', 'Suspended'].includes(e.status ?? 'Active')

type Mark = 'present' | 'absent' | 'half'
const MARK_LABEL: Record<Mark, string> = { present: 'Present', absent: 'Absent', half: 'Half day' }
const MARK_SHORT: Record<Mark, string> = { present: 'P', absent: 'A', half: 'H' }
const MARK_CLS: Record<Mark, string> = { present: 'bg-primary/15 text-primary', absent: 'bg-ers text-er', half: 'bg-was text-wa' }

/* ── Attendance ─────────────────────────────────────── */
export function AttendanceTab() {
  const [month, setMonthNow] = useBackState('rks-hr.month', thisMonth())
  // RKS motion C6 (21 Dec): the day grid slides left or right as the month changes (nothing on first show)
  const [slide, setSlide] = useState('')
  const setMonth = (m: string) => { setSlide(m > month ? 'm-month-next' : m < month ? 'm-month-prev' : ''); setMonthNow(m) }
  const [emps, setEmps] = useState<EmpRow[] | null>(null)
  const [marks, setMarks] = useState<Map<string, Map<string, Mark>>>(new Map())
  const [sel, setSel] = useState<string | null>(null)
  const [brush, setBrush] = useState<Mark | 'clear'>('present')
  const [missing, setMissing] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const days = useMemo(() => daysOf(month), [month])
  const today = todayIso()

  const load = useCallback(async () => {
    const [e, a] = await Promise.all([
      loadEmployees(),
      supabase.from('rks_attendance').select('employee_id, day, status').gte('day', `${month}-01`).lte('day', daysOf(month).slice(-1)[0]).limit(5000),
    ])
    if (a.error) { setMissing(missingTable(a.error.message)); if (!missingTable(a.error.message)) setMsg({ ok: false, text: a.error.message }) }
    const people = (e ?? []).filter(activeEmp).sort((x, y) => (x.name ?? '').localeCompare(y.name ?? ''))
    setEmps(people)
    const m = new Map<string, Map<string, Mark>>()
    for (const r of ((a.data as { employee_id: string; day: string; status: Mark }[] | null) ?? [])) {
      if (!m.has(r.employee_id)) m.set(r.employee_id, new Map())
      m.get(r.employee_id)!.set(r.day, r.status)
    }
    setMarks(m)
    setSel((cur) => cur && people.some((p) => p.id === cur) ? cur : people[0]?.id ?? null)
  }, [month])
  useEffect(() => { void load() }, [load])

  const set = async (empId: string, list: string[], status: Mark | null) => {
    if (list.length === 0) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('rks_attendance_set', { p_employee: empId, p_days: list, p_status: status })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMarks((cur) => {
      const next = new Map<string, Map<string, Mark>>(cur)
      const one = new Map<string, Mark>(next.get(empId))
      for (const d of list) { if (status) one.set(d, status); else one.delete(d) }
      next.set(empId, one)
      return next
    })
  }

  const count = (empId: string) => {
    const m = marks.get(empId) ?? new Map<string, Mark>()
    let p = 0, a = 0, h = 0
    for (const v of m.values()) { if (v === 'present') p++; else if (v === 'absent') a++; else h++ }
    const open = days.filter((d) => d <= today && !m.has(d)).length
    return { p, a, h, open, unpaid: a + h * 0.5 }
  }

  if (missing) return <Card className="p-6 text-center text-sm text-muted">Attendance opens once the database update for the HR tab (SQL 2050) is applied.</Card>
  if (!emps) return <Card className="p-6 text-sm text-muted">Loading…</Card>
  const person = emps.find((e) => e.id === sel) ?? null
  const pm = person ? marks.get(person.id) ?? new Map<string, Mark>() : new Map<string, Mark>()
  const lead = (new Date(days[0] + 'T00:00:00').getDay() + 6) % 7 // Monday first
  const rest = person ? days.filter((d) => d <= today && !pm.has(d) && !isSunday(d)) : []

  return (
    <div className="space-y-4" data-testid="hr-attendance">
      <Card className="flex flex-wrap items-center gap-3 px-5 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-heading">Attendance</p>
          <p className="text-xs text-muted">Mark each day present, absent or half day. Salary cuts a day's pay for each absent day and half a day's pay for each half day. A day with no mark is paid.</p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Previous month" className="rounded-btn border border-line p-1.5 hover:bg-surface-2" onClick={() => setMonth(shiftMonth(month, -1))}><ChevronLeft size={14} /></button>
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} className="rounded-input border border-line bg-surface px-2 py-1 text-sm" />
          <button type="button" aria-label="Next month" className="rounded-btn border border-line p-1.5 hover:bg-surface-2" onClick={() => setMonth(shiftMonth(month, 1))}><ChevronRight size={14} /></button>
        </div>
      </Card>
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">Person ({emps.length})</th><th className="px-3 py-3 text-right font-medium">Present</th>
              <th className="px-3 py-3 text-right font-medium">Absent</th><th className="px-3 py-3 text-right font-medium">Half day</th>
              <th className="px-3 py-3 text-right font-medium">Not marked</th><th className="px-3 py-3 text-right font-medium">Unpaid days</th>
            </tr></thead>
            <tbody>
              {emps.map((e) => {
                const c = count(e.id)
                return (
                  <tr key={e.id} className={`cursor-pointer border-b border-line last:border-0 hover:bg-surface-2 ${sel === e.id ? 'bg-primary/5' : ''}`} onClick={() => setSel(e.id)}>
                    <td className="px-5 py-2.5"><p className="text-[13px] font-medium text-link"><RowOpen onOpen={() => setSel(e.id)}>{e.name}</RowOpen></p><p className="text-[11px] text-muted">{designationOf(e) || e.code || ''}</p></td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{c.p}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{c.a || '-'}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{c.h || '-'}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted">{c.open}</td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{c.unpaid || '-'}</td>
                  </tr>
                )
              })}
              {emps.length === 0 && <tr><td colSpan={6} className="px-5 py-8 text-center text-sm text-muted">Nobody to show. Add people on the People tab.</td></tr>}
            </tbody>
          </table>
        </Card>

        {person && (
          <Card className="space-y-3 p-5" data-testid="hr-calendar">
            <div>
              <p className="text-sm font-semibold text-heading">{person.name}</p>
              <p className="text-xs text-muted">{monthName(month)}. Pick a mark, then click the days.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['present', 'absent', 'half', 'clear'] as const).map((b) => (
                <button key={b} type="button" onClick={() => setBrush(b)}
                  className={`rounded-btn border px-2.5 py-1 text-xs font-medium ${brush === b ? 'border-accent ring-1 ring-accent' : 'border-line'} ${b === 'clear' ? '' : MARK_CLS[b]}`}>
                  {b === 'clear' ? 'Clear' : MARK_LABEL[b]}
                </button>
              ))}
            </div>
            <div key={month} className={`keep-grid grid grid-cols-7 gap-1 text-center text-[11px] ${slide}`}>
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <span key={d} className="py-1 font-medium text-muted">{d}</span>)}
              {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
              {days.map((d) => {
                const v = pm.get(d)
                const future = d > today
                return (
                  <button key={d} type="button" disabled={future || busy} title={v ? MARK_LABEL[v] : future ? 'Later' : 'Not marked'}
                    onClick={() => void set(person.id, [d], brush === 'clear' ? null : brush)}
                    className={`flex h-11 flex-col items-center justify-center rounded-btn border text-xs ${v ? `${MARK_CLS[v]} border-transparent` : 'border-line'} ${future ? 'opacity-40' : 'hover:ring-1 hover:ring-accent'} ${d === today ? 'font-bold' : ''} ${isSunday(d) && !v ? 'text-muted' : ''}`}>
                    <span>{Number(d.slice(8))}</span>
                    <span className="text-[10px] font-semibold">{v ? MARK_SHORT[v] : ''}</span>
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" disabled={busy || rest.length === 0} onClick={() => void set(person.id, rest, 'present')}>Mark the rest present ({rest.length})</Button>
              <span className="text-[11px] text-muted">Days up to today with no mark, Sundays left out.</span>
            </div>
            {(() => { const c = count(person.id); return <p className="text-xs text-body">Present {c.p} · Absent {c.a} · Half day {c.h} · Unpaid days <b>{c.unpaid}</b></p> })()}
            <p className="text-[11px] text-muted">Once this month's salary is marked paid for {person.name}, the month's days are locked.</p>
          </Card>
        )}
      </div>
    </div>
  )
}

/* ── Agreements ─────────────────────────────────────── */
const KINDS = ['Employment agreement', 'Offer letter', 'Appointment letter', 'Increment letter', 'NDA', 'Other'] as const
interface Agreement {
  id: string; employee_id: string; kind: string; designation: string | null; start_date: string | null; end_date: string | null; probation_end: string | null
  notice_days: number | null; signed_on: string | null; file_name: string | null; storage_path: string | null; note: string | null; created_at: string
}
const daysTo = (d: string) => Math.ceil((new Date(d + 'T00:00:00').getTime() - new Date(todayIso() + 'T00:00:00').getTime()) / 86400000)

export function AgreementsPanel({ employeeId }: { employeeId?: string }) {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [rows, setRows] = useState<Agreement[] | null>(null)
  const [emps, setEmps] = useState<EmpRow[]>([])
  const [missing, setMissing] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [open, setOpen] = useState(false)
  const load = useCallback(async () => {
    let q = supabase.from('rks_agreements').select('id, employee_id, kind, designation, start_date, end_date, probation_end, notice_days, signed_on, file_name, storage_path, note, created_at').is('removed_at', null)
    if (employeeId) q = q.eq('employee_id', employeeId)
    const [a, e] = await Promise.all([q.order('created_at', { ascending: false }), employeeId ? Promise.resolve(null) : loadEmployees()])
    if (a.error) { setMissing(missingTable(a.error.message)); setRows([]); return }
    setRows((a.data as Agreement[] | null) ?? [])
    if (e) setEmps(e.filter((x) => !!(x.name ?? '').trim()))
  }, [employeeId])
  useEffect(() => { void load() }, [load])
  const view = async (path: string) => { const { data } = await supabase.storage.from('people-files').createSignedUrl(path, 120); if (data) window.open(data.signedUrl, '_blank', 'noopener') }
  const remove = async (a: Agreement) => {
    const why = await askText('Reason for removing this agreement', { label: 'It drops off the list; the record and file are kept.' })
    if (!why) return
    const { error } = await supabase.from('rks_agreements').update({ removed_at: new Date().toISOString(), remove_reason: why }).eq('id', a.id)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Removed from the list.' })
    if (!error) await load()
  }
  const nameOf = (id: string) => emps.find((e) => e.id === id)?.name ?? ''

  if (missing) return <Card className="p-5 text-sm text-muted">Agreements open once the database update for the HR tab (SQL 2050) is applied.</Card>
  return (
    <Card className="overflow-x-auto" data-testid="hr-agreements">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-heading">{employeeId ? 'Agreements' : 'Employment agreements'}</p>
          <p className="text-xs text-muted">Offer letters, appointment letters, employment agreements and NDAs, with their dates and the signed copy.</p>
        </div>
        <Button size="sm" onClick={() => setOpen(true)} data-testid="add-agreement"><Plus size={14} /> Add agreement</Button>
      </div>
      {msg && <p className={`px-5 pt-3 text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
      {rows === null ? <p className="p-5 text-sm text-muted">Loading…</p> : (
        <table className="w-full min-w-[46rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            {!employeeId && <th className="px-5 py-3 font-medium">Person</th>}
            <th className={`${employeeId ? 'px-5' : 'px-3'} py-3 font-medium`}>Paper</th><th className="px-3 py-3 font-medium">From</th><th className="px-3 py-3 font-medium">Till</th>
            <th className="px-3 py-3 font-medium">Probation till</th><th className="px-3 py-3 font-medium">Notice</th><th className="px-3 py-3 font-medium">Signed copy</th><th className="px-3 py-3" />
          </tr></thead>
          <tbody>
            {rows.map((a) => {
              const left = a.end_date ? daysTo(a.end_date) : null
              return (
                <tr key={a.id} className="border-b border-line last:border-0">
                  {!employeeId && <td className="px-5 py-2.5 text-[13px] font-medium text-heading">{nameOf(a.employee_id) || 'Unknown'}</td>}
                  <td className={`${employeeId ? 'px-5' : 'px-3'} py-2.5`}><p className="text-[13px] text-heading">{a.kind}</p>{(a.designation || a.note) && <p className="text-[11px] text-muted">{[a.designation, a.note].filter(Boolean).join(' · ')}</p>}</td>
                  <td className="px-3 py-2.5 text-xs">{a.start_date ?? '-'}</td>
                  <td className="px-3 py-2.5 text-xs">{a.end_date ?? 'No end date'}{left != null && left <= 30 && <span className="ml-1.5 rounded-full bg-ers px-2 py-[2px] text-[11px] font-semibold text-er">{left < 0 ? 'Ended' : left === 0 ? 'Ends today' : `Ends in ${left} ${left === 1 ? 'day' : 'days'}`}</span>}</td>
                  <td className="px-3 py-2.5 text-xs">{a.probation_end ?? '-'}</td>
                  <td className="px-3 py-2.5 text-xs">{a.notice_days != null ? `${a.notice_days} days` : '-'}</td>
                  <td className="px-3 py-2.5 text-xs">{a.storage_path ? <button className="text-link hover:underline" onClick={() => void view(a.storage_path!)}>{a.file_name ?? 'Open'}</button> : <span className="text-muted">Not uploaded</span>}{a.signed_on && <p className="text-[11px] text-muted">Signed {a.signed_on}</p>}</td>
                  <td className="px-3 py-2.5 text-right"><button className="text-xs text-accent-coral hover:underline" onClick={() => void remove(a)}>Remove</button></td>
                </tr>
              )
            })}
            {rows.length === 0 && <tr><td colSpan={employeeId ? 7 : 8} className="px-5 py-8 text-center text-sm text-muted">No agreements yet.</td></tr>}
          </tbody>
        </table>
      )}
      <AddAgreement open={open} onClose={() => setOpen(false)} employeeId={employeeId} emps={emps} tenantId={tenantId}
        onDone={(t) => { setOpen(false); setMsg({ ok: true, text: t }); void load() }} />
    </Card>
  )
}

function AddAgreement({ open, onClose, employeeId, emps, tenantId, onDone }: { open: boolean; onClose: () => void; employeeId?: string; emps: EmpRow[]; tenantId: string | null; onDone: (t: string) => void }) {
  const blank = { emp: employeeId ?? '', kind: 'Employment agreement', designation: '', start: '', end: '', probation: '', notice: '', signed: '', note: '' }
  const [f, setF] = useState(blank)
  const [file, setFile] = useState<File | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => { setF(blank); setFile(null); setErr(''); onClose() }
  const save = async () => {
    const emp = employeeId ?? f.emp
    if (!emp) { setErr('Pick the person.'); return }
    if (f.start && f.end && f.end < f.start) { setErr('The end date is before the start date.'); return }
    const notice = f.notice.trim() === '' ? null : Math.round(Number(f.notice))
    if (notice != null && (!Number.isFinite(notice) || notice < 0 || notice > 365)) { setErr('Notice is a number of days, 0 to 365.'); return }
    if (file && file.size > 10 * 1024 * 1024) { setErr('That file is over 10 MB.'); return }
    if (file && !/^(application\/pdf|image\/(png|jpeg))$/.test(file.type)) { setErr('Please upload a PDF, PNG or JPG.'); return }
    if (!tenantId) return
    setBusy(true); setErr('')
    let path: string | null = null
    if (file) {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'pdf'
      path = `${tenantId}/${emp}/agreement-${Date.now()}.${ext}`
      const up = await supabase.storage.from('people-files').upload(path, file, { contentType: file.type })
      if (up.error) { setBusy(false); setErr(up.error.message); return }
    }
    const { error } = await supabase.from('rks_agreements').insert({
      tenant_id: tenantId, employee_id: emp, kind: f.kind, designation: f.designation.trim() || null, start_date: f.start || null, end_date: f.end || null,
      probation_end: f.probation || null, notice_days: notice, signed_on: f.signed || null, file_name: file?.name ?? null, storage_path: path, note: f.note.trim() || null,
    })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setF(blank); setFile(null)
    onDone(`${f.kind} saved.`)
  }
  return (
    <Modal open={open} onClose={close} title="Add agreement" subtitle="The signed copy is private to Admins and HR."
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={close}>Cancel</Button><Button onClick={() => void save()} disabled={busy}>Save agreement</Button></div>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!employeeId && (
          <label className="block text-xs font-medium text-body sm:col-span-2">Person
            <select className={`${inputCls} mt-1`} value={f.emp} onChange={(e) => setF({ ...f, emp: e.target.value })}>
              <option value="">Pick…</option>
              {emps.filter(activeEmp).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
        )}
        <label className="block text-xs font-medium text-body">Paper
          <select className={`${inputCls} mt-1`} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
        </label>
        <label className="block text-xs font-medium text-body">Designation<input className={`${inputCls} mt-1`} value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} /></label>
        <label className="block text-xs font-medium text-body">From<input type="date" className={`${inputCls} mt-1`} value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
        <label className="block text-xs font-medium text-body">Till (leave empty if open-ended)<input type="date" className={`${inputCls} mt-1`} value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
        <label className="block text-xs font-medium text-body">Probation till<input type="date" className={`${inputCls} mt-1`} value={f.probation} onChange={(e) => setF({ ...f, probation: e.target.value })} /></label>
        <label className="block text-xs font-medium text-body">Notice period (days)<input type="number" min={0} max={365} className={`${inputCls} mt-1`} value={f.notice} onChange={(e) => setF({ ...f, notice: e.target.value })} /></label>
        <label className="block text-xs font-medium text-body">Signed on<input type="date" className={`${inputCls} mt-1`} value={f.signed} onChange={(e) => setF({ ...f, signed: e.target.value })} /></label>
        <label className="block text-xs font-medium text-body">Signed copy (PDF, PNG or JPG)<input type="file" accept="application/pdf,image/png,image/jpeg" className="mt-1 block w-full text-xs" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label className="block text-xs font-medium text-body sm:col-span-2">Note<input className={`${inputCls} mt-1`} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      </div>
      {err && <p className="mt-3 text-sm text-accent-coral">{err}</p>}
    </Modal>
  )
}
