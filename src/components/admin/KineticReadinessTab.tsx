import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadAdminIdentity } from '../../lib/identity'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Pill } from '../ui/Pill'
import { GoLiveActions } from './ReadinessTab'

/** K7: go-live readiness for Kinetic. Read only: every row is counted from the live tables, nothing is ticked by hand and nothing here changes or deletes data. */
interface Row { key: string; label: string; detail: string; ok: boolean; blocking: boolean; link: string }

const count = async (q: PromiseLike<{ count: number | null; error: { message: string } | null }>) => {
  const r = await q
  if (r.error) throw new Error(r.error.message)
  return r.count ?? 0
}

export function KineticReadinessTab() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [at, setAt] = useState<Date | null>(null)
  const [err, setErr] = useState('')
  const run = useCallback(async () => {
    try {
      const head = { count: 'exact' as const, head: true }
      const [tb, ti, tp, ta, adm, adm2, noRole, noGst, noBank, late, ff] = await Promise.all([
        count(supabase.from('bookings').select('id', head).eq('is_test', true)),
        count(supabase.from('invoices').select('id', head).eq('is_test', true)),
        count(supabase.from('parties').select('id', head).eq('is_test', true)),
        count(supabase.from('agents').select('id', head).eq('is_test', true)),
        count(supabase.from('profiles').select('id', head).eq('role', 'admin').neq('status', 'Suspended')),
        count(supabase.from('profiles').select('id', head).eq('role', 'admin').neq('status', 'Suspended').eq('mfa_enabled', true)),
        count(supabase.from('profiles').select('id', head).is('role', null).eq('status', 'Active')),
        count(supabase.from('parties').select('id', head).contains('roles', ['customer']).eq('country', 'India').is('merged_into', null).eq('is_test', false).or('gstin.is.null,gstin.eq.')),
        loadAdminIdentity().then((i) => (i.bank_account ? 0 : 1)),
        count(supabase.from('approvals').select('id', head).eq('status', 'Pending').lt('requested_at', new Date(Date.now() - 3 * 86_400_000).toISOString())),
        count(supabase.from('ff_shipments').select('id', head).eq('is_test', true)),
      ])
      const { data: cs } = await supabase.from('company_settings').select('gstin, pan, legal_name').limit(1).maybeSingle()
      const ident = await loadAdminIdentity()
      const c = { ...((cs ?? {}) as { gstin?: string; pan?: string }), lut_number: ident.lut_number ?? undefined, bank_account: ident.bank_account ?? undefined }
      const miss = [!c.gstin && 'GSTIN', !c.pan && 'PAN', !c.lut_number && 'LUT number', !c.bank_account && 'bank account'].filter(Boolean)
      setRows([
        { key: 'test', label: 'Test data', detail: `${tb} test bookings, ${ff} test Freight FWD shipments, ${ti} invoices, ${tp} parties, ${ta} agents`, ok: tb + ti + tp + ta + ff === 0, blocking: true, link: '/nvocc' },
        { key: 'company', label: 'Company details on invoices', detail: miss.length ? `Missing in Company settings: ${miss.join(', ')}` : 'GSTIN, PAN, LUT number and bank account are filled', ok: miss.length === 0 && noBank === 0, blocking: true, link: '/settings' },
        { key: '2fa', label: 'Two-step login for Admins', detail: `${adm2} of ${adm} Admin logins have it on`, ok: adm > 0 && adm2 === adm, blocking: false, link: '/admin/users' },
        { key: 'roles', label: 'Every active login has a role', detail: `${noRole} active logins without a role`, ok: noRole === 0, blocking: true, link: '/admin/users' },
        { key: 'gst', label: 'Indian customers have a GSTIN', detail: `${noGst} Indian customers without a GSTIN`, ok: noGst === 0, blocking: false, link: '/customers' },
        { key: 'approvals', label: 'No approval waiting over 3 days', detail: `${late} requests have waited more than 3 days`, ok: late === 0, blocking: false, link: '/approvals?over3=1' },
      ])
      setErr(''); setAt(new Date())
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not check') }
  }, [])
  useEffect(() => { void run() }, [run])
  const blocking = rows?.filter((r) => r.blocking) ?? []
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-heading">{rows ? `${blocking.filter((r) => r.ok).length} of ${blocking.length} required checks green` : 'Checking…'}{at ? <span className="ml-2 text-xs font-normal text-muted">Last checked {at.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST</span> : null}</p>
          <Button size="sm" variant="secondary" onClick={() => void run()}>Check again</Button>
        </div>
        <p className="text-xs text-muted">The checks are read only. The go-live tools below run on Kinetic rows only and ask for the code KL.</p>
        {err && <p className="text-xs text-er">{err}</p>}
        <div className="divide-y divide-line">
          {(rows ?? []).map((r) => (
            <div key={r.key} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1"><p className="text-sm font-medium text-heading">{r.label}{!r.blocking && <span className="ml-1 text-[11px] font-normal text-muted">(not blocking)</span>}</p><p className="text-xs text-muted">{r.detail}</p></div>
              <div className="flex items-center gap-2"><Pill tone={r.ok ? 'ok' : 'er'}>{r.ok ? 'Green' : 'Not ready'}</Pill>{!r.ok && <Link to={r.link} className="text-xs font-medium text-link hover:underline">Fix →</Link>}</div>
            </div>
          ))}
        </div>
      </Card>
      <GoLiveActions code="KL" onDone={() => void run()} />
    </div>
  )
}
