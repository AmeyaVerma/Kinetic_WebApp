import { useCallback, useEffect, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { toastError, toastOk } from '../ui/Toast'
import { Loading } from '../ui/Loading'
import { fmtDateTime } from '../../lib/dates'
import { VIEW_AS_PARAM } from '../../lib/portalView'
import { PORTAL_SITES } from '../../lib/portalHost'
import { useCompanyKind } from '../../lib/company'
import { addressMovesOn, companyAddressUrl, switchAddressFor } from '../../lib/companyAddress'
import { shortName } from '../portalShell/names'

/**
 * Customer portal logins on the party page of RKS and Kinetic, for Admins (docs/RKS_PORTAL_RULES.md rules 1 to 7 and 24 to 26; SQL 1620 and 3803, edge function
 * portal-login-create). Nothing is mailed: the temporary password is shown once, here, for staff to pass on. The database decides everything.
 */
interface LoginRow { id: string; name: string | null; email: string | null; portal_role: string; created_at: string; last_sign_in_at: string | null; is_test: boolean }
interface Overview {
  limit: number; kyc: string; kyc_missing: string[] | null; must_change: string[]
  requests: { id: string; name: string; email: string; role: string; at: string; approved: boolean }[]
  activity: { who: string; action: string; ref: string | null; at: string }[]
}
const ROLES = [
  { value: 'Admin', label: 'Admin: everything' },
  { value: 'Operations', label: 'Operations: shipments, documents, requests' },
  { value: 'Accounts', label: 'Accounts: also invoices and payments' },
  { value: 'Viewer', label: 'Viewer: looks, and answers HBL drafts' },
]
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never')
const old = (r: LoginRow) => Date.now() - new Date(r.last_sign_in_at ?? r.created_at).getTime() > 90 * 86_400_000

async function callFn(body: Record<string, unknown>): Promise<{ password: string | null; error?: string }> {
  const { data, error } = await supabase.functions.invoke('portal-login-create', { body })
  const d = data as { error?: string; password?: string | null; new_login?: boolean } | null
  // the older edge function makes a login without a password; say so instead of "they already had one"
  if (!error && !d?.error && !d?.password && d?.new_login !== false) return { password: null, error: 'The login was made, but without a password. Press New password next to it. (The portal-login-create function needs its update.)' }
  if (!error && !d?.error) return { password: d?.password ?? null }
  let text = d?.error ?? ''
  if (!text && error && 'context' in error) { try { text = (await (error as { context: Response }).context.json()).error ?? '' } catch { /* keep the plain message */ } }
  return { password: null, error: text || error?.message || 'That did not work.' }
}

export function PortalLoginsCard({ partyId }: { partyId: string }) {
  const kinetic = useCompanyKind() === 'kinetic', company = kinetic ? 'kinetic' : 'rks'
  const portalHost = PORTAL_SITES[company].host
  // Kinetic's portal opens on Kinetic's own address when addresses are moved between
  const viewAs = (id: string) => { const path = `/?${VIEW_AS_PARAM}=${id}`; window.open(kinetic && switchAddressFor(window.location.hostname, company, addressMovesOn()) ? companyAddressUrl(company, path) : path, '_blank') }
  const [rows, setRows] = useState<LoginRow[] | null>(null)
  const [ov, setOv] = useState<Overview | null>(null)
  const [state, setState] = useState<'ok' | 'missing' | 'hidden'>('ok')
  const [f, setF] = useState({ name: '', email: '', role: 'Admin' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [pass, setPass] = useState<{ who: string; email: string; password: string | null } | null>(null)
  const [log, setLog] = useState(false)

  const load = useCallback(async () => {
    const [l, o] = await Promise.all([supabase.rpc('portal_staff_logins', { p_party: partyId }), supabase.rpc('portal_staff_overview', { p_party: partyId })])
    const e = l.error ?? o.error
    if (e) {
      // before SQL 3803 is on a database the card stays away instead of offering buttons that fail
      if (e.code === 'PGRST202' || e.code === '42883') setState('missing'); else setErr(e.message)
      setRows([]); return
    }
    if (!o.data) return setState('hidden')
    setState('ok'); setRows((l.data ?? []) as LoginRow[]); setOv(o.data as Overview)
  }, [partyId])
  useEffect(() => { setPass(null); setErr(''); void load() }, [load])

  const add = async (x: { name: string; email: string; role: string }, request?: string) => {
    setErr(''); setPass(null); setBusy(true)
    const r = await callFn({ party_id: partyId, name: x.name.trim(), email: x.email.trim(), role: x.role })
    if (!r.error) {
      setPass({ who: x.name.trim(), email: x.email.trim().toLowerCase(), password: r.password })
      if (request) { const { error } = await supabase.rpc('decide_login_request', { p_request: request, p_approve: true }); if (error && !/already been decided/i.test(error.message)) toastError(error.message) }
      else setF({ name: '', email: '', role: 'Admin' })
    } else setErr(r.error)
    setBusy(false); void load()
  }
  const run = async (job: PromiseLike<{ error: { message: string } | null }>, ok: string) => { const { error } = await job; if (error) toastError(error.message); else { toastOk(ok); void load() } }
  const reset = async (r: LoginRow) => {
    if (!window.confirm(`Give ${r.name ?? r.email} a new temporary password? The one they use now stops working.`)) return
    setErr(''); setPass(null); setBusy(true)
    const x = await callFn({ reset_account: r.id })
    if (x.error) setErr(x.error); else setPass({ who: r.name ?? '', email: r.email ?? '', password: x.password })
    setBusy(false); void load()
  }
  const refuse = (id: string, name: string) => {
    const why = window.prompt(`Why is the login for ${name} not given?`)?.trim()
    if (why) void run(supabase.rpc('decide_login_request', { p_request: id, p_approve: false, p_reason: why }), 'Request refused.')
  }

  if (state === 'missing') return null
  if (state === 'hidden') return <p className="text-xs text-muted">Only an Admin can see and add portal logins.</p>
  if (!rows || !ov) return err ? <p className="text-xs text-danger" role="alert">{err}</p> : <Loading />
  const real = rows.filter((r) => !r.is_test).length
  const kycOk = ov.kyc === 'Full' || ov.kyc === 'Not needed'
  const full = real >= ov.limit
  const ready = kycOk && !full && !busy
  return (
    <div className="rounded-card border border-line bg-surface p-4" data-testid="portal-logins">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-heading"><KeyRound size={15} className="text-primary" /> Customer portal logins</h4>
        <span className="text-xs text-muted">{real} of {ov.limit}</span>
        {rows.length > 0 && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => { if (window.confirm('Close every portal login of this customer? The portal opens nothing for them from now on. Our records stay.')) void run(supabase.rpc('portal_staff_logins_close', { p_party: partyId }), 'Closed. The portal opens nothing for them any more.') }}>Close all logins</Button>}
      </div>
      {pass && (
        <div className="mt-3 rounded-btn border border-line bg-surface-2/60 p-3 text-[13px]" role="status" data-testid="temp-password">
          {pass.password ? <>
            <p>Send this to <b>{pass.who}</b>. It shows only once, and they must change it when they sign in.</p>
            <p className="mt-2 font-mono">{portalHost}<br />{pass.email}<br /><b>{pass.password}</b></p>
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={() => void navigator.clipboard.writeText(`${shortName(company)} customer portal\nOpen: https://${portalHost}\nEmail: ${pass.email}\nTemporary password: ${pass.password}\nYou will be asked to set your own password.`).then(() => toastOk('Copied.'), () => toastError('Copy did not work. Select the text and copy it.'))}>Copy to send</Button>
              <Button size="sm" variant="ghost" onClick={() => setPass(null)}>Done</Button>
            </div>
          </> : <p>{pass.who} already had a login with this email, so they use the same password as before.</p>}
        </div>
      )}
      <ul className="mt-3 space-y-1.5">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/40 px-3 py-2 text-xs">
            <span className="font-medium text-heading">{r.name ?? '—'}</span>
            <span className="text-muted">{r.email}</span>
            {r.is_test && <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-heading">Test</span>}
            <span className={old(r) ? 'font-medium text-warning' : 'text-muted'}>· {ov.must_change.includes(r.id) ? 'has not set a password yet' : `last sign-in ${when(r.last_sign_in_at)}`}{old(r) ? ' · unused for 90 days' : ''}</span>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <Select value={r.portal_role} onChange={(e) => void run(supabase.rpc('portal_staff_login_role', { p_account: r.id, p_role: e.target.value }), 'Role changed.')} aria-label={`Role of ${r.name ?? r.email}`}>
                {ROLES.map((o) => <option key={o.value} value={o.value}>{o.value}</option>)}
                {!ROLES.some((o) => o.value === r.portal_role) && <option value={r.portal_role}>{r.portal_role}</option>}
              </Select>
              <Button size="sm" variant="ghost" onClick={() => viewAs(r.id)}>View as</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void reset(r)}>New password</Button>
              <Button size="sm" variant="ghost" onClick={() => { if (window.confirm(`Take away ${r.name ?? r.email}'s portal access? It stops at once.`)) void run(supabase.rpc('portal_staff_login_remove', { p_account: r.id }), 'Portal access removed.') }}>Remove</Button>
            </span>
          </li>
        ))}
        {rows.length === 0 && <li className="text-xs text-muted">No portal logins yet.</li>}
        {ov.requests.map((q) => (
          <li key={q.id} className="flex flex-wrap items-center gap-2 rounded-btn border border-warning/40 px-3 py-2 text-xs">
            <span className="font-medium text-heading">{q.name}</span><span className="text-muted">{q.email} · {q.role} · asked by the customer on {when(q.at)}{q.approved ? ' · approved, login not made yet' : ''}</span>
            <span className="ml-auto flex gap-2"><Button size="sm" disabled={!ready} onClick={() => void add(q, q.approved ? undefined : q.id)}>{q.approved ? 'Add login' : 'Approve and add'}</Button>{!q.approved && <Button size="sm" variant="ghost" onClick={() => refuse(q.id, q.name)}>Refuse</Button>}</span>
          </li>
        ))}
      </ul>
      {!kycOk && <p className="mt-3 text-xs font-medium text-warning" data-testid="kyc-first">KYC first: a login can be added once it is complete. Missing: {ov.kyc_missing?.join(', ') || 'KYC papers'}.</p>}
      {kycOk && full && <p className="mt-3 text-xs text-muted">This customer has all {ov.limit} logins. <button type="button" className="font-medium text-link hover:underline" onClick={() => void run(supabase.rpc('portal_login_limit_raise', { p_party: partyId }), 'One more login allowed.')}>Allow one more</button></p>}
      {kycOk && !full && (
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <Field label="Name"><TextInput value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Person's name" /></Field>
          <Field label="Work email"><TextInput type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@company.com" /></Field>
          <Field label="Role"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map((o) => <option key={o.value} value={o.value}>{kinetic ? o.label.replace('HBL', 'BL') : o.label}</option>)}</Select></Field>
          <div className="flex items-end"><Button size="sm" disabled={!ready || f.name.trim().length < 2 || !f.email.includes('@')} onClick={() => void add(f)}>{busy ? 'Adding…' : 'Add login'}</Button></div>
        </div>
      )}
      {err && <p className="mt-2 text-xs text-danger" role="alert">{err}</p>}
      {ov.activity.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <button type="button" className="text-xs font-medium text-link hover:underline" aria-expanded={log} onClick={() => setLog((v) => !v)}>{log ? 'Hide activity' : `Activity (${ov.activity.length === 200 ? 'last 200' : ov.activity.length})`}</button>
          {log && <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto text-xs" data-testid="portal-activity">{ov.activity.map((a, i) => <li key={i}><span className="text-muted">{fmtDateTime(a.at)}</span> · {a.who} · {a.action}{a.ref ? <> · <span className="font-mono">{a.ref}</span></> : null}</li>)}</ul>}
        </div>
      )}
    </div>
  )
}
