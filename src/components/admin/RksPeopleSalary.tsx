import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Download, Landmark, Plus } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { askText } from '../ui/askText'
import { companyKindOf } from '../../lib/companyKind'
import { fmtDateTime } from '../../lib/dates'
import { downloadPayslip, monthLabel } from './payslipPdf'
import { useCompanyKind } from '../../lib/company'

/**
 * RKS final A (People and salary, decisions 253-268), Admin only:
 * - People holds every employee, with or without an ERP login. A person without a login is an employees row (data.platformRole 'none').
 * - Add person: name, role, phone, joining date (and licence expiry for a driver); KYC files go on their page.
 * - Salary on each person: monthly amount, pay day, bank details, advances (taken out of the next salary run).
 * - Salary tab: one run per month, leave days and their deduction, "Mark paid" (no money moves), PDF payslip.
 * - Driver's licence: a warning from 30 days before it runs out.
 * Tables come from SQL 1103; until it is applied the salary parts say so.
 */

export interface EmpRow { id: string; code: string | null; name: string | null; email: string | null; status: string | null; data: Record<string, unknown> }
const str = (v: unknown) => (typeof v === 'string' ? v : '')
export const designationOf = (e: EmpRow) => str(e.data?.designation)
export const isNoLogin = (e: EmpRow) => str(e.data?.platformRole) === 'none'
const inr = (n: number) => '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const todayIso = () => new Date().toISOString().slice(0, 10)
const thisMonth = () => new Date().toISOString().slice(0, 7)
const missingTable = (m: string) => /does not exist|schema cache|relation .* not/i.test(m)
const inputCls = 'w-full rounded-input border border-line bg-surface px-3 py-1.5 text-sm'
const ROLE_HINTS = ['Driver', 'Office staff', 'Accounts', 'Operations', 'Documentation', 'Sales', 'Peon', 'Manager']
const DOC_KINDS: [string, string][] = [['PAN', 'PAN card'], ['AADHAAR', 'Aadhaar card'], ['DRIVING_LICENCE', 'Driving licence'], ['BANK', 'Bank proof (cheque or passbook)'], ['PHOTO', 'Photo'], ['OTHER', 'Other']]

export async function loadEmployees(): Promise<EmpRow[] | null> {
  // Kinetic (sweep 18 Dec): ask for this company's people only, so the list never borrows another company's rows
  // when the same login is open on another company somewhere else.
  const { companies, activeCompanyId } = useAuthStore.getState()
  const kl = companyKindOf(companies.find((c) => c.id === activeCompanyId)?.name) === 'kinetic'
  let q = supabase.from('employees').select('id, code, name, email, status, data')
  if (kl && activeCompanyId) q = q.eq('tenant_id', activeCompanyId)
  const { data, error } = await q.order('name').limit(2000)
  return error ? null : ((data as EmpRow[] | null) ?? [])
}

/** Days until the driver's licence runs out, when that is 30 days or fewer (negative once it has run out); otherwise null. */
export function licenceDays(e: EmpRow): number | null {
  const d = str(e.data?.licenceExpiry)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null
  const left = Math.ceil((new Date(d + 'T00:00:00').getTime() - new Date(todayIso() + 'T00:00:00').getTime()) / 86400000)
  return left <= 30 ? left : null
}
export function LicenceBadge({ e }: { e: EmpRow }) {
  const d = licenceDays(e)
  if (d == null) return null
  return <span className="ml-1.5 rounded-full bg-ers px-2 py-[2px] text-[11px] font-semibold text-er" data-testid="licence-warning">{d < 0 ? 'Licence expired' : d === 0 ? 'Licence ends today' : `Licence ends in ${d} ${d === 1 ? 'day' : 'days'}`}</span>
}

/** One employee row in the open company. `login`: this person signs in to the ERP; otherwise they have no login. */
export async function addEmployee(f: { name: string; email?: string; role: string; phone: string; joined: string; licence: string; login?: boolean }): Promise<{ id: string; error: string | null }> {
  const tenantId = useAuthStore.getState().activeCompanyId
  const id = 'emp-' + crypto.randomUUID()
  if (!tenantId) return { id, error: 'Open a company first.' }
  const { data: codes } = await supabase.from('employees').select('code').like('code', 'EMP-%')
  const max = ((codes as { code: string | null }[] | null) ?? []).reduce((m, r) => Math.max(m, Number((r.code ?? '').replace(/^EMP-/, '')) || 0), 0)
  const code = 'EMP-' + String(max + 1).padStart(4, '0')
  const data = {
    id, code, name: f.name.trim(), designation: f.role.trim(), department: /driver/i.test(f.role) ? 'Transport' : '',
    email: f.email?.trim() ?? '', phone: f.phone.trim(), dateOfJoining: f.joined || null, licenceExpiry: f.licence || null,
    platformRole: f.login ? 'staff' : 'none', status: 'Active', createdAt: new Date().toISOString(), createdBy: f.login ? 'HR > Employee record' : 'People > Add person',
  }
  const { error } = await supabase.from('employees').insert({ id, tenant_id: tenantId, code, name: data.name, email: f.email?.trim() || null, status: 'Active', data })
  return { id, error: error?.message ?? null }
}

