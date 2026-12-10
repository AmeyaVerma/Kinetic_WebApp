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

/**
 * 7 Dec (Phases 30 and 32), RKS: Users lists every employee; clicking one opens their own page with Profile, KYC, Access and Status.
 * Access is a View and an Edit tick per module (person_access / set_tab_access, 0234). The server enforces both: without View the rows are
 * not returned, and without Edit every insert, update and delete on that module's tables is refused (guard_tab_edit). Approvals, Reports,
 * Master data and Users & Roles stay Admin-only.
 */
export const ROLE_CHOICES: [string, string][] = [['admin', 'Admin'], ['staff', 'Staff']]
const MODULE_LABEL: Record<string, string> = {
  freight: 'Bookings', containers: 'Containers', documents: 'Documents', accounts: 'Invoicing', rates: 'Rates', soa: 'SOA', customers: 'Customers', rks_agents: 'Agents', lifecycle: 'Lifecycle', tracker: 'Tracker',
}
const ADMIN_ONLY: [string, string][] = [['master', 'Masters'], ['reports', 'Reports'], ['approvals', 'Approvals'], ['users', 'Users & Roles']]
const SLOT_NAME: Record<string, string> = { PAN: 'PAN card', AADHAAR: 'Aadhaar card', ID_PROOF: 'Other ID', ADDRESS: 'Address proof', PHOTO: 'Photo', OFFER_LETTER: 'Signed offer letter', CHEQUE: 'Cancelled cheque', RELIEVING: 'Relieving letter' }

interface Person { user_id: string; name: string; email: string; role: string; status: string; last_sign_in: string | null; kyc_status: string | null; username: string | null }
interface AccessRow { tab: string; can_view: boolean; can_edit: boolean; view_set: boolean; edit_set: boolean }
type Msg = { ok: boolean; text: string } | null
const roleName = (r: string) => (r === 'admin' ? 'Admin' : r === 'management' ? 'Admin (read-only)' : r === 'customer' ? 'Customer' : r === 'agent' ? 'Agent' : 'Staff')

export function RksEmployees() {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [msg, setMsg] = useState<Msg>(null)
  const [q, setQ] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('access_people')
    if (error) { setMsg({ ok: false, text: error.message }); setPeople([]); return }
    setPeople((data as Person[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  if (!people) return <Loading />
  const person = people.find((p) => p.user_id === open)
  if (person) return <EmployeePage person={person} colleagues={people} onBack={() => setOpen(null)} reload={load} />
  const shown = people.filter((p) => !q.trim() || `${p.name} ${p.email} ${p.username ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <Card className="overflow-x-auto" data-testid="rks-employees">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div><p className="text-sm font-semibold text-heading">Employees ({people.length})</p><p className="text-xs text-muted">Open a person to change their profile, KYC, access and status.</p></div>
        <input className="rounded-input border border-line bg-surface px-3 py-1.5 text-sm" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {msg && <p className={`px-5 pt-3 text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
      <table className="w-full min-w-[40rem] text-left text-sm">
        <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-3 font-medium">Name</th><th className="px-3 py-3 font-medium">Role</th><th className="px-3 py-3 font-medium">Status</th><th className="px-3 py-3 font-medium">Last sign-in</th></tr></thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.user_id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2" onClick={() => setOpen(p.user_id)}>
              <td className="px-5 py-3"><p className="text-[13px] font-medium text-link">{p.name}</p><p className="text-[11px] text-muted">{p.email}</p></td>
              <td className="px-3 py-3 text-xs">{roleName(p.role)}</td>
              <td className="px-3 py-3 text-xs font-semibold">{p.status}{p.kyc_status === 'Rejected' ? ' · KYC rejected' : p.kyc_status === 'Submitted' ? ' · KYC waiting' : ''}</td>
              <td className="px-3 py-3 text-xs text-muted">{p.last_sign_in ? fmtDateTime(p.last_sign_in) : 'Never'}</td>
            </tr>
          ))}
          {shown.length === 0 && <tr><td colSpan={4} className="px-5 py-8 text-center text-sm text-muted">No people to show.</td></tr>}
        </tbody>
      </table>
    </Card>
  )
}

