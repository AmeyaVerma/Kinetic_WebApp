import { useCallback, useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'

/** F142: asked before anyone is locked out, on both cards that carry the switch. */
export const LOCK_OUT = 'Are you sure? Every staff member is locked out until you turn this off. Admins keep working.'

/** KP2: the maintenance-mode switch (same rules as RKS's, set_maintenance) for a company whose Settings page carries it. Admin only; the server checks. */
export function MaintenanceCard() {
  const [maint, setMaint] = useState<{ on: boolean; message: string; ends: string } | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('maintenance_status')
    const m0 = (data as { maintenance_on: boolean; message: string | null; ends_at: string | null }[] | null)?.[0]
    setMaint({ on: !!m0?.maintenance_on, message: m0?.message ?? '', ends: m0?.ends_at ? new Date(new Date(m0.ends_at).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '' })
  }, [])
  useEffect(() => { void load() }, [load])
  if (!maint) return null
  const toggle = async () => {
    if (!maint.on && !window.confirm(LOCK_OUT)) return
    const { error } = await supabase.rpc('set_maintenance', { p_on: !maint.on, p_message: maint.message, p_ends_at: maint.ends ? new Date(maint.ends).toISOString() : null })
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: maint.on ? 'Maintenance mode is off.' : 'Maintenance mode is on. Non-Admins see the upgrade page.' })
    await load()
  }
  return (
    <Card className="space-y-3 p-5">
      <div>
        <p className="text-sm font-semibold text-heading">Maintenance mode {maint.on && <span className="ml-2 rounded-full bg-was px-2 py-0.5 text-[10px] font-bold text-wa">ON</span>}</p>
        <p className="text-xs text-muted">When on, everyone except Admins sees the planned-upgrade page (open pages switch within 30 seconds). Admins keep working. Turning it off brings everyone back by itself.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-xs text-muted sm:col-span-2">Message<TextInput className="mt-1" placeholder="New features are going in." value={maint.message} onChange={(e) => setMaint({ ...maint, message: e.target.value })} /></label>
        <label className="text-xs text-muted">Expected back at<input type="datetime-local" className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm" value={maint.ends} onChange={(e) => setMaint({ ...maint, ends: e.target.value })} /></label>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
      <Button size="sm" variant={maint.on ? 'secondary' : 'primary'} onClick={() => void toggle()}>{maint.on ? 'Turn off' : 'Turn on'}</Button>
    </Card>
  )
}