/* ── Add person ─────────────────────────────────────── */
export function AddPersonButton({ onAdded }: { onAdded: (id: string) => void }) {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ name: '', role: '', phone: '', joined: '', licence: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const close = useCallback(() => { setOpen(false); setErr(''); setF({ name: '', role: '', phone: '', joined: '', licence: '' }) }, [])
  const save = async () => {
    if (!f.name.trim()) { setErr('Enter the name.'); return }
    if (!f.role.trim()) { setErr('Enter the role, for example Driver.'); return }
    if (!tenantId) return
    setBusy(true); setErr('')
    const { id, error } = await addEmployee(f)
    setBusy(false)
    if (error) { setErr(error); return }
    close(); onAdded(id)
  }
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} data-testid="add-person"><Plus size={14} /> Add person</Button>
      <Modal open={open} onClose={close} title="Add person" subtitle="For anyone who works for the company, with or without an ERP login. KYC files and salary go on their page after this."
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={close}>Cancel</Button><Button onClick={() => void save()} disabled={busy}>Add person</Button></div>}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-body sm:col-span-2">Name<input className={`${inputCls} mt-1`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="block text-xs font-medium text-body">Role
            <input className={`${inputCls} mt-1`} list="people-role-hints" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} placeholder="Driver" />
            <datalist id="people-role-hints">{ROLE_HINTS.map((r) => <option key={r} value={r} />)}</datalist>
          </label>
          <label className="block text-xs font-medium text-body">Phone<input className={`${inputCls} mt-1`} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" /></label>
          <label className="block text-xs font-medium text-body">Joining date<input type="date" className={`${inputCls} mt-1`} value={f.joined} onChange={(e) => setF({ ...f, joined: e.target.value })} /></label>
          {/driver/i.test(f.role) && <label className="block text-xs font-medium text-body">Driving licence valid till<input type="date" className={`${inputCls} mt-1`} value={f.licence} onChange={(e) => setF({ ...f, licence: e.target.value })} /></label>}
        </div>
        {err && <p className="mt-3 text-sm text-accent-coral">{err}</p>}
      </Modal>
    </>
  )
}

/* ── A person without an ERP login ───────────────────── */
export function NoLoginPersonPage({ emp, onBack, reload, extra }: { emp: EmpRow; onBack: () => void; reload: () => Promise<void>; extra?: ReactNode }) {
  const [f, setF] = useState({ name: emp.name ?? '', role: designationOf(emp), phone: str(emp.data?.phone), joined: str(emp.data?.dateOfJoining), licence: str(emp.data?.licenceExpiry) })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const active = (emp.status ?? 'Active') === 'Active'
  const save = async () => {
    if (!f.name.trim()) { setMsg({ ok: false, text: 'The name cannot be empty.' }); return }
    const data = { ...emp.data, name: f.name.trim(), designation: f.role.trim(), phone: f.phone.trim(), dateOfJoining: f.joined || null, licenceExpiry: f.licence || null }
    const { error } = await supabase.from('employees').update({ name: f.name.trim(), data, updated_at: new Date().toISOString() }).eq('id', emp.id)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Saved.' })
    if (!error) await reload()
  }
  const setStatus = async (status: 'Active' | 'Inactive') => {
    const { error } = await supabase.from('employees').update({ status, data: { ...emp.data, status }, updated_at: new Date().toISOString() }).eq('id', emp.id)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: status === 'Active' ? `${emp.name} is active again.` : `${emp.name} is marked as left. Their record and history stay.` })
    if (!error) await reload()
  }
  return (
    <div className="space-y-4" data-testid="no-login-person">
      <button className="flex items-center gap-1 text-sm text-link hover:underline" onClick={onBack}><ArrowLeft size={14} /> All people</button>
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
      <Card className="space-y-3 p-5">
        <p className="text-sm font-semibold text-heading">Profile <span className="ml-1 text-xs font-normal text-muted">{emp.code ?? ''} · no ERP login</span><LicenceBadge e={emp} /></p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-body">Name<input className={`${inputCls} mt-1`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="block text-xs font-medium text-body">Role
            <input className={`${inputCls} mt-1`} list="people-role-hints-2" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} />
            <datalist id="people-role-hints-2">{ROLE_HINTS.map((r) => <option key={r} value={r} />)}</datalist>
          </label>
          <label className="block text-xs font-medium text-body">Phone<input className={`${inputCls} mt-1`} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
          <label className="block text-xs font-medium text-body">Joining date<input type="date" className={`${inputCls} mt-1`} value={f.joined} onChange={(e) => setF({ ...f, joined: e.target.value })} /></label>
          <label className="block text-xs font-medium text-body">Driving licence valid till<input type="date" className={`${inputCls} mt-1`} value={f.licence} onChange={(e) => setF({ ...f, licence: e.target.value })} /></label>
        </div>
        <Button size="sm" onClick={() => void save()}>Save profile</Button>
      </Card>
      <PeopleDocsCard employeeId={emp.id} />
      <SalaryCard employeeId={emp.id} />
      {extra}
      <Card className="space-y-2 p-5">
        <p className="text-sm font-semibold text-heading">Status <span className="ml-1 text-xs font-normal text-muted">{emp.status ?? 'Active'}</span></p>
        <p className="text-xs text-muted">People are never deleted. Marking someone as left keeps their record, salary runs and payslips.</p>
        {active
          ? <Button size="sm" variant="secondary" className="text-accent-coral" onClick={() => { if (window.confirm(`Mark ${emp.name} as left? They drop out of new salary runs.`)) void setStatus('Inactive') }}>Mark as left</Button>
          : <Button size="sm" onClick={() => void setStatus('Active')}>Bring back</Button>}
      </Card>
    </div>
  )
}

