import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { disablePush, enablePush, isIos, isStandalone, pushEnabledHere, pushSupported } from '../../lib/push'
import { fmtDateTime } from '../../lib/dates'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useCompanyKind, useCompanyShortName } from '../../lib/company'

interface Dev { id: string; user_id: string; label: string | null; created_at: string; last_used_at: string | null }

/** "Phone notifications on this device" (RKS). The browser asks for permission only when the box is ticked. Also lists this person's devices and, for an Admin, the on/off switch of the open company (SQL 3631). */
export function PhoneNotifications() {
  const me = useCurrentUser()
  const isAdmin = String(me?.role) === 'admin'
  const [here, setHere] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [devs, setDevs] = useState<Dev[]>([])
  const [sw, setSw] = useState<{ on: boolean; test_only: boolean; approvals_only?: boolean } | null>(null)
  const company = useAuthStore((s) => s.activeCompanyId), kinetic = useCompanyKind() === 'kinetic', fedrex = useCompanyKind() === 'fedrex', short = useCompanyShortName()
  const needsHome = isIos() && !isStandalone()

  const load = async () => {
    setHere(await pushEnabledHere())
    const { data } = await supabase.from('push_subscriptions').select('id, user_id, label, created_at, last_used_at').order('created_at', { ascending: false })
    setDevs(((data as Dev[]) ?? []).filter((d) => d.user_id === me?.id))
    const { data: s } = await supabase.from('security_settings').select('value').eq('key', `phone_notifications:${company}`).maybeSingle()
    setSw((s?.value as { on: boolean; test_only: boolean; approvals_only?: boolean } | undefined) ?? { on: false, test_only: true })
  }
  useEffect(() => { void load() }, [me?.id, company]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = async (on: boolean) => {
    setBusy(true); setMsg('')
    if (on) { const err = await enablePush(); if (err) setMsg(err) } else await disablePush()
    await load(); setBusy(false)
  }
  const setSwitch = async (on: boolean, testOnly: boolean, approvalsOnly?: boolean) => {
    setMsg('')
    const { error } = await supabase.rpc('set_phone_notifications', { p_on: on, p_test_only: testOnly, ...(approvalsOnly === undefined ? {} : { p_approvals_only: approvalsOnly }) })
    if (error) setMsg(error.message); else setSw({ on, test_only: testOnly, approvals_only: approvalsOnly ?? sw?.approvals_only })
  }

  return (
    <div className="mt-4 border-t border-line pt-3">
      <label className="flex items-start gap-2 text-[13px] text-heading">
        <input type="checkbox" className="mt-0.5 accent-primary" checked={here} disabled={busy || !pushSupported() && !needsHome} onChange={(e) => void toggle(e.target.checked)} aria-label="Phone notifications on this device" />
        <span>Phone notifications on this device<span className="block text-[11px] text-muted">{sw?.approvals_only ? `One alert only: ${kinetic ? 'a proforma, a House BL, a release or a Customs hold' : 'a proforma'} is waiting for your approval. It arrives even when the app is closed, and shows no amount or customer name.` : 'Approvals, mentions, tasks, shipment and money alerts arrive even when the app is closed. The text shows no amounts or customer names.'}</span></span>
      </label>
      {needsHome && <p className="mt-1 text-[11px] text-muted">On iPhone: tap Share, then Add to Home Screen, and open the app from there to turn this on.</p>}
      {!pushSupported() && !needsHome && <p className="mt-1 text-[11px] text-muted">This browser cannot show phone notifications.</p>}
      {sw && !sw.on && <p className="mt-1 text-[11px] text-muted">Sending is switched off by an Admin, so nothing will arrive yet.</p>}
      {sw?.on && sw.test_only && <p className="mt-1 text-[11px] text-muted">Sending is on for test users only for now.</p>}
      {msg && <p className="mt-1 text-[11px] text-accent-coral">{msg}</p>}
      {devs.length > 0 && (
        <ul className="mt-2 space-y-1 text-[11px] text-muted">
          {devs.map((d) => <li key={d.id}>{d.label ?? 'Device'} · added {fmtDateTime(d.created_at)}{d.last_used_at ? ` · last alert ${fmtDateTime(d.last_used_at)}` : ''}</li>)}
        </ul>
      )}
      {isAdmin && sw && (
        <div className="mt-3 space-y-1.5 rounded-btn bg-surface-2 p-2.5 text-[12px] text-heading">
          <p className="font-semibold">Admin: phone notifications for everyone{fedrex ? '' : ` at ${short}`}</p>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-primary" checked={sw.on} onChange={(e) => void setSwitch(e.target.checked, sw.test_only)} /> Sending is on</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-primary" checked={sw.test_only} disabled={!sw.on} onChange={(e) => void setSwitch(sw.on, e.target.checked)} /> Test users only (until you say go-live)</label>
          {sw.approvals_only !== undefined && <label className="flex items-center gap-2"><input type="checkbox" className="accent-primary" checked={!!sw.approvals_only} disabled={!sw.on} onChange={(e) => void setSwitch(sw.on, sw.test_only, e.target.checked)} /> {kinetic ? 'Only tell an approver what is waiting for approval' : 'Only tell an approver that a proforma is waiting'}</label>}
        </div>
      )}
    </div>
  )
}
