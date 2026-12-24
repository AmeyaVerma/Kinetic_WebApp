import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { deviceKey } from '../../lib/device'
import { fmtDateTime } from '../../lib/dates'
import { useCurrentUser } from '../../store/useAuthStore'

interface Dev { id: string; user_id: string; device_key: string; label: string | null; remembered: boolean; last_seen_at: string; expires_at: string | null }

/** Devices and sessions (spec A1, I13): your remembered devices, and for an Admin everyone's active sessions (seen in the last 8 hours). The Require OTP switch lives here too. */
export function DevicesSection() {
  const me = useCurrentUser()
  const isAdmin = String(me?.role) === 'admin'
  const [rows, setRows] = useState<Dev[] | null>(null)
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [otp, setOtp] = useState<boolean | null>(null)
  const [msg, setMsg] = useState('')
  const mine = deviceKey()

  const load = useCallback(async () => {
    const { data } = await supabase.from('user_devices').select('id, user_id, device_key, label, remembered, last_seen_at, expires_at').order('last_seen_at', { ascending: false }).limit(200)
    const list = (data as Dev[]) ?? []
    setRows(list)
    const ids = Array.from(new Set(list.map((d) => d.user_id)))
    if (isAdmin && ids.length) {
      const { data: ps } = await supabase.from('profiles').select('id, name, email').in('id', ids)
      setNames(new Map(((ps as { id: string; name: string | null; email: string }[]) ?? []).map((p) => [p.id, p.name || p.email])))
    }
    if (isAdmin) { const { data: o } = await supabase.rpc('otp_enabled'); setOtp(o === true) }
  }, [isAdmin])
  useEffect(() => { void load() }, [load])

  const toggleOtp = async (on: boolean) => {
    setMsg('')
    if (on && !window.confirm('Ask everyone in this company for an emailed code on a new device? Until the email sender works nobody can receive one, and people would be stuck at sign-in.')) return
    const { error } = await supabase.rpc('set_require_otp', { p_on: on })
    if (error) setMsg(error.message); else setOtp(on)
  }

  // G6: forget every device of yours not seen for 30 days (this device is never touched)
  const oldOwn = (rows ?? []).filter((d) => d.user_id === me?.id && d.device_key !== mine && Date.now() - new Date(d.last_seen_at).getTime() > 30 * 86400000)
  const forgetOld = async () => {
    if (!window.confirm(`Log out ${oldOwn.length} device(s) not used for 30 days? They will need to sign in again.`)) return
    setMsg('')
    const { error } = await supabase.from('user_devices').delete().in('id', oldOwn.map((d) => d.id))
    if (error) setMsg(error.message); else { setMsg(`${oldOwn.length} old device(s) logged out.`); await load() }
  }
  const ownRows = (rows ?? []).filter((d) => d.user_id === me?.id)
  const cutoff = Date.now() - 8 * 3600 * 1000
  const active = (rows ?? []).filter((d) => new Date(d.last_seen_at).getTime() > cutoff)
  return (
    <>
      <Card className="space-y-3 p-5">
        <h3 className="text-[15px] font-semibold">Your devices</h3>
        <p className="max-w-2xl text-xs text-muted">Devices you have signed in on. A sign-in lasts 15 days, or 30 for an Admin, then asks for your password again. “Log out and forget this device” in the top-right menu removes the one you are on.</p>
        {oldOwn.length > 0 && <div><Button size="sm" variant="secondary" onClick={() => void forgetOld()}>Log out {oldOwn.length} device(s) not used for 30 days</Button></div>}
        {msg && <p className="text-xs text-muted">{msg}</p>}
        {!rows ? <Loading rows={2} /> : ownRows.length === 0 ? <p className="text-xs text-muted">No remembered devices yet.</p> : (
          <ul className="divide-y divide-line text-sm">
            {ownRows.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="text-heading">{d.label ?? 'Device'}{d.device_key === mine && <span className="ml-2 rounded-badge bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">This device</span>}</span>
                <span className="text-xs text-muted">Last seen {fmtDateTime(d.last_seen_at)}{d.remembered && d.expires_at ? ` · remembered until ${fmtDateTime(d.expires_at)}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {isAdmin && (
        <Card className="space-y-3 p-5">
          <h3 className="text-[15px] font-semibold">Sign-in code (OTP) and active sessions</h3>
          <label className="flex items-start gap-2 text-sm text-heading">
            <input type="checkbox" className="mt-1 accent-primary" checked={otp === true} disabled={otp === null} onChange={(e) => void toggleOtp(e.target.checked)} />
            <span>Ask for a 6-digit email code at sign-in (new devices)<span className="block text-xs text-muted">For this company only. Keep it off until the email sender is set up, or nobody can receive their code.</span></span>
          </label>
          {msg && <p className="text-xs text-accent-coral">{msg}</p>}
          <p className="text-xs font-semibold text-heading">Active in the last 8 hours</p>
          {!rows ? <Loading rows={2} /> : active.length === 0 ? <p className="text-xs text-muted">Nobody active.</p> : (
            <ul className="divide-y divide-line text-sm">
              {active.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="text-heading">{names.get(d.user_id) ?? 'Someone'} <span className="text-xs text-muted">· {d.label ?? 'Device'}</span></span>
                  <span className="text-xs text-muted">Last seen {fmtDateTime(d.last_seen_at)}</span>
                </li>
              ))}
            </ul>
          )}
          <div><Button size="sm" variant="secondary" onClick={() => void load()}>Refresh</Button></div>
        </Card>
      )}
    </>
  )
}