/* ── KYC files for a person without a login ──────────── */
function PeopleDocsCard({ employeeId }: { employeeId: string }) {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [docs, setDocs] = useState<{ id: string; kind: string; file_name: string; storage_path: string; uploaded_at: string }[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('rks_people_docs').select('id, kind, file_name, storage_path, uploaded_at').eq('employee_id', employeeId).order('uploaded_at', { ascending: false })
    if (error) { setMissing(missingTable(error.message)); setDocs([]); return }
    setDocs((data as typeof docs) ?? [])
  }, [employeeId])
  useEffect(() => { void load() }, [load])
  const upload = async (kind: string, file: File | undefined) => {
    if (!file || !tenantId) return
    if (file.size > 10 * 1024 * 1024) { setMsg('That file is over 10 MB.'); return }
    if (!/^(application\/pdf|image\/(png|jpeg))$/.test(file.type)) { setMsg('Please upload a PDF, PNG or JPG.'); return }
    const ext = file.name.split('.').pop()?.toLowerCase() || 'pdf'
    const path = `${tenantId}/${employeeId}/${kind}-${Date.now()}.${ext}`
    const up = await supabase.storage.from('people-files').upload(path, file, { contentType: file.type })
    if (up.error) { setMsg(up.error.message); return }
    const { error } = await supabase.from('rks_people_docs').insert({ tenant_id: tenantId, employee_id: employeeId, kind, file_name: file.name, storage_path: path })
    setMsg(error ? error.message : 'Uploaded.')
    await load()
  }
  const view = async (path: string) => { const { data } = await supabase.storage.from('people-files').createSignedUrl(path, 120); if (data) window.open(data.signedUrl, '_blank', 'noopener') }
  if (missing) return <Card className="p-5 text-sm text-muted">KYC uploads for people without a login open once the database update for People and salary (SQL 1103) is applied.</Card>
  return (
    <Card className="space-y-3 p-5" data-testid="people-docs">
      <p className="text-sm font-semibold text-heading">KYC documents</p>
      {docs === null ? <p className="text-sm text-muted">Loading…</p> : (
        <div className="space-y-2">
          {DOC_KINDS.map(([k, label]) => {
            const latest = docs.find((d) => d.kind === k)
            return (
              <div key={k} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-56 text-body">{label}</span>
                {latest ? <button className="text-xs text-link hover:underline" onClick={() => void view(latest.storage_path)}>{latest.file_name}</button> : <span className="text-xs text-muted">Not uploaded</span>}
                {latest && <span className="text-[11px] text-muted">{fmtDateTime(latest.uploaded_at)}</span>}
                <label className="cursor-pointer rounded-btn border border-line px-2 py-0.5 text-xs hover:bg-surface-2">
                  {latest ? 'Upload newer' : 'Upload'}
                  <input type="file" accept="application/pdf,image/png,image/jpeg" className="hidden" onChange={(e) => { void upload(k, e.target.files?.[0]); e.target.value = '' }} />
                </label>
              </div>
            )
          })}
        </div>
      )}
      {msg && <p className="text-xs text-muted">{msg}</p>}
      <p className="text-[11px] text-muted">Files are private to the company's Admins and HR. An older file stays when a newer one is uploaded.</p>
    </Card>
  )
}

