import { useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { MFA_REQUIRED_ROLES } from '../../lib/mfa'
import { ROLE_LABELS } from '../../lib/rbac'
import { useCompanyKind, useRksLook } from '../../lib/company'

const inputCls =
  'w-24 rounded-input border border-[#E5E7EB] dark:border-line bg-surface px-3 py-2 text-sm text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

const NUMBER_KEYS = [
  { key: 'lockout_max_failures', label: 'Wrong passwords before lock' },
  { key: 'lockout_window_minutes', label: 'Counted within (minutes)' },
  { key: 'lockout_minutes', label: 'Locked for (minutes)' },
] as const

/**
 * Admin-only: the lockout numbers (REQ-026) and the switch that makes two-factor
 * mandatory for the roles in MFA_REQUIRED_ROLES (REQ-019). The switch ships off:
 * turning it on sends anyone in those roles who has not enrolled to enrolment
 * and nothing else, so enrol the Admin, Finance and HR people first.
 */
export function SecurityPolicySection() {
  const [vals, setVals] = useState<Record<string, number>>({})
  const [mfa, setMfa] = useState(false)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  // Siddharth 168-183 (Security texts): on RKS say what is really true. These settings are one set for the whole app
  // (security_settings has no company column), and RKS has only Admin and Staff, so name just those two.
  const rks = useRksLook()
  const kind = useCompanyKind()

  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('security_settings').select('key, value')
      const next: Record<string, number> = {}
      for (const r of (data as { key: string; value: unknown }[] | null) ?? []) {
        if (r.key === 'mfa_enforced') setMfa(r.value === true)
        else next[r.key] = Number(r.value)
      }
      setVals(next)
    })()
  }, [])

  const save = async () => {
    setBusy(true)
    setMsg('')
    const rows = [
      ...NUMBER_KEYS.map((k) => ({ key: k.key, value: Math.max(1, Math.round(vals[k.key] || 1)) })),
      { key: 'mfa_enforced', value: mfa },
    ].map((r) => ({ ...r, updated_at: new Date().toISOString() }))
    const { error } = await supabase.from('security_settings').upsert(rows, { onConflict: 'key' })
    setBusy(false)
    setMsg(error ? error.message : 'Saved.')
  }

  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-card">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold text-heading">
        <Lock size={16} className="text-primary" /> Sign-in security policy
      </h2>
      <p className="mt-1 text-xs text-muted">{rks ? `Admin only. One setting for the whole app: it applies to everyone who signs in, in every company${kind === 'rks' ? ', not only RKS' : ''}.` : 'Admin only. Applies to everyone in the workspace.'}</p>
      <div className="mt-4 flex flex-wrap gap-5">
        {NUMBER_KEYS.map((k) => (
          <label key={k.key} className="text-xs font-medium text-body">
            {k.label}
            <input
              type="number"
              min={1}
              value={vals[k.key] ?? ''}
              onChange={(e) => setVals((v) => ({ ...v, [k.key]: Number(e.target.value) }))}
              className={`${inputCls} mt-1.5 block`}
            />
          </label>
        ))}
      </div>
      <label className="mt-5 flex items-start gap-2 text-xs text-body">
        <input type="checkbox" checked={mfa} onChange={(e) => setMfa(e.target.checked)} className="mt-0.5" />
        <span>
          <span className="font-medium">Require two-factor sign-in</span> for {rks ? 'every Admin and Staff member' : MFA_REQUIRED_ROLES.map((r) => ROLE_LABELS[r]).join(', ')}.
          Anyone in those roles without two-factor is sent to set it up and cannot reach anything else. Leave off until they have enrolled.
        </span>
      </label>
      <div className="mt-4 flex items-center gap-3">
        <Button type="button" onClick={save} disabled={busy} className="disabled:opacity-50">
          {busy ? 'Saving…' : 'Save policy'}
        </Button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    </div>
  )
}
