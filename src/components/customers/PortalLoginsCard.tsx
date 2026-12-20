import { useCallback, useEffect, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { toastError, toastOk } from '../ui/Toast'
import { Loading } from '../ui/Loading'

/**
 * Features 19 Dec 2026, section 4: staff add a customer portal login from the party page (SQL 1620, edge function
 * portal-login-create). Nothing is mailed from here: the invite waits in the outbox while ERP mail is off, and the
 * customer sets a password with "Forgot password" on rks.shippingdesk.in. Only an Admin (or staff with the customer
 * portal tick) sees the list; for anyone else the database answers nothing and the card says so.
 */
interface LoginRow {
  id: string; name: string | null; email: string | null; portal_role: string; created_at: string; created_by: string | null
  last_sign_in_at: string | null; invite_status: string | null; is_test: boolean
}
const ROLES = [
  { value: 'Admin', label: 'Admin: everything, and approves HBL drafts' },
  { value: 'Operations', label: 'Operations: shipments, documents, HBL drafts, requests' },
  { value: 'Accounts', label: 'Accounts: invoices, payments, statement' },
  { value: 'Viewer', label: 'Viewer: read only' },
]
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never')

export function PortalLoginsCard({ partyId, portalHost = 'rks.shippingdesk.in' }: { partyId: string; portalHost?: string }) {
  const [rows, setRows] = useState<LoginRow[] | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('Admin')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // Stability check 20 Dec: until SQL 1620 is run on a database the list function is not there, so the card hides itself
  // instead of showing an empty list and an Add button that would fail. Any other error is shown with a retry, not as "no logins".
  const [state, setState] = useState<'ok' | 'missing' | 'error'>('ok')
  const [loadErr, setLoadErr] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('portal_staff_logins', { p_party: partyId })
    if (error) {
      const missing = error.code === 'PGRST202' || error.code === '42883'
      setState(missing ? 'missing' : 'error'); setLoadErr(error.message); setRows([])
      return
    }
    setState('ok'); setLoadErr(''); setRows((data ?? []) as LoginRow[])
  }, [partyId])
  useEffect(() => { void load() }, [load])

  const add = async () => {
    setErr(''); setBusy(true)
    const { data, error } = await supabase.functions.invoke('portal-login-create', { body: { party_id: partyId, name: name.trim(), email: email.trim(), role } })
    setBusy(false)
    const msg = (data as { error?: string; message?: string } | null)
    if (error || msg?.error) {
      // supabase-js puts the function's own words in the response body
      let text = msg?.error ?? ''
      if (!text && error && 'context' in error) { try { text = (await (error as { context: Response }).context.json()).error ?? '' } catch { /* keep the plain message */ } }
      setErr(text || error?.message || 'Could not add the login.')
      return
    }
    toastOk(msg?.message ?? 'Login added.')
    setName(''); setEmail(''); setRole('Admin')
    void load()
  }
  const changeRole = async (id: string, r: string) => {
    const { error } = await supabase.rpc('portal_staff_login_role', { p_account: id, p_role: r })
    if (error) toastError(error.message); else { toastOk('Role changed.'); void load() }
  }
  const remove = async (row: LoginRow) => {
    if (!window.confirm(`Take away ${row.name ?? row.email}'s portal access? They will no longer be able to sign in at ${portalHost}.`)) return
    const { error } = await supabase.rpc('portal_staff_login_remove', { p_account: row.id })
    if (error) toastError(error.message); else { toastOk('Portal access removed.'); void load() }
  }

  if (state === 'missing') return null
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <h4 className="flex items-center gap-2 text-sm font-semibold text-heading"><KeyRound size={15} className="text-primary" /> Customer portal logins</h4>
      <p className="mt-1 text-xs text-muted">
        People at this customer who sign in at <span className="font-mono">{portalHost}</span>. They see only this customer&apos;s shipments,
        documents, invoices and statement, never buy, profit or rebate. No mail goes out from here while ERP mail is off: tell them to open
        {' '}<span className="font-mono">{portalHost}</span> and use Forgot password to set their password.
      </p>
      {state === 'error' ? (
        <p className="mt-3 text-xs text-danger">
          Could not load the portal logins: {loadErr}{' '}
          <button type="button" className="underline" onClick={() => { setRows(null); void load() }}>Try again</button>
        </p>
      ) : !rows ? <Loading /> : (
        <>
          <ul className="mt-3 space-y-1.5">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/40 px-3 py-2 text-xs">
                <span className="font-medium text-heading">{r.name ?? '—'}</span>
                <span className="text-muted">{r.email}</span>
                {r.is_test && <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[10px] font-semibold text-heading">Test</span>}
                <span className="text-muted">· last sign-in {when(r.last_sign_in_at)}{r.invite_status === 'Queued' ? ' · invite mail queued' : ''}</span>
                <span className="ml-auto flex items-center gap-2">
                  <Select value={r.portal_role} onChange={(e) => void changeRole(r.id, e.target.value)} aria-label={`Role of ${r.name ?? r.email}`}>
                    {ROLES.map((o) => <option key={o.value} value={o.value}>{o.value}</option>)}
                    {!ROLES.some((o) => o.value === r.portal_role) && <option value={r.portal_role}>{r.portal_role}</option>}
                  </Select>
                  <Button size="sm" variant="ghost" onClick={() => void remove(r)}>Remove</Button>
                </span>
              </li>
            ))}
            {rows.length === 0 && <li className="text-xs text-muted">No portal logins yet. Only an Admin can add or see them.</li>}
          </ul>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <Field label="Name"><TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Person's name" /></Field>
            <Field label="Work email"><TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" /></Field>
            <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select></Field>
            <div className="flex items-end"><Button size="sm" disabled={busy || name.trim().length < 2 || !email.includes('@')} onClick={() => void add()}>{busy ? 'Adding…' : 'Add portal login'}</Button></div>
          </div>
          {err && <p className="mt-2 text-xs text-danger" role="alert">{err}</p>}
        </>
      )}
    </div>
  )
}