/* ── Salary on a person ─────────────────────────────── */
interface Pay { monthly_inr: number; pay_day: number; bank_name: string | null; account_holder: string | null; account_no: string | null; ifsc: string | null }
interface Advance { id: string; amount_inr: number; given_on: string; note: string | null; recovered_month: string | null }
export function SalaryCard({ employeeId }: { employeeId: string }) {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [pay, setPay] = useState<Pay>({ monthly_inr: 0, pay_day: 1, bank_name: '', account_holder: '', account_no: '', ifsc: '' })
  const [adv, setAdv] = useState<Advance[]>([])
  const [missing, setMissing] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [na, setNa] = useState({ amount: '', date: todayIso(), note: '' })
  const load = useCallback(async () => {
    const [p, a] = await Promise.all([
      supabase.from('rks_people_pay').select('monthly_inr, pay_day, bank_name, account_holder, account_no, ifsc').eq('employee_id', employeeId).maybeSingle(),
      supabase.from('rks_salary_advances').select('id, amount_inr, given_on, note, recovered_month').eq('employee_id', employeeId).order('given_on', { ascending: false }),
    ])
    if (p.error) { setMissing(missingTable(p.error.message)); return }
    if (p.data) setPay(p.data as Pay)
    setAdv((a.data as Advance[] | null) ?? [])
  }, [employeeId])
  useEffect(() => { void load() }, [load])
  const save = async () => {
    if (!tenantId) return
    const day = Math.min(31, Math.max(1, Math.round(Number(pay.pay_day) || 1)))
    const { error } = await supabase.from('rks_people_pay').upsert({ employee_id: employeeId, tenant_id: tenantId, monthly_inr: Number(pay.monthly_inr) || 0, pay_day: day,
      bank_name: pay.bank_name?.trim() || null, account_holder: pay.account_holder?.trim() || null, account_no: pay.account_no?.replace(/\s+/g, '') || null, ifsc: pay.ifsc?.trim().toUpperCase() || null, updated_at: new Date().toISOString() }, { onConflict: 'employee_id' })
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Salary saved.' })
  }
  const addAdvance = async () => {
    const amt = Number(na.amount)
    if (!tenantId || !(amt > 0)) { setMsg({ ok: false, text: 'Enter the advance amount.' }); return }
    const { error } = await supabase.from('rks_salary_advances').insert({ tenant_id: tenantId, employee_id: employeeId, amount_inr: amt, given_on: na.date || todayIso(), note: na.note.trim() || null })
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Advance recorded. It comes out of the next salary run.' })
    if (!error) { setNa({ amount: '', date: todayIso(), note: '' }); await load() }
  }
  if (missing) return <Card className="p-5 text-sm text-muted">Salary opens here once the database update for People and salary (SQL 1103) is applied.</Card>
  const open = adv.filter((a) => !a.recovered_month)
  return (
    <Card className="space-y-4 p-5" data-testid="salary-card">
      <div>
        <p className="text-sm font-semibold text-heading">Salary <span className="ml-1 text-xs font-normal text-muted">Admin and HR</span></p>
        <p className="text-xs text-muted">Recorded here only. No money moves from the ERP.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block text-xs font-medium text-body">Monthly salary (₹)<input type="number" min={0} className={`${inputCls} mt-1`} value={pay.monthly_inr || ''} onChange={(e) => setPay({ ...pay, monthly_inr: Number(e.target.value) })} /></label>
        <label className="block text-xs font-medium text-body">Pay day of the month<input type="number" min={1} max={31} className={`${inputCls} mt-1`} value={pay.pay_day} onChange={(e) => setPay({ ...pay, pay_day: Number(e.target.value) })} /></label>
        <span />
        <label className="block text-xs font-medium text-body">Bank<input className={`${inputCls} mt-1`} value={pay.bank_name ?? ''} onChange={(e) => setPay({ ...pay, bank_name: e.target.value })} /></label>
        <label className="block text-xs font-medium text-body">Account holder<input className={`${inputCls} mt-1`} value={pay.account_holder ?? ''} onChange={(e) => setPay({ ...pay, account_holder: e.target.value })} /></label>
        <label className="block text-xs font-medium text-body">Account number<input className={`${inputCls} mt-1`} value={pay.account_no ?? ''} onChange={(e) => setPay({ ...pay, account_no: e.target.value })} autoComplete="off" /></label>
        <label className="block text-xs font-medium text-body">IFSC<input className={`${inputCls} mt-1`} value={pay.ifsc ?? ''} onChange={(e) => setPay({ ...pay, ifsc: e.target.value })} /></label>
      </div>
      <Button size="sm" onClick={() => void save()}>Save salary</Button>
      <div className="border-t border-line pt-3">
        <p className="text-xs font-semibold text-heading">Advances</p>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="text-xs text-body">Amount (₹)<input type="number" min={1} className={`${inputCls} mt-1 w-32`} value={na.amount} onChange={(e) => setNa({ ...na, amount: e.target.value })} /></label>
          <label className="text-xs text-body">Given on<input type="date" className={`${inputCls} mt-1`} value={na.date} onChange={(e) => setNa({ ...na, date: e.target.value })} /></label>
          <label className="min-w-[12rem] flex-1 text-xs text-body">Note<input className={`${inputCls} mt-1`} value={na.note} onChange={(e) => setNa({ ...na, note: e.target.value })} /></label>
          <Button size="sm" variant="secondary" onClick={() => void addAdvance()}>Record advance</Button>
        </div>
        {adv.length > 0 && (
          <ul className="mt-2 space-y-1 text-xs">
            {adv.map((a) => <li key={a.id} className="text-body">{inr(Number(a.amount_inr))} on {a.given_on}{a.note ? ` · ${a.note}` : ''} · <span className={a.recovered_month ? 'text-muted' : 'font-semibold text-wa'}>{a.recovered_month ? `taken out of ${monthLabel(a.recovered_month)} salary` : 'comes out of the next salary'}</span></li>)}
          </ul>
        )}
        {open.length > 0 && <p className="mt-1 text-[11px] text-muted">Open advances: {inr(open.reduce((s, a) => s + Number(a.amount_inr), 0))}</p>}
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
    </Card>
  )
}

