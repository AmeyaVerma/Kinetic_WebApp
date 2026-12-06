import { Fragment, useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { askText } from '../ui/askText'
import { Card } from '../ui/Card'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { Loading } from '../ui/Loading'
import { KycContactEditor } from './KycContactEditor'
import { PortalTermsEditor } from './PortalTermsEditor'

/** RKS access: a tick per tab per person (enforced on the server), suspend / reactivate, and the KYC submissions waiting for a decision. Admin only. */
export const ACCESS_TABS: [string, string][] = [
  ['freight', 'Bookings'], ['tracker', 'Tracker'], ['accounts', 'Invoicing'], ['customers', 'Customers'], ['rks_agents', 'Agents'], ['soa', 'SOA'], ['reports', 'Reports'], ['master', 'Master Data'], ['approvals', 'Approvals'], ['users', 'Users & Roles'], ['documents', 'Documents'], ['lifecycle', 'Lifecycle'],
]
/** The same defaults as the database function tab_default(): the starting ticks for a role. */
export const tabDefault = (role: string, tab: string): boolean =>
  role === 'admin' || role === 'management' ? true
    : role === 'ops' ? ['freight', 'tracker', 'documents', 'lifecycle'].includes(tab)
    : role === 'finance' ? ['freight', 'accounts', 'documents', 'lifecycle'].includes(tab)
    : role === 'documentation' ? ['freight', 'customers', 'rks_agents', 'documents', 'lifecycle'].includes(tab)
    : role === 'hr' ? ['hr'].includes(tab)
    : false

const ROLE_CHOICES: [string, string][] = [['admin', 'Admin'], ['ops', 'Operations'], ['finance', 'Finance'], ['documentation', 'Documentation'], ['sales', 'Sales / BD']]
interface Person { user_id: string; name: string; email: string; role: string; status: string; last_sign_in: string | null; kyc_status: string | null; username: string | null }
interface Waiting { user_id: string; name: string; email: string; pan: string | null; aadhaar_last4: string | null; submitted_at: string; files: { slot: string; version: number; file_name: string; path: string }[] }
const SLOT_NAME: Record<string, string> = { ID_PROOF: 'ID proof', OFFER_LETTER: 'Signed offer letter', PAN: 'PAN card', AADHAAR: 'Aadhaar card', PHOTO: 'Photo', ADDRESS: 'Address proof', CHEQUE: 'Cancelled cheque', RELIEVING: 'Relieving letter' }
const statusLabel = (p: Person) => (p.status === 'Pending KYC' ? 'Pending KYC' : p.status)

export function AccessTab() {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [grants, setGrants] = useState<Map<string, boolean>>(new Map())
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null)
  const [requireKyc, setRequireKyc] = useState<boolean | null>(null)
  const [adding, setAdding] = useState(false)
  const [kycOpen, setKycOpen] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', email: '', role: 'ops' })
  const [sending, setSending] = useState(false)
  const [maint, setMaint] = useState<{ on: boolean; message: string; ends: string } | null>(null)

  const load = useCallback(async () => {
    const [{ data: p, error }, { data: g }, { data: w }, { data: rk }] = await Promise.all([supabase.rpc('access_people'), supabase.from('tab_grants').select('user_id, tab, granted').limit(5000), supabase.rpc('kyc_waiting'), supabase.rpc('require_employee_kyc')])
    setRequireKyc(!!rk)
    const { data: ms } = await supabase.rpc('maintenance_status')
    const m0 = (ms as { maintenance_on: boolean; message: string | null; ends_at: string | null }[] | null)?.[0]
    setMaint({ on: !!m0?.maintenance_on, message: m0?.message ?? '', ends: m0?.ends_at ? new Date(new Date(m0.ends_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '' })
    if (error) { setMsg({ ok: false, text: error.message }); setPeople([]); return }
    setPeople((p as Person[]) ?? [])
    setGrants(new Map(((g as { user_id: string; tab: string; granted: boolean }[]) ?? []).map((x) => [`${x.user_id}:${x.tab}`, x.granted])))
    setWaiting((w as Waiting[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  const call = async (fn: string, args: Record<string, unknown>, ok: string) => {
    const { error } = await supabase.rpc(fn, args)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: ok })
    if (!error) await load()
    return !error
  }
  const effective = (p: Person, tab: string) => (grants.has(`${p.user_id}:${tab}`) ? (grants.get(`${p.user_id}:${tab}`) as boolean) : tabDefault(p.role, tab))
  const invite = async () => {
    setSending(true); setMsg(null)
    const { data, error } = await supabase.functions.invoke('invite-member', { body: { name: form.name, email: form.email, role: form.role, redirectTo: window.location.origin } })
    setSending(false)
    if (error) {
      let text = error.message
      try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep the generic text */ }
      setMsg({ ok: false, text: /not found|failed to send|404/i.test(text) ? 'Invites are not switched on yet (the invite function has not been deployed). Nothing was sent.' : text })
      return
    }
    setMsg({ ok: true, text: (data as { message?: string })?.message ?? 'Added.' })
    setAdding(false); setForm({ name: '', email: '', role: 'ops' }); await load()
  }
  const view = async (path: string) => { const { data } = await supabase.storage.from('kyc-files').createSignedUrl(path, 120); if (data) window.open(data.signedUrl, '_blank') }

  if (!people) return <Loading />
  return (
    <div className="space-y-5">
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}

      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm font-semibold text-heading">Add member</p><p className="text-xs text-muted">RKS Global Logistics. An email invite is sent and the person sets their own password; there is no password field here.</p></div>
          <Button size="sm" onClick={() => setAdding((v) => !v)}>{adding ? 'Close' : '+ Add member'}</Button>
        </div>
        {adding && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="text-xs text-muted">Name<TextInput className="mt-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="text-xs text-muted">Email<TextInput className="mt-1" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="text-xs text-muted">Role<select className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{ROLE_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <div className="flex items-end"><Button size="sm" disabled={sending || !form.name.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())} onClick={() => void invite()}>{sending ? 'Sending…' : 'Send invite'}</Button></div>
          </div>
        )}
        <label className="flex items-center gap-2 border-t border-line pt-3 text-sm text-heading">
          <input type="checkbox" className="accent-primary" checked={!!requireKyc} disabled={requireKyc === null}
            onChange={(e) => void call('set_require_employee_kyc', { p: e.target.checked }, e.target.checked ? 'New members (except Admins) must now complete KYC before they get access.' : 'KYC is off: a new member is Active at once with the default tabs for their role.')} />
          Require employee KYC <span className="text-xs text-muted">(off: a new member has access straight away; on: they see only the KYC screen until an Admin approves)</span>
        </label>
      </Card>

      {maint && (
        <Card className="space-y-3 p-5">
          <div><p className="text-sm font-semibold text-heading">Maintenance mode {maint.on && <span className="ml-2 rounded-full bg-was px-2 py-0.5 text-[10px] font-bold text-wa">ON</span>}</p><p className="text-xs text-muted">When on, everyone except Admins sees the planned-upgrade page (open pages switch within 30 seconds). Admins keep working. Turning it off brings everyone back by itself.</p></div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs text-muted sm:col-span-2">Message<TextInput className="mt-1" placeholder="New features are going in." value={maint.message} onChange={(e) => setMaint({ ...maint, message: e.target.value })} /></label>
            <label className="text-xs text-muted">Expected back at<input type="datetime-local" className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" value={maint.ends} onChange={(e) => setMaint({ ...maint, ends: e.target.value })} /></label>
          </div>
          <Button size="sm" variant={maint.on ? 'secondary' : 'primary'} onClick={() => call('set_maintenance', { p_on: !maint.on, p_message: maint.message, p_ends_at: maint.ends ? new Date(maint.ends).toISOString() : null }, maint.on ? 'Maintenance mode is off.' : 'Maintenance mode is on. Non-Admins see the upgrade page.')}>{maint.on ? 'Turn off' : 'Turn on'}</Button>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-3"><p className="text-sm font-semibold text-heading">KYC waiting ({waiting.length})</p><p className="text-xs text-muted">Open each document, then approve or reject with a reason. Only Admins and HR of this company can open these files.</p></div>
        {waiting.length === 0 && <p className="px-5 py-6 text-sm text-muted">Nothing is waiting.</p>}
        {waiting.map((w) => (
          <div key={w.user_id} className="border-b border-line px-5 py-4 last:border-0">
            <p className="text-sm font-semibold text-heading">{w.name} <span className="font-normal text-muted">· {w.email} · submitted {fmtDateTime(w.submitted_at)}</span></p>
            <p className="mt-1 text-xs text-body">PAN {w.pan ?? '—'} · Aadhaar ending {w.aadhaar_last4 ?? '—'}</p>
            <div className="mt-2 flex flex-wrap gap-2">{w.files.filter((f, i, a) => a.findIndex((x) => x.slot === f.slot) === i).map((f) => <button key={f.slot} className="rounded-btn border border-line px-2.5 py-1 text-xs font-medium text-link hover:bg-surface-2" onClick={() => void view(f.path)}>{SLOT_NAME[f.slot] ?? f.slot}</button>)}</div>
            {rejecting?.id === w.user_id ? (
              <div className="mt-3 flex flex-wrap items-center gap-2"><TextInput className="min-w-[16rem] flex-1" placeholder="Reason for rejecting (required)" value={rejecting.reason} onChange={(e) => setRejecting({ id: w.user_id, reason: e.target.value })} />
                <Button size="sm" variant="secondary" disabled={!rejecting.reason.trim()} onClick={async () => { if (await call('kyc_decide', { p_user: w.user_id, p_approve: false, p_reason: rejecting.reason }, 'Rejected. The person sees the reason and can upload again.')) setRejecting(null) }}>Reject</Button>
                <Button size="sm" variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button></div>
            ) : (
              <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => void call('kyc_decide', { p_user: w.user_id, p_approve: true, p_reason: null }, 'Approved. The person is Active with their ticked tabs.')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => setRejecting({ id: w.user_id, reason: '' })}>Reject…</Button></div>
            )}
          </div>
        ))}
      </Card>

      <PortalTermsEditor />

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[60rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            <th className="px-5 py-3 font-medium">Person</th><th className="px-3 py-3 font-medium">Role</th><th className="px-3 py-3 font-medium">Status</th>
            {ACCESS_TABS.map(([k, l]) => <th key={k} className="px-2 py-3 text-center font-medium">{l}</th>)}<th className="px-3 py-3 font-medium">Last sign-in</th><th className="px-3 py-3" /></tr></thead>
          <tbody>
            {people.map((p) => {
              const admin = p.role === 'admin'
              return (
                <Fragment key={p.user_id}>
                <tr className="border-b border-line last:border-0">
                  <td className="px-5 py-3"><p className="text-[13px] font-medium text-heading">{p.name}</p><p className="text-[11px] text-muted">{p.email}</p><button className="text-[11px] text-link hover:underline" title="The username they can sign in with" onClick={() => { void askText(`Username for ${p.name}`, { label: 'Lower case, like firstname.lastname. Leave empty to remove it.', initial: p.username ?? '', allowEmpty: true }).then((v) => { if (v !== null) void call('set_username', { p_user: p.user_id, p_username: v }, `Username ${v.trim() ? 'set to ' + v.trim().toLowerCase() : 'removed'} for ${p.name}.`) }) }}>{p.username ? `username: ${p.username}` : 'set username'}</button></td>
                  <td className="px-3 py-3 text-xs">{p.role === 'management' ? 'Admin (read-only)' : (
                    <select className="rounded-input border border-line bg-surface px-2 py-1 text-xs" value={p.role} disabled={p.role === 'customer' || p.role === 'agent'}
                      onChange={(e) => { const next = e.target.value; if (window.confirm(`Change ${p.name} to ${ROLE_CHOICES.find((r) => r[0] === next)?.[1]}? Their ticked tabs go back to that role's defaults.`)) void call('set_member_role', { p_user: p.user_id, p_role: next }, `${p.name} is now ${next}. Their ticks were reset to the role's defaults.`) }}>
                      {[...ROLE_CHOICES, ...(ROLE_CHOICES.some((r) => r[0] === p.role) ? [] : [[p.role, p.role === 'hr' ? 'HR' : p.role === 'mnr' ? 'MNR' : p.role] as [string, string]])].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>)}</td>
                  <td className="px-3 py-3 text-xs font-semibold">{statusLabel(p)}{p.kyc_status === 'Rejected' ? ' · rejected' : ''}</td>
                  {ACCESS_TABS.map(([k]) => (
                    <td key={k} className="px-2 py-3 text-center"><input type="checkbox" className="accent-primary" disabled={admin || p.role === 'management'} checked={effective(p, k)} title={admin ? 'Admins have every tab' : undefined}
                      onChange={(e) => void call('set_tab_grant', { p_user: p.user_id, p_tab: k, p_granted: e.target.checked }, `${e.target.checked ? 'Granted' : 'Removed'} ${k} for ${p.name}. It takes effect at once.`)} /></td>
                  ))}
                  <td className="px-3 py-3 text-xs text-muted">{p.last_sign_in ? fmtDateTime(p.last_sign_in) : 'Never'}</td>
                  <td className="px-3 py-3 text-right whitespace-nowrap">
                    {!admin && <button className="mr-3 text-xs font-semibold text-link hover:underline" onClick={() => setKycOpen(kycOpen === p.user_id ? null : p.user_id)}>KYC details</button>}
                    {!admin && p.status === 'Active' && <button className="text-xs font-semibold text-accent-coral hover:underline" onClick={() => { if (window.confirm(`Suspend ${p.name}? Their access stops at once.`)) void call('set_person_status', { p_user: p.user_id, p_status: 'Suspended' }, `${p.name} is suspended.`) }}>Suspend</button>}
                    {!admin && p.status === 'Suspended' && <button className="text-xs font-semibold text-primary hover:underline" onClick={() => void call('set_person_status', { p_user: p.user_id, p_status: 'Active' }, `${p.name} is active again with the same ticks.`)}>Reactivate</button>}
                  </td>
                </tr>
                {kycOpen === p.user_id && <tr className="border-b border-line"><td colSpan={14} className="p-0"><KycContactEditor userId={p.user_id} name={p.name} email={p.email} onDone={(m) => { setMsg(m); if (m.ok) setKycOpen(null) }} /></td></tr>}
                </Fragment>
              )
            })}
            {people.length === 0 && <tr><td colSpan={14} className="px-5 py-8 text-center text-sm text-muted">No people to show.</td></tr>}
          </tbody>
        </table>
        <p className="border-t border-line px-5 py-3 text-xs text-muted">A tick grants the tab at once; unticking removes it at once, also for a signed-in person (their next request is refused). Defaults come from the role. Every change is recorded in the audit trail. New employees are invited by email and set their own password; no password is ever typed here.</p>
      </Card>
    </div>
  )
}
