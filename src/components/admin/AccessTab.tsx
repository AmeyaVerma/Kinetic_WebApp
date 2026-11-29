import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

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
    : false

const ROLE_CHOICES: [string, string][] = [['admin', 'Admin'], ['ops', 'Operations'], ['finance', 'Finance'], ['documentation', 'Documentation'], ['sales', 'Sales / BD']]
interface Person { user_id: string; name: string; email: string; role: string; status: string; last_sign_in: string | null; kyc_status: string | null }
interface Waiting { user_id: string; name: string; email: string; pan: string | null; aadhaar_last4: string | null; submitted_at: string; files: { slot: string; version: number; file_name: string; path: string }[] }
const SLOT_NAME: Record<string, string> = { PAN: 'PAN card', AADHAAR: 'Aadhaar card', PHOTO: 'Photo', ADDRESS: 'Address proof', CHEQUE: 'Cancelled cheque', RELIEVING: 'Relieving letter' }
const statusLabel = (p: Person) => (p.status === 'Pending KYC' ? 'Pending KYC' : p.status)

export function AccessTab() {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [grants, setGrants] = useState<Map<string, boolean>>(new Map())
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null)

  const load = useCallback(async () => {
    const [{ data: p, error }, { data: g }, { data: w }] = await Promise.all([supabase.rpc('access_people'), supabase.from('tab_grants').select('user_id, tab, granted').limit(5000), supabase.rpc('kyc_waiting')])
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
  const view = async (path: string) => { const { data } = await supabase.storage.from('kyc-files').createSignedUrl(path, 120); if (data) window.open(data.signedUrl, '_blank') }

  if (!people) return <p className="text-sm text-muted">Loading…</p>
  return (
    <div className="space-y-5">
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}

      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-3"><p className="text-sm font-semibold text-heading">KYC waiting ({waiting.length})</p><p className="text-xs text-muted">Open each document, then approve or reject with a reason. Only Admins of this company can open these files.</p></div>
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

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[60rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            <th className="px-5 py-3 font-medium">Person</th><th className="px-3 py-3 font-medium">Role</th><th className="px-3 py-3 font-medium">Status</th>
            {ACCESS_TABS.map(([k, l]) => <th key={k} className="px-2 py-3 text-center font-medium">{l}</th>)}<th className="px-3 py-3 font-medium">Last sign-in</th><th className="px-3 py-3" /></tr></thead>
          <tbody>
            {people.map((p) => {
              const admin = p.role === 'admin'
              return (
                <tr key={p.user_id} className="border-b border-line last:border-0">
                  <td className="px-5 py-3"><p className="text-[13px] font-medium text-heading">{p.name}</p><p className="text-[11px] text-muted">{p.email}</p></td>
                  <td className="px-3 py-3 text-xs">{p.role === 'management' ? 'Admin (read-only)' : (
                    <select className="rounded-input border border-line bg-surface px-2 py-1 text-xs" value={p.role} disabled={p.role === 'customer' || p.role === 'agent'}
                      onChange={(e) => { const next = e.target.value; if (window.confirm(`Change ${p.name} to ${ROLE_CHOICES.find((r) => r[0] === next)?.[1]}? Their ticked tabs go back to that role's defaults.`)) void call('set_member_role', { p_user: p.user_id, p_role: next }, `${p.name} is now ${next}. Their ticks were reset to the role's defaults.`) }}>
                      {ROLE_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>)}</td>
                  <td className="px-3 py-3 text-xs font-semibold">{statusLabel(p)}{p.kyc_status === 'Rejected' ? ' · rejected' : ''}</td>
                  {ACCESS_TABS.map(([k]) => (
                    <td key={k} className="px-2 py-3 text-center"><input type="checkbox" className="accent-primary" disabled={admin || p.role === 'management'} checked={effective(p, k)} title={admin ? 'Admins have every tab' : undefined}
                      onChange={(e) => void call('set_tab_grant', { p_user: p.user_id, p_tab: k, p_granted: e.target.checked }, `${e.target.checked ? 'Granted' : 'Removed'} ${k} for ${p.name}. It takes effect at once.`)} /></td>
                  ))}
                  <td className="px-3 py-3 text-xs text-muted">{p.last_sign_in ? fmtDateTime(p.last_sign_in) : 'Never'}</td>
                  <td className="px-3 py-3 text-right whitespace-nowrap">
                    {!admin && p.status === 'Active' && <button className="text-xs font-semibold text-accent-coral hover:underline" onClick={() => { if (window.confirm(`Suspend ${p.name}? Their access stops at once.`)) void call('set_person_status', { p_user: p.user_id, p_status: 'Suspended' }, `${p.name} is suspended.`) }}>Suspend</button>}
                    {!admin && p.status === 'Suspended' && <button className="text-xs font-semibold text-primary hover:underline" onClick={() => void call('set_person_status', { p_user: p.user_id, p_status: 'Active' }, `${p.name} is active again with the same ticks.`)}>Reactivate</button>}
                  </td>
                </tr>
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
