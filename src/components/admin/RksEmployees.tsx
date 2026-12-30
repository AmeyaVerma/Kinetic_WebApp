import { useBackState } from '../../lib/backState'
import { RowOpen } from '../ui/RowOpen'
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, KeyRound } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { askText } from '../ui/askText'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { KycContactEditor } from './KycContactEditor'
import { PersonPermissions } from './PersonPermissions'
import type { Role } from '../../lib/types'
import { useCompanyKind, useCompanyShortName, useRksLook } from '../../lib/company'
import { AddPersonButton, LicenceBadge, NoLoginPersonPage, SalaryCard, addEmployee, designationOf, isNoLogin, licenceDays, loadEmployees, type EmpRow } from './RksPeopleSalary'
import { AgreementsPanel } from './RksHr'
import { useFeature } from '../../lib/features'
import { loadHr } from '../../store/persistedSlices'

/**
 * 7 Dec (Phases 30 and 32), RKS: Users lists every employee; clicking one opens their own page with Profile, KYC, Access and Status.
 * Access is the Detailed access ticks (access_grants), set per person by an Admin (PersonPermissions below). The old View/Edit-per-module table is gone (KP7 step 5c).
 */
export const ROLE_CHOICES: [string, string][] = [['admin', 'Admin'], ['staff', 'Staff']]
const SLOT_NAME: Record<string, string> = { PAN: 'PAN card', AADHAAR: 'Aadhaar card', ID_PROOF: 'Other ID', ADDRESS: 'Address proof', PHOTO: 'Photo', OFFER_LETTER: 'Signed offer letter', CHEQUE: 'Cancelled cheque', RELIEVING: 'Relieving letter' }

interface Person { user_id: string; name: string; email: string; role: string; status: string; last_sign_in: string | null; kyc_status: string | null; username: string | null }
type Msg = { ok: boolean; text: string } | null
/** 1015 (RKS): a staff member's request to replace or remove one KYC document, waiting for an Admin. Empty before 1015 is applied. */
interface KycChange { id: string; user_id: string; slot: string; action: 'replace' | 'remove'; file_name: string | null; storage_path: string | null; reason: string; requested_at: string }
async function loadKycChanges(userId?: string): Promise<KycChange[]> {
  let q = supabase.from('employee_kyc_change_requests').select('id, user_id, slot, action, file_name, storage_path, reason, requested_at').eq('status', 'Pending').order('requested_at')
  if (userId) q = q.eq('user_id', userId)
  const { data, error } = await q
  return error ? [] : ((data as KycChange[] | null) ?? [])
}
const roleName = (r: string) => (r === 'admin' ? 'Admin' : r === 'management' ? 'Admin (read-only)' : r === 'customer' ? 'Customer' : r === 'agent' ? 'Agent' : 'Staff')

/** hr: shown on the RKS HR page (SQL 2050), where Admins and HR (Chitra) open it. The list then comes from rks_hr_people, ticks are left
 *  to Permissions, and the sign-in controls (role, preview, password reset, unlock, deactivate) and KYC decisions show to Admins only. */
