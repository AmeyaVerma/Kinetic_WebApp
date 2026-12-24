import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDateTime } from '../../lib/dates'
import { Loading } from '../ui/Loading'
import { LOCK_OUT } from './MaintenanceCard'
import { PortalTermsEditor } from './PortalTermsEditor'
import { ROLE_CHOICES } from './RksEmployees'
import { useKycPendingStaff } from '../../lib/staffKyc'

/** RKS: add member, require-KYC switch, maintenance mode, KYC waiting and portal terms. Admin only. 7 Dec (Phase 30): the wide per-person tick grid
 *  is gone; each employee's access is on their own page (RksEmployees). */
interface Waiting { user_id: string; name: string; email: string; pan: string | null; aadhaar_last4: string | null; submitted_at: string; files: { slot: string; version: number; file_name: string; path: string }[] }
const SLOT_NAME: Record<string, string> = { ID_PROOF: 'ID proof', OFFER_LETTER: 'Signed offer letter', PAN: 'PAN card', AADHAAR: 'Aadhaar card', PHOTO: 'Photo', ADDRESS: 'Address proof', CHEQUE: 'Cancelled cheque', RELIEVING: 'Relieving letter' }

/** 20 Dec (page plan): RKS's HR passes noMaintenance, since the maintenance switch moved to Settings > Company. */
export function AccessTab({ noMaintenance = false }: { noMaintenance?: boolean } = {}) {
  // sweep 29: the company you are in, not always RKS
  const companyName = useAuthStore((st) => st.companies.find((c) => c.id === st.activeCompanyId)?.name) ?? 'RKS Global Logistics'
  const kycPending = useKycPendingStaff() // Siddharth 35: who has not uploaded yet (they keep working; the warning icon reminds them daily)
  const [loaded, setLoaded] = useState(false)
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null)
  const [requireKyc, setRequireKyc] = useState<boolean | null>(null)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', role: 'staff' })
  const [sending, setSending] = useState(false)
  const [maint, setMaint] = useState<{ on: boolean; message: string; ends: string } | null>(null)

  const load = useCallback(async () => {
    const [{ data: w, error }, { data: rk }] = await Promise.all([supabase.rpc('kyc_waiting'), supabase.rpc('require_employee_kyc')])
    setRequireKyc(!!rk)
    const { data: ms } = await supabase.rpc('maintenance_status')
    const m0 = (ms as { maintenance_on: boolean; message: string | null; ends_at: string | null }[] | null)?.[0]
    setMaint({ on: !!m0?.maintenance_on, message: m0?.message ?? '', ends: m0?.ends_at ? new Date(new Date(m0.ends_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '' })
    setLoaded(true)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setWaiting((w as Waiting[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  const call = async (fn: string, args: Record<string, unknown>, ok: string) => {
    const { error } = await supabase.rpc(fn, args)
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: ok })
    if (!error) await load()
    return !error
  }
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
    setAdding(false); setForm({ name: '', email: '', role: 'staff' }); await load()
  }
  const view = async (path: string) => { const { data } = await supabase.storage.from('kyc-files').createSignedUrl(path, 120); if (data) window.open(data.signedUrl, '_blank') }

  if (!loaded) return <Loading />
  return (
    <div className="space-y-5">
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}

      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm font-semibold text-heading">Add member</p><p className="text-xs text-muted">{companyName}. An email invite is sent and the person sets their own password; there is no password field here.</p></div>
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
            onChange={(e) => void call('set_require_employee_kyc', { p: e.target.checked }, e.target.checked ? 'New members (except Admins) must now complete KYC before they get access.' : 'KYC is off: a new member is Active at once and is reminded to upload their KYC.')} />
          Require employee KYC <span className="text-xs text-muted">(off, the usual choice: a new member works straight away and a banner and a daily reminder ask for their KYC until it is uploaded; on: they see only the KYC screen until an Admin approves)</span>
        </label>
      </Card>

      {maint && !noMaintenance && (
        <Card className="space-y-3 p-5">
          <div><p className="text-sm font-semibold text-heading">Maintenance mode {maint.on && <span className="ml-2 rounded-full bg-was px-2 py-0.5 text-[10px] font-bold text-wa">ON</span>}</p><p className="text-xs text-muted">When on, everyone except Admins sees the planned-upgrade page (open pages switch within 30 seconds). Admins keep working. Turning it off brings everyone back by itself.</p></div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs text-muted sm:col-span-2">Message<TextInput className="mt-1" placeholder="New features are going in." value={maint.message} onChange={(e) => setMaint({ ...maint, message: e.target.value })} /></label>
            <label className="text-xs text-muted">Expected back at<input type="datetime-local" className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" value={maint.ends} onChange={(e) => setMaint({ ...maint, ends: e.target.value })} /></label>
          </div>
          <Button size="sm" variant={maint.on ? 'secondary' : 'primary'} onClick={() => { if (maint.on || window.confirm(LOCK_OUT)) void call('set_maintenance', { p_on: !maint.on, p_message: maint.message, p_ends_at: maint.ends ? new Date(maint.ends).toISOString() : null }, maint.on ? 'Maintenance mode is off.' : 'Maintenance mode is on. Non-Admins see the upgrade page.') }}>{maint.on ? 'Turn off' : 'Turn on'}</Button>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="border-b border-line px-5 py-3"><p className="text-sm font-semibold text-heading">KYC not uploaded yet ({kycPending.length})</p><p className="text-xs text-muted">Staff who still have to upload their KYC. They can keep working; a banner and a daily reminder in their warning icon ask them until it is uploaded.</p></div>
        {kycPending.length === 0 ? <p className="px-5 py-4 text-sm text-muted">Everyone has uploaded.</p> : (
          <ul className="divide-y divide-line">{kycPending.map((p) => <li key={p.user_id} className="flex items-center justify-between gap-3 px-5 py-2 text-sm"><span className="text-heading">{p.name}</span><span className={p.status === 'Rejected' ? 'text-danger' : 'text-muted'}>{p.status === 'Rejected' ? 'Returned, waiting for new documents' : 'Not uploaded'}</span></li>)}</ul>
        )}
      </Card>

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
              <div className="mt-3 flex gap-2"><Button size="sm" disabled={!w.pan || !w.aadhaar_last4 || !w.files.some((f) => f.slot === 'PAN') || !w.files.some((f) => f.slot === 'AADHAAR')} title="PAN (number and card) and Aadhaar (number and card) are both required" onClick={() => void call('kyc_decide', { p_user: w.user_id, p_approve: true, p_reason: null }, 'Approved. The person is Active with their ticked tabs.')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => setRejecting({ id: w.user_id, reason: '' })}>Reject…</Button></div>
            )}
          </div>
        ))}
      </Card>

      <PortalTermsEditor />

      <p className="text-xs text-muted">Each person's profile, KYC, access (View and Edit per module) and status are on their own page: open them from the Users tab.</p>
    </div>
  )
}