/* ── Salary runs ────────────────────────────────────── */
interface Line { id: string; employee_id: string; gross_inr: number; leave_days: number; leave_deduct_inr: number; advance_deduct_inr: number; net_inr: number; paid_at: string | null
  /** SQL 2050: unpaid days from the Attendance calendar, and how the line was paid (by hand, or by bank lines matched to it) */
  absent_days?: number; half_days?: number; from_attendance?: boolean; paid_via?: 'hand' | 'bank' | null }
/** A bank line (or part of one) matched to a salary line (SQL 2050). The bank's payee and reference come only to people who see bank lines. */
interface SalaryLink { id: string; line_id: string; amount: number; date: string | null; txn_id: string | null; payee: string | null; reference: string | null; by: string | null; at: string }
export function SalaryRunsTab() {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? 'RKS Global Logistics')
  const kind = useCompanyKind()
  const me = useAuthStore((s) => s.session?.user.id ?? null)
  const [month, setMonth] = useBackState('rks-people-salary.month', thisMonth())
  const [run, setRun] = useState<{ id: string } | null | undefined>(undefined)
  const [lines, setLines] = useState<Line[]>([])
  const [emps, setEmps] = useState<EmpRow[]>([])
  const [banks, setBanks] = useState<Record<string, string>>({})
  const [missing, setMissing] = useState(false)
  const [msg, setMsg] = useState('')
  const [links, setLinks] = useState<SalaryLink[]>([])
  const [matching, setMatching] = useState<Line | null>(null)
  // matching needs the bank lines too (an Admin, or the staff bank box); HR alone sees that a line was paid via bank, not the bank line
  const user = useCurrentUser()
  const previewAs = useAuthStore((s) => s.previewAs)
  const access = useAccess()
  // A company without a bank feed (Kinetic today) has nothing to match, so the button waits for its first bank line
  const [feed, setFeed] = useState(kind === 'rks')
  useEffect(() => { if (kind !== 'rks' && tenantId) void supabase.from('zoho_bank_txns').select('txn_id').eq('tenant_id', tenantId).limit(1).then(({ data }) => setFeed(!!data?.length)) }, [kind, tenantId])
  const canBank = feed && ((user?.role === 'admin' && !previewAs) || access.can('fin.bank.view'))

  // only the newest read is shown: without this, changing month quickly could leave the old month's lines under the new month
  const seq = useRef(0), shownMonth = useRef(month)
  const load = useCallback(async () => {
    if (month !== shownMonth.current) return // an action started in the month before reloads that month: another one is open now
    const n = ++seq.current
    if (!tenantId) return
    const r = await supabase.from('rks_salary_runs').select('id').eq('tenant_id', tenantId).eq('month', month).maybeSingle()
    if (n !== seq.current) return
    if (r.error) { setMissing(missingTable(r.error.message)); setRun(null); return }
    setRun((r.data as { id: string } | null) ?? null)
    const [e, p] = await Promise.all([loadEmployees(), supabase.from('rks_people_pay').select('employee_id, bank_name, account_no').eq('tenant_id', tenantId)])
    if (n !== seq.current) return
    setEmps(e ?? [])
    setBanks(Object.fromEntries(((p.data as { employee_id: string; bank_name: string | null; account_no: string | null }[] | null) ?? []).filter((x) => x.bank_name || x.account_no).map((x) => [x.employee_id, `${x.bank_name ?? 'Bank'}${x.account_no ? ' account ending ' + x.account_no.slice(-4) : ''}`])))
    if (r.data) {
      const runId = (r.data as { id: string }).id
      const [{ data }, lk] = await Promise.all([
        supabase.from('rks_salary_lines').select('*').eq('run_id', runId),
        supabase.rpc('rks_salary_bank_links', { p_run: runId }),
      ])
      if (n !== seq.current) return
      setLines((data as Line[] | null) ?? [])
      setLinks(lk.error ? [] : ((lk.data as SalaryLink[] | null) ?? []))
    } else { setLines([]); setLinks([]) }
  }, [month, tenantId])
  // the message is cleared here and not in load(): every action reloads, which wiped its own error before anyone could read it
  // and the month before leaves the table at once: a payslip made while the new one was read had the old month's figures
  useEffect(() => { shownMonth.current = month; setMsg(''); setRun(undefined); setLines([]); setLinks([]); setMatching(null); void load() }, [load, month])

  const refresh = async (runId: string) => {
    setMsg('')
    const { error } = await supabase.rpc('rks_salary_refresh', { p_run: runId })
    if (error) setMsg(error.message)
    await load()
  }
  const start = async () => {
    if (!tenantId) return
    const { data, error } = await supabase.from('rks_salary_runs').insert({ tenant_id: tenantId, month }).select('id').single()
    if (error) { setMsg(error.message); return }
    await refresh((data as { id: string }).id)
  }
  const setLeave = async (l: Line, days: number) => {
    if (!run) return
    setMsg('')
    const { error } = await supabase.from('rks_salary_lines').update({ leave_days: Math.max(0, days) }).eq('id', l.id)
    if (error) { setMsg(error.message); await load(); return }
    await refresh(run.id)
  }
  const markPaid = async (l: Line, paid: boolean) => {
    if (!paid && l.paid_via === 'bank') { setMsg('This salary is paid through a bank match. Remove the bank match to take "paid" off.'); return }
    if (paid && links.some((k) => k.line_id === l.id)) { setMsg('Part of this salary is matched to the bank. Match the rest, or remove the match, instead of marking it paid by hand.'); return }
    setMsg('')
    const patch: Record<string, unknown> = { paid_at: paid ? new Date().toISOString() : null, paid_by: paid ? me : null, updated_at: new Date().toISOString() }
    if ('paid_via' in l) patch.paid_via = paid ? 'hand' : null
    const { error } = await supabase.from('rks_salary_lines').update(patch).eq('id', l.id)
    if (error) setMsg(error.message)
    await load()
  }
  const unmatch = async (k: SalaryLink) => {
    const why = await askText('Reason for removing the bank match', { label: 'The bank line is free again and the salary is no longer paid via bank.' })
    if (!why) return
    setMsg('')
    const { error } = await supabase.rpc('bank_unlink', { p_link: k.id, p_reason: why })
    if (error) setMsg(error.message)
    await load()
  }
  const byId = useMemo(() => new Map(emps.map((e) => [e.id, e])), [emps])
  const shown = [...lines].sort((a, b) => (byId.get(a.employee_id)?.name ?? '').localeCompare(byId.get(b.employee_id)?.name ?? ''))
  const total = (k: keyof Line) => shown.reduce((s, l) => s + Number(l[k] ?? 0), 0)

  if (missing) return <Card className="p-6 text-center text-sm text-muted">Salary runs open once the database update for People and salary (SQL 1103) is applied.</Card>
  return (
    <Card className="overflow-x-auto" data-testid="salary-runs">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div className={`min-w-0 flex-1 ${kind === 'kinetic' ? 'max-sm:basis-full' : ''}`}><p className="text-sm font-semibold text-heading">Salary run</p><p className="text-xs text-muted">Everyone with a monthly salary on record. Unpaid days come from the Attendance calendar (absent = a day's pay, half day = half); someone with no marks this month keeps the days typed here. Open advances come out. {feed ? 'A salary is paid once a money-out bank line is matched to it, or by hand with "Mark paid"; no money moves from the ERP.' : 'A salary is marked paid by hand with "Mark paid"; no money moves from the ERP.'}{kind === 'kinetic' && ' Salaries are typed here only: do not type them as an Office expense too, or the month counts them twice.'}</p></div>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} className="rounded-input border border-line bg-surface px-2 py-1 text-sm" />
        {run && <Button size="sm" variant="secondary" onClick={() => void refresh(run.id)}>Recalculate</Button>}
      </div>
      {msg && <p className="px-5 pt-3 text-sm text-accent-coral">{msg}</p>}
      {run === undefined ? <p className="p-5 text-sm text-muted">Loading…</p> : !run ? (
        <div className="p-6 text-center">
          <p className="mb-3 text-sm text-muted">No salary run for {monthLabel(month)} yet.</p>
          <Button size="sm" onClick={() => void start()} data-testid="start-run">Start {monthLabel(month)} salary run</Button>
        </div>
      ) : (
        <table className="w-full min-w-[52rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            <th className="px-5 py-3 font-medium">Person</th><th className="px-3 py-3 text-right font-medium">Salary</th><th className="px-3 py-3 font-medium">Unpaid days</th>
            <th className="px-3 py-3 text-right font-medium">Cut</th><th className="px-3 py-3 text-right font-medium">Advance</th><th className="px-3 py-3 text-right font-medium">Net pay</th>
            <th className="px-3 py-3 font-medium">Paid</th><th className="px-3 py-3 font-medium">Payslip</th>
          </tr></thead>
          <tbody>
            {shown.map((l) => {
              const e = byId.get(l.employee_id)
              return (
                <tr key={l.id} className="border-b border-line last:border-0">
                  <td className="px-5 py-2.5"><p className="text-[13px] font-medium text-heading">{e?.name ?? 'Unknown'}</p><p className="text-[11px] text-muted">{e ? designationOf(e) || (e.code ?? '') : ''}</p></td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inr(Number(l.gross_inr))}</td>
                  <td className="px-3 py-2.5">{l.from_attendance
                    ? <div data-testid="from-attendance"><p className="tabular-nums">{Number(l.leave_days)}</p><p className="text-[11px] text-muted">Attendance: {Number(l.absent_days ?? 0)} absent, {Number(l.half_days ?? 0)} half</p></div>
                    : <input type="number" min={0} step={0.5} disabled={!!l.paid_at} defaultValue={Number(l.leave_days)} key={`${l.id}-${l.leave_days}`} className="w-20 rounded-input border border-line bg-surface px-2 py-1 text-sm" onBlur={(ev) => { const v = Number(ev.target.value); if (v !== Number(l.leave_days)) void setLeave(l, v) }} />}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{Number(l.leave_deduct_inr) ? `- ${inr(Number(l.leave_deduct_inr))}` : '-'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{Number(l.advance_deduct_inr) ? `- ${inr(Number(l.advance_deduct_inr))}` : '-'}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{inr(Number(l.net_inr))}</td>
                  <td className="px-3 py-2.5 text-xs">
                    {l.paid_via === 'bank'
                      ? <p className="font-semibold text-primary" data-testid="paid-via-bank">Paid via bank<span className="block text-[11px] font-normal text-muted">{l.paid_at ? fmtDateTime(l.paid_at) : ''}</span></p>
                      : <label className="flex items-center gap-1.5"><input type="checkbox" checked={!!l.paid_at} onChange={(ev) => void markPaid(l, ev.target.checked)} />{l.paid_at ? fmtDateTime(l.paid_at) : 'Mark paid'}</label>}
                    {links.filter((k) => k.line_id === l.id).map((k) => (
                      <p key={k.id} className="mt-1 text-[11px] text-muted">{inr(Number(k.amount))} on {k.date ?? '-'}{k.payee ? ` to ${k.payee}` : ''}{canBank && <button type="button" className="ml-1 text-accent-coral hover:underline" onClick={() => void unmatch(k)}>Remove</button>}</p>
                    ))}
                    {!l.paid_at && canBank && Number(l.net_inr) > 0 && <button type="button" className="mt-1 flex items-center gap-1 text-link hover:underline" onClick={() => setMatching(l)} data-testid="match-bank"><Landmark size={12} /> Match bank line</button>}
                  </td>
                  <td className="px-3 py-2.5"><button type="button" className="flex items-center gap-1 text-xs text-link hover:underline" onClick={() => void downloadPayslip({ company, accent: kind === 'kinetic' ? '#0f766e' : undefined, month, name: e?.name ?? 'Unknown', code: e?.code ?? null, role: e ? designationOf(e) : '', gross: Number(l.gross_inr), leaveDays: Number(l.leave_days), leaveDeduct: Number(l.leave_deduct_inr), advanceDeduct: Number(l.advance_deduct_inr), net: Number(l.net_inr), paidAt: l.paid_at, bank: banks[l.employee_id] ?? null })}><Download size={12} /> PDF</button></td>
                </tr>
              )
            })}
            {shown.length === 0 && <tr><td colSpan={8} className="px-5 py-8 text-center text-sm text-muted">Nobody in this run. Set a monthly salary on a person's page, then press Recalculate.</td></tr>}
            {shown.length > 0 && (
              <tr className="border-t border-line bg-surface-2 font-semibold">
                <td className="px-5 py-2.5">Total ({shown.length}) · {shown.filter((l) => l.paid_at).length} paid</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{inr(total('gross_inr'))}</td><td />
                <td className="px-3 py-2.5 text-right tabular-nums">{inr(total('leave_deduct_inr'))}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{inr(total('advance_deduct_inr'))}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{inr(total('net_inr'))}</td><td /><td />
              </tr>
            )}
          </tbody>
        </table>
      )}
      {matching && <MatchSalaryBank line={matching} name={byId.get(matching.employee_id)?.name ?? 'this person'} month={month} onClose={() => setMatching(null)} onDone={() => { setMatching(null); void load() }} />}
    </Card>
  )
}

/* ── Match a money-out bank line to a salary (SQL 2050) ─── */
interface BankOut { txn_id: string; date: string; amount: number; left: number; payee: string; description: string; reference: string; score: number; reasons: string }
function MatchSalaryBank({ line, name, month, onClose, onDone }: { line: Line; name: string; month: string; onClose: () => void; onDone: () => void }) {
  const [data, setData] = useState<{ left: number; lines: BankOut[] } | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void supabase.rpc('rks_salary_bank_lines', { p_line: line.id }).then(({ data: d, error }) => {
      if (error) { setErr(missingTable(error.message) ? 'Bank matching for salary opens once the database update for the HR tab (SQL 2050) is applied.' : error.message); setData({ left: 0, lines: [] }); return }
      setData(d as { left: number; lines: BankOut[] })
    })
  }, [line.id])
  const choose = (b: BankOut) => { setPick(b.txn_id); setAmount(String(Math.min(Number(b.left), Number(data?.left ?? 0)))) }
  const match = async () => {
    const amt = Number(amount)
    if (!pick || !(amt > 0)) { setErr('Pick a bank line and enter the amount.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('rks_salary_match_bank', { p_line: line.id, p_txn: pick, p_amount: amt })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onDone()
  }
  const shown = (data?.lines ?? []).filter((b) => !q.trim() || `${b.payee} ${b.description} ${b.reference} ${b.amount}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <Modal open onClose={onClose} wide title={`Match ${name}'s ${monthLabel(month)} salary to the bank`} subtitle={data ? `Left to match: ${inr(Number(data.left))}. Money-out lines from the last 120 days, best first.` : undefined}
      footer={<div className="flex items-center justify-end gap-2">
        <label className="text-xs text-body">Amount (₹)<input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="ml-2 w-32 rounded-input border border-line bg-surface px-2 py-1 text-sm" /></label>
        <Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void match()} disabled={busy || !pick}>Match</Button></div>}>
      <input className="mb-3 w-full rounded-input border border-line bg-surface px-3 py-1.5 text-sm" placeholder="Search payee, text, reference or amount" value={q} onChange={(e) => setQ(e.target.value)} />
      {!data ? <p className="text-sm text-muted">Loading…</p> : (
        <div className="max-h-[50vh] space-y-1 overflow-y-auto">
          {shown.map((b) => (
            <label key={b.txn_id} className={`flex cursor-pointer items-start gap-2 rounded-btn border px-3 py-2 text-sm ${pick === b.txn_id ? 'border-accent bg-primary/5' : 'border-line'}`}>
              <input type="radio" name="salary-bank" className="mt-1" checked={pick === b.txn_id} onChange={() => choose(b)} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap justify-between gap-2"><b className="text-heading">{b.payee || b.description || 'Bank line'}</b><span className="tabular-nums">{inr(Number(b.amount))}{Number(b.left) < Number(b.amount) ? ` (${inr(Number(b.left))} free)` : ''}</span></span>
                <span className="block text-[11px] text-muted">{b.date}{b.description && b.payee ? ` · ${b.description}` : ''}{b.reference ? ` · ${b.reference}` : ''}</span>
                {b.reasons && <span className="block text-[11px] font-semibold text-primary">{b.reasons}</span>}
              </span>
            </label>
          ))}
          {shown.length === 0 && <p className="py-6 text-center text-sm text-muted">No money-out bank line with anything left to match.</p>}
        </div>
      )}
      {err && <p className="mt-3 text-sm text-accent-coral">{err}</p>}
    </Modal>
  )
}