function EmployeePage({ person: p, colleagues, onBack, reload }: { person: Person; colleagues: Person[]; onBack: () => void; reload: () => Promise<void> }) {
  const me = useCurrentUser()
  const sendPasswordReset = useAuthStore((s) => s.sendPasswordReset)
  const setPreviewAs = useAuthStore((s) => s.setPreviewAs)
  const isSelf = me?.id === p.user_id
  const admin = p.role === 'admin' || p.role === 'management'
  const [msg, setMsg] = useState<Msg>(null)
  const [access, setAccess] = useState<AccessRow[] | null>(null)
  const [kyc, setKyc] = useState<{ status: string; pan: string | null; aadhaar_last4: string | null; reject_reason: string | null } | null>(null)
  const [files, setFiles] = useState<{ slot: string; file_name: string; storage_path: string; version: number }[]>([])
  const [editKyc, setEditKyc] = useState(false)

  const loadAccess = useCallback(async () => {
    const { data, error } = await supabase.rpc('person_access', { p_user: p.user_id })
    if (error) { setMsg({ ok: false, text: error.message }); setAccess([]); return }
    setAccess((data as AccessRow[]) ?? [])
  }, [p.user_id])
  const loadKyc = useCallback(async () => {
    const { data } = await supabase.from('employee_kyc').select('status, pan, aadhaar_last4, reject_reason').eq('user_id', p.user_id).maybeSingle()
    setKyc(data as typeof kyc)
    const { data: fs } = await supabase.from('employee_kyc_files').select('slot, file_name, storage_path, version').eq('user_id', p.user_id).order('version', { ascending: false })
    setFiles(((fs as typeof files) ?? []).filter((f, i, a) => a.findIndex((x) => x.slot === f.slot) === i))
  }, [p.user_id])
  useEffect(() => { void loadAccess(); void loadKyc() }, [loadAccess, loadKyc])

  const call = async (fn: string, args: Record<string, unknown>, ok: string) => {
    const { error } = await supabase.rpc(fn, args)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: ok })
    if (!error) { await reload(); await loadAccess(); await loadKyc() }
    return !error
  }
  const setTick = (r: AccessRow, view: boolean, edit: boolean) =>
    void call('set_tab_access', { p_user: p.user_id, p_tab: r.tab, p_view: view, p_edit: view && edit }, `${MODULE_LABEL[r.tab] ?? r.tab}: ${view ? (view && edit ? 'view and edit' : 'view only') : 'hidden'} for ${p.name}. It takes effect at once.`)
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
      <button className="flex items-center gap-1 text-sm text-link hover:underline" onClick={onBack}><ArrowLeft size={14} /> All employees</button>
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}

      <Card className="space-y-3 p-5">
        <p className="text-sm font-semibold text-heading">Profile</p>
        <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div><p className="text-xs text-muted">Name</p><p className="font-medium text-heading">{p.name}</p></div>
          <div><p className="text-xs text-muted">Email</p><p className="font-mono text-xs">{p.email}</p></div>
          <div><p className="text-xs text-muted">Username</p>
            <button className="text-sm text-link hover:underline" onClick={() => { void askText(`Username for ${p.name}`, { label: 'Lower case, like firstname.lastname. Leave empty to remove it.', initial: p.username ?? '', allowEmpty: true }).then((v) => { if (v !== null) void call('set_username', { p_user: p.user_id, p_username: v }, `Username ${v.trim() ? 'set to ' + v.trim().toLowerCase() : 'removed'}.`) }) }}>{p.username ?? 'Set a username'}</button></div>
          <div><p className="text-xs text-muted">Role</p>
            {p.role === 'management' || p.role === 'customer' || p.role === 'agent' || isSelf ? <p>{roleName(p.role)}</p> : (
              <select className="mt-1 rounded-input border border-line bg-surface px-2 py-1 text-sm" value={p.role === 'admin' ? 'admin' : 'staff'}
                onChange={(e) => { const want = e.target.value; if ((want === 'admin') === (p.role === 'admin')) return; const next = want === 'admin' ? 'admin' : 'staff'; if (window.confirm(want === 'admin' ? `Make ${p.name} an Admin? An Admin sees and does everything.` : `Make ${p.name} Staff? Staff start with no access: you tick what each page and function they may see and use.`)) void call('set_member_role', { p_user: p.user_id, p_role: next }, `${p.name} is now ${roleName(next)}.`) }}>
                <option value="admin">Admin</option><option value="staff">Staff</option>
              </select>)}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => setEditKyc((v) => !v)}>{editKyc ? 'Close' : 'Edit name, email, phone'}</Button>
          {!isSelf && <Button size="sm" variant="secondary" data-testid="preview-as" onClick={() => setPreviewAs({ userId: p.user_id, name: p.name, role: p.role as Role })}>Preview as {p.name}</Button>}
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
          {kyc?.status === 'Submitted' && (
            <div className="flex gap-2">
              <Button size="sm" disabled={!kycReady} title={kycReady ? undefined : 'PAN and Aadhaar are both needed'} onClick={() => void call('kyc_decide', { p_user: p.user_id, p_approve: true, p_reason: null }, 'Approved. The person is Active.')}>Approve KYC</Button>
              <Button size="sm" variant="secondary" onClick={() => { void askText('Reason for returning the KYC', { label: 'The employee sees this reason.' }).then((r) => { if (r) void call('kyc_decide', { p_user: p.user_id, p_approve: false, p_reason: r }, 'Returned. The person sees the reason and can upload again.') }) }}>Return…</Button>
            </div>
          )}
        </Card>
      )}

      {/* A8b: the old per-module tick table is gone for Staff: their access is the Detailed access below. */}
      {admin && (
        <Card className="overflow-x-auto" data-testid="employee-access">
          <div className="border-b border-line px-5 py-3"><p className="text-sm font-semibold text-heading">Access</p><p className="text-xs text-muted">View shows the module; Edit lets them add, change or remove in it. Both are enforced on the server at once, also for a signed-in person. A module not set here uses the role's default (Containers and Rates follow Bookings).</p></div>
          {admin ? <p className="px-5 py-4 text-sm text-muted">{p.role === 'admin' ? 'An Admin sees and edits everything.' : 'Admin (read-only) sees everything and edits nothing.'}</p> : !access ? <Loading /> : (
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-2 font-medium">Module</th><th className="px-3 py-2 text-center font-medium">View</th><th className="px-3 py-2 text-center font-medium">Edit</th><th className="px-3 py-2 font-medium" /></tr></thead>
              <tbody>
                {access.map((r) => (
                  <tr key={r.tab} className="border-b border-line last:border-0">
                    <td className="px-5 py-2 text-[13px] text-heading">{MODULE_LABEL[r.tab] ?? r.tab}</td>
                    {r.tab === 'soa' ? <td colSpan={2} className="px-3 py-2 text-center text-xs text-muted">Admin only</td> : <>
                      <td className="px-3 py-2 text-center"><input type="checkbox" className="accent-primary" aria-label={`View ${MODULE_LABEL[r.tab]}`} checked={r.can_view} onChange={(e) => setTick(r, e.target.checked, r.can_edit)} /></td>
                      <td className="px-3 py-2 text-center"><input type="checkbox" className="accent-primary" aria-label={`Edit ${MODULE_LABEL[r.tab]}`} checked={r.can_edit} disabled={!r.can_view} onChange={(e) => setTick(r, r.can_view, e.target.checked)} /></td>
                    </>}
                    <td className="px-3 py-2 text-[11px] text-muted">{r.view_set || r.edit_set ? 'set for this person' : 'role default'}</td>
                  </tr>
                ))}
                {ADMIN_ONLY.map(([k, l]) => (
                  <tr key={k} className="border-b border-line last:border-0 text-muted"><td className="px-5 py-2 text-[13px]">{l}</td><td className="px-3 py-2 text-center"><input type="checkbox" disabled checked={false} /></td><td className="px-3 py-2 text-center"><input type="checkbox" disabled checked={false} /></td><td className="px-3 py-2 text-[11px]">Admin only</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {!admin && p.role !== 'customer' && p.role !== 'agent' && <PersonPermissions person={{ userId: p.user_id, name: p.name }} colleagues={colleagues} />}

      <Card className="space-y-3 p-5">
        <p className="text-sm font-semibold text-heading">Status <span className="ml-1 text-xs font-normal text-muted">{p.status} · last sign-in {p.last_sign_in ? fmtDateTime(p.last_sign_in) : 'never'}</span></p>
        <div className="flex flex-wrap gap-2">
          {!admin && !isSelf && p.status === 'Active' && <Button size="sm" variant="secondary" className="text-accent-coral" onClick={() => { if (window.confirm(`Suspend ${p.name}? Their access stops at once.`)) void call('set_person_status', { p_user: p.user_id, p_status: 'Suspended' }, `${p.name} is suspended.`) }}>Suspend</Button>}
          {!admin && p.status === 'Suspended' && <Button size="sm" onClick={() => void call('set_person_status', { p_user: p.user_id, p_status: 'Active' }, `${p.name} is active again with the same access.`)}>Reactivate</Button>}
          <Button size="sm" variant="ghost" onClick={() => void resetPassword()}><KeyRound size={14} /> Reset password</Button>
        </div>
      </Card>
    </div>
  )
}