export function RksEmployees({ hr = false }: { hr?: boolean } = {}) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const [q, setQ] = useBackState('rks-employees.q', '')
  // Siddharth 34: People lists every RKS user and says whether they have an employee row (SQL 0911 fills the gaps).
  const [empEmails, setEmpEmails] = useState<Set<string> | null>(null)
  const [changes, setChanges] = useState<KycChange[]>([])
  // RKS final (People and salary): People also lists employees without an ERP login, shows two-factor, and opens salary.
  // KR1 (16 Dec): Kinetic gets the same People list (no-login people, two-factor, licence). A4 (26 Dec): salary too, on its HR tab (switch salary).
  const salary = useSalaryHere(hr)
  const rks = useCompanyKind() === 'rks'
  const rksLook = useRksLook()
  const short = useCompanyShortName()
  const [emps, setEmps] = useState<EmpRow[]>([])
  const [mfa, setMfa] = useState<Map<string, boolean> | null>(null)
  const [openEmp, setOpenEmp] = useState<string | null>(null)
  const load = useCallback(async () => {
    const [{ data, error }, empRows, ch] = await Promise.all([supabase.rpc(hr ? 'rks_hr_people' : 'access_people'), loadEmployees(), loadKycChanges()])
    setChanges(ch)
    setEmps(empRows ?? [])
    setEmpEmails(empRows === null ? null : new Set(empRows.map((e) => (e.email ?? '').trim().toLowerCase()).filter(Boolean)))
    void supabase.rpc('mfa_overview').then(({ data: m, error: me }) => setMfa(me ? null : new Map(((m as { user_id: string; has_2fa: boolean }[] | null) ?? []).map((r) => [r.user_id, r.has_2fa]))))
    if (error) { setMsg({ ok: false, text: error.message }); setPeople([]); return }
    setPeople((data as Person[]) ?? [])
  }, [hr])
  useEffect(() => { void load() }, [load])
  // the Leave tab beside this list keeps its own copy of the same records (Kinetic): read again after a change, so it neither misses a person nor writes an old copy back
  const changed = async () => { await load(); if (salary && !rks) void loadHr() }

  if (!people) return <Loading />
  const hasEmp = (p: Person) => !empEmails || empEmails.has((p.email ?? '').trim().toLowerCase())
  const missing = people.filter((p) => !hasEmp(p)).length
  const person = people.find((p) => p.user_id === open)
  const empOf = (p: Person) => emps.find((e) => (e.email ?? '').trim().toLowerCase() === (p.email ?? '').trim().toLowerCase() && !!p.email) ?? null
  if (person) return <EmployeePage person={person} colleagues={people} onBack={() => setOpen(null)} reload={changed} emp={salary ? empOf(person) : null} hr={hr} />
  const loginEmails = new Set(people.map((p) => (p.email ?? '').trim().toLowerCase()).filter(Boolean))
  // people without a login: rows marked so, or rows whose email belongs to no ERP login
  const noLogin = rksLook ? emps.filter((e) => isNoLogin(e) || !e.email || !loginEmails.has(e.email.trim().toLowerCase())) : []
  const emp = noLogin.find((e) => e.id === openEmp)
  if (emp) return <NoLoginPersonPage emp={emp} onBack={() => setOpenEmp(null)} reload={changed} extra={hr && salary ? <AgreementsPanel employeeId={emp.id} /> : undefined} />
  const match = (t: string) => !q.trim() || t.toLowerCase().includes(q.trim().toLowerCase())
  const shown = people.filter((p) => match(`${p.name} ${p.email} ${p.username ?? ''}`))
  const shownEmp = noLogin.filter((e) => match(`${e.name ?? ''} ${designationOf(e)} ${e.code ?? ''}`))
  const licenceSoon = rksLook ? emps.filter((e) => licenceDays(e) != null && (e.status ?? 'Active') === 'Active') : []
  return (
    <Card className="overflow-x-auto" data-testid="rks-employees">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div><p className="text-sm font-semibold text-heading">People ({people.length + noLogin.length})</p><p className="text-xs text-muted">{rksLook ? `Everyone who works for ${short}, with or without an ERP login. Open a person for their profile, KYC, access${salary ? ', salary' : ''} and status.` : 'Every RKS user. Open a person to change their profile, KYC, access and status.'}{empEmails && missing > 0 ? ` ${missing} ${missing === 1 ? 'has' : 'have'} no employee record yet${rks ? ': ask Siddharth or Ameya to have them created' : ''}.` : ''}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="rounded-input border border-line bg-surface px-3 py-1.5 text-sm" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
          {rksLook && <AddPersonButton onAdded={(id) => { void changed().then(() => setOpenEmp(id)) }} />}
        </div>
      </div>
      {licenceSoon.length > 0 && <p className="mx-5 mt-3 rounded-btn bg-ers px-3 py-2 text-[13px] text-er" data-testid="licence-banner">Driving licence running out within 30 days: {licenceSoon.map((e) => e.name).join(', ')}.</p>}
      {msg && <p className={`px-5 pt-3 text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-3 font-medium">Name</th><th className="px-3 py-3 font-medium">Role</th><th className="px-3 py-3 font-medium">Status</th><th className="px-3 py-3 font-medium">Last sign-in</th>{rksLook && <th className="px-3 py-3 font-medium">Two-factor</th>}</tr></thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.user_id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2" onClick={() => setOpen(p.user_id)}>
              <td className="px-5 py-3"><p className="text-[13px] font-medium text-link"><RowOpen onOpen={() => setOpen(p.user_id)}>{p.name}</RowOpen></p><p className="text-[11px] text-muted">{p.email}</p></td>
              <td className="px-3 py-3 text-xs">{roleName(p.role)}{!hasEmp(p) && <span className="ml-1.5 rounded-full bg-was px-2 py-[2px] text-[11px] font-semibold text-wa">No employee record</span>}</td>
              <td className="px-3 py-3 text-xs font-semibold">{p.status}{p.kyc_status === 'Rejected' ? ' · KYC rejected' : p.kyc_status === 'Submitted' ? ' · KYC waiting' : ''}{changes.some((c) => c.user_id === p.user_id) ? ' · KYC change waiting' : ''}</td>
              <td className="px-3 py-3 text-xs text-muted">{p.last_sign_in ? fmtDateTime(p.last_sign_in) : <span className="rounded-full bg-was px-2 py-[2px] text-[11px] font-semibold text-wa">Never signed in</span>}</td>
              {rksLook && <td className="px-3 py-3 text-xs" data-testid="mfa-status">{mfa ? (mfa.get(p.user_id) ? <span className="font-semibold text-primary">On</span> : <span className="text-muted">Off</span>) : '-'}</td>}
            </tr>
          ))}
          {shownEmp.map((e) => (
            <tr key={e.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2" onClick={() => setOpenEmp(e.id)} data-testid="no-login-row">
              <td className="px-5 py-3"><p className="text-[13px] font-medium text-link"><RowOpen onOpen={() => setOpenEmp(e.id)}>{e.name}</RowOpen></p><p className="text-[11px] text-muted">{e.code ?? ''}</p></td>
              <td className="px-3 py-3 text-xs">{designationOf(e) || 'Employee'}<LicenceBadge e={e} /></td>
              <td className="px-3 py-3 text-xs font-semibold">{(e.status ?? 'Active') === 'Inactive' ? 'Left' : e.status ?? 'Active'}</td>
              <td className="px-3 py-3 text-xs text-muted">No ERP login</td>
              {rksLook && <td className="px-3 py-3 text-xs text-muted">-</td>}
            </tr>
          ))}
          {shown.length + shownEmp.length === 0 && <tr><td colSpan={rksLook ? 5 : 4} className="px-5 py-8 text-center text-sm text-muted">No people to show.</td></tr>}
        </tbody>
      </table>
    </Card>
  )
}

/** Where a person's salary shows: RKS as before; another company with the switch on, on its HR tab only. */
const useSalaryHere = (hr: boolean) => { const on = useFeature('salary'), rks = useCompanyKind() === 'rks'; return on && (rks || hr) }

/** A login without an employee record gets one here, with the name and email it already has. */
function AddRecord({ person: p, onAdded }: { person: Person; onAdded: () => Promise<void> }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const add = async () => {
    setBusy(true); setErr('')
    const e = await addEmployee({ name: p.name, email: p.email, role: '', phone: '', joined: '', licence: '', login: true })
    setBusy(false)
    if (e.error) setErr(e.error); else await onAdded()
  }
  return <span className="mt-2 block"><Button size="sm" variant="secondary" disabled={busy} onClick={() => void add()}>Add the employee record</Button>{err && <span role="alert" className="ml-2 text-accent-coral">{err}</span>}</span>
}

function EmployeePage({ person: p, colleagues, onBack, reload, emp, hr = false }: { person: Person; colleagues: Person[]; onBack: () => void; reload: () => Promise<void>; emp?: EmpRow | null; hr?: boolean }) {
  const isRks = useCompanyKind() === 'rks'
  const salary = useSalaryHere(hr)
  const rksLook = useRksLook()
  const me = useCurrentUser()
  const sendPasswordReset = useAuthStore((s) => s.sendPasswordReset)
  const setPreviewAs = useAuthStore((s) => s.setPreviewAs)
  const isSelf = me?.id === p.user_id
  // HR page: someone with the HR box but not Admin (Chitra) sees the record, KYC and salary, never the sign-in controls (SQL 2050)
  const signInControls = !hr || me?.role === 'admin'
  const admin = p.role === 'admin' || p.role === 'management'
  const [msg, setMsg] = useState<Msg>(null)
  const [kyc, setKyc] = useState<{ status: string; pan: string | null; aadhaar_last4: string | null; reject_reason: string | null } | null>(null)
  const [files, setFiles] = useState<{ slot: string; file_name: string; storage_path: string; version: number }[]>([])
  const [editKyc, setEditKyc] = useState(false)
  const [changes, setChanges] = useState<KycChange[]>([])

  const loadKyc = useCallback(async () => {
    const { data } = await supabase.from('employee_kyc').select('status, pan, aadhaar_last4, reject_reason').eq('user_id', p.user_id).maybeSingle()
    setKyc(data as typeof kyc)
    setChanges(await loadKycChanges(p.user_id))
    const { data: fs } = await supabase.from('employee_kyc_files').select('slot, file_name, storage_path, version').eq('user_id', p.user_id).order('version', { ascending: false })
    setFiles(((fs as typeof files) ?? []).filter((f, i, a) => a.findIndex((x) => x.slot === f.slot) === i))
  }, [p.user_id])
  useEffect(() => { void loadKyc() }, [loadKyc])
  const [lock, setLock] = useState<{ locked: boolean; retry_after_seconds: number } | null>(null)
  useEffect(() => { void supabase.rpc('login_lock_of', { p_user: p.user_id }).then(({ data, error }) => { if (!error && data) setLock(data as { locked: boolean; retry_after_seconds: number }) }) }, [p.user_id])

  const call = async (fn: string, args: Record<string, unknown>, ok: string) => {
    const { error } = await supabase.rpc(fn, args)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: ok })
    if (!error) { await reload(); await loadKyc() }
    return !error
  }
  const resetPassword = async () => {
    if (!window.confirm(`Send a password-reset email to ${p.email}? They choose a new password from the link; nothing is typed here.`)) return
    const { error } = await sendPasswordReset(p.email)
    setMsg(error ? { ok: false, text: error } : { ok: true, text: `Reset email sent to ${p.email}.` })
  }
  const viewFile = async (path: string) => { const { data } = await supabase.storage.from('kyc-files').createSignedUrl(path, 120); if (data) window.open(data.signedUrl, '_blank') }
  const has = (slot: string) => files.some((f) => f.slot === slot)
  const kycReady = !!kyc?.pan && !!kyc?.aadhaar_last4 && has('PAN') && has('AADHAAR')

  return (
    <div className="space-y-4" data-testid="employee-page">
      <button className="flex items-center gap-1 text-sm text-link hover:underline" onClick={onBack}><ArrowLeft size={14} /> All people</button>
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}

      <Card className="space-y-3 p-5">
        <p className="text-sm font-semibold text-heading">Profile</p>
        <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div><p className="text-xs text-muted">Name</p><p className="font-medium text-heading">{p.name}</p></div>
          <div><p className="text-xs text-muted">Email</p><p className="font-mono text-xs">{p.email}</p></div>
          <div><p className="text-xs text-muted">Username</p>
            <button className="text-sm text-link hover:underline" onClick={() => { void askText(`Username for ${p.name}`, { label: 'Lower case, like firstname.lastname. Leave empty to remove it.', initial: p.username ?? '', allowEmpty: true }).then((v) => { if (v !== null) void call('set_username', { p_user: p.user_id, p_username: v }, `Username ${v.trim() ? 'set to ' + v.trim().toLowerCase() : 'removed'}.`) }) }}>{p.username ?? 'Set a username'}</button></div>
          <div><p className="text-xs text-muted">Role</p>
            {p.role === 'management' || p.role === 'customer' || p.role === 'agent' || isSelf || !signInControls ? <p>{roleName(p.role)}</p> : (
              <select className="mt-1 rounded-input border border-line bg-surface px-2 py-1 text-sm" value={p.role === 'admin' ? 'admin' : 'staff'}
                onChange={(e) => { const want = e.target.value; if ((want === 'admin') === (p.role === 'admin')) return; const next = want === 'admin' ? 'admin' : 'staff'; if (window.confirm(want === 'admin' ? `Make ${p.name} an Admin? An Admin sees and does everything.` : `Make ${p.name} Staff? Staff start with no access: you tick what each page and function they may see and use.`)) void call('set_member_role', { p_user: p.user_id, p_role: next }, `${p.name} is now ${roleName(next)}.`) }}>
                <option value="admin">Admin</option><option value="staff">Staff</option>
              </select>)}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {signInControls && <Button size="sm" variant="secondary" onClick={() => setEditKyc((v) => !v)}>{editKyc ? 'Close' : 'Edit name, email, phone'}</Button>}
          {!isSelf && signInControls && <Button size="sm" variant="secondary" data-testid="preview-as" onClick={() => setPreviewAs({ userId: p.user_id, name: p.name, role: p.role as Role })}>Preview as {p.name}</Button>}
        </div>
        {editKyc && <KycContactEditor userId={p.user_id} name={p.name} email={p.email} onDone={(m) => { setMsg(m); if (m.ok) { setEditKyc(false); void reload() } }} />}
      </Card>

      {!admin && (
        <Card className="space-y-3 p-5" data-testid="employee-kyc">
          <p className="text-sm font-semibold text-heading">KYC <span className="ml-1 text-xs font-normal text-muted">{kyc?.status ?? 'Not started'}</span></p>
          <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <p>PAN number: <b>{kyc?.pan ?? <span className="text-accent-coral">missing</span>}</b></p>
            <p>Aadhaar: <b>{kyc?.aadhaar_last4 ? `ending ${kyc.aadhaar_last4}` : <span className="text-accent-coral">missing</span>}</b></p>
          </div>
          <div className="flex flex-wrap gap-2">
            {['PAN', 'AADHAAR', 'ADDRESS', 'PHOTO', 'OFFER_LETTER', 'ID_PROOF'].map((s) => {
              const f = files.find((x) => x.slot === s)
              return f
                ? <button key={s} className="rounded-btn border border-line px-2.5 py-1 text-xs font-medium text-link hover:bg-surface-2" onClick={() => void viewFile(f.storage_path)}>{SLOT_NAME[s]}</button>
                : <span key={s} className={`rounded-btn border border-dashed border-line px-2.5 py-1 text-xs ${s === 'PAN' || s === 'AADHAAR' ? 'text-accent-coral' : 'text-muted'}`}>{SLOT_NAME[s]}: not uploaded</span>
            })}
          </div>
          <p className="text-[11px] text-muted">The employee uploads these from their own KYC screen. PAN (number and card) and Aadhaar (number and card) are both required: KYC cannot be approved without them.</p>
          {changes.length > 0 && !signInControls && <p className="text-xs text-wa">{changes.length === 1 ? 'A KYC change is' : `${changes.length} KYC changes are`} waiting for an Admin.</p>}
          {changes.length > 0 && signInControls && (
            <div className="space-y-2 rounded-btn border border-line p-3" data-testid="kyc-changes">
              <p className="text-xs font-semibold text-heading">Waiting for your approval</p>
              {changes.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <p className="min-w-[14rem] flex-1">{c.action === 'replace' ? 'Replace' : 'Remove'} the {SLOT_NAME[c.slot] ?? c.slot}: <span className="text-muted">{c.reason}</span> <span className="text-[11px] text-muted">({fmtDateTime(c.requested_at)})</span></p>
                  {c.action === 'replace' && c.storage_path && <button className="text-xs text-link hover:underline" onClick={() => void viewFile(c.storage_path!)}>See new file</button>}
                  {files.find((f) => f.slot === c.slot) && <button className="text-xs text-link hover:underline" onClick={() => void viewFile(files.find((f) => f.slot === c.slot)!.storage_path)}>See current file</button>}
                  <Button size="sm" onClick={() => { if (window.confirm(c.action === 'replace' ? `Replace ${p.name}'s ${SLOT_NAME[c.slot] ?? c.slot} with the new file? The old file stays in the history.` : `Remove ${p.name}'s ${SLOT_NAME[c.slot] ?? c.slot} from their KYC?`)) void call('kyc_decide_change', { p_id: c.id, p_approve: true, p_reason: null }, c.action === 'replace' ? 'Approved. The new file is on the KYC.' : 'Approved. The document is removed from the KYC.') }}>Approve</Button>
                  <Button size="sm" variant="secondary" onClick={() => { void askText('Reason for rejecting', { label: 'The employee sees this reason.' }).then((r) => { if (r) void call('kyc_decide_change', { p_id: c.id, p_approve: false, p_reason: r }, 'Rejected. The KYC stays as it was.') }) }}>Reject…</Button>
                </div>
              ))}
            </div>
          )}
          {kyc?.status === 'Submitted' && !signInControls && <p className="text-xs text-wa">Waiting for an Admin to approve.</p>}
          {kyc?.status === 'Submitted' && signInControls && (
            <div className="flex gap-2">
              <Button size="sm" disabled={!kycReady} title={kycReady ? undefined : 'PAN and Aadhaar are both needed'} onClick={() => void call('kyc_decide', { p_user: p.user_id, p_approve: true, p_reason: null }, 'Approved. The person is Active.')}>Approve KYC</Button>
              <Button size="sm" variant="secondary" onClick={() => { void askText('Reason for returning the KYC', { label: 'The employee sees this reason.' }).then((r) => { if (r) void call('kyc_decide', { p_user: p.user_id, p_approve: false, p_reason: r }, 'Returned. The person sees the reason and can upload again.') }) }}>Return…</Button>
            </div>
          )}
        </Card>
      )}

      {admin && (
        <Card className="p-5" data-testid="employee-access">
          <p className="text-sm font-semibold text-heading">Access</p>
          <p className="mt-1 text-sm text-muted">{p.role === 'admin' ? 'An Admin sees and edits everything.' : 'Admin (read-only) sees everything and edits nothing.'}</p>
        </Card>
      )}

      {/* HR page: ticks are on Permissions (19 Dec, "change people and permissions to permissions only") */}
      {!hr && !admin && p.role !== 'customer' && p.role !== 'agent' && <PersonPermissions person={{ userId: p.user_id, name: p.name }} colleagues={colleagues} />}

      {/* RKS final (People and salary): salary on the person's page, Admin only; needs their employee record (SQL 0911 makes it) */}
      {salary && p.role !== 'customer' && p.role !== 'agent' && (emp
        ? <>{licenceDays(emp) != null && <p className="text-sm"><LicenceBadge e={emp} /></p>}<SalaryCard employeeId={emp.id} /></>
        : <Card className="p-5 text-sm text-muted">Salary needs an employee record for {p.name}.{isRks ? ' Ask Siddharth or Ameya to have it created.' : <AddRecord person={p} onAdded={reload} />}</Card>)}
      {hr && salary && emp && <AgreementsPanel employeeId={emp.id} />}

      {signInControls && <Card className="space-y-3 p-5">
        <p className="text-sm font-semibold text-heading">Status <span className="ml-1 text-xs font-normal text-muted">{p.status} · last sign-in {p.last_sign_in ? fmtDateTime(p.last_sign_in) : 'never'}</span></p>
        <div className="flex flex-wrap gap-2">
          {!admin && !isSelf && p.status === 'Active' && <Button size="sm" variant="secondary" className="text-accent-coral" onClick={() => { if (window.confirm(rksLook ? `Deactivate ${p.name}? Their sign-in stops at once. Their history and bookings stay.` : `Suspend ${p.name}? Their access stops at once.`)) void call('set_person_status', { p_user: p.user_id, p_status: 'Suspended' }, rksLook ? `${p.name} is deactivated.` : `${p.name} is suspended.`) }}>{isRks ? 'Deactivate' : 'Suspend'}</Button>}
          {!admin && p.status === 'Suspended' && <Button size="sm" onClick={() => void call('set_person_status', { p_user: p.user_id, p_status: 'Active' }, `${p.name} is active again with the same access.`)}>Reactivate</Button>}
          <Button size="sm" variant="ghost" onClick={() => void resetPassword()}><KeyRound size={14} /> Reset password</Button>
          {/* Final decisions (Login): after 5 wrong passwords the sign-in locks for 15 minutes; an Admin can lift it early (SQL 1100) */}
          {lock?.locked && <Button size="sm" variant="secondary" data-testid="unlock-login" onClick={() => void call('admin_unlock_login', { p_user: p.user_id }, `${p.name} can sign in again.`).then((ok) => { if (ok) setLock({ locked: false, retry_after_seconds: 0 }) })}>Unlock sign-in (locked {Math.ceil(lock.retry_after_seconds / 60)} more min)</Button>}
        </div>
      </Card>}
    </div>
  )
}
