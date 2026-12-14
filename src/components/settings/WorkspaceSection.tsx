import { useEffect, useState } from 'react'
import { Building2 } from 'lucide-react'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useUiStore } from '../../store/useUiStore'
import { useRksLook } from '../../lib/company'

const inputCls =
  'w-full rounded-input border border-[#E5E7EB] dark:border-line bg-surface px-3.5 py-2.5 text-sm text-heading placeholder:text-muted focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

/**
 * Workspace (Admin), in Users & Roles since 7 Dec (Phase 27). It reads and saves the ACTIVE company's own row in company_settings,
 * so at RKS it shows RKS Global Logistics and never touches Kinetic (the old card kept a browser-only "Kinetic Line" profile).
 */
export function WorkspaceSection() {
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const { accountCount, fetchAccountCount } = useAuthStore()
  const { celebrationsEnabled, setCelebrationsEnabled } = useUiStore()
  const [form, setForm] = useState({ legal_name: '', gstin: '', registered_office: '' })
  const [rowId, setRowId] = useState<string | null>(null)
  const [msg, setMsg] = useState('')

  useEffect(() => { fetchAccountCount() }, [fetchAccountCount])
  useEffect(() => {
    if (!companyId) return
    let live = true
    void supabase.from('company_settings').select('id, legal_name, gstin, registered_office').eq('tenant_id', companyId).maybeSingle().then(({ data }) => {
      if (!live) return
      const r = data as { id: string; legal_name: string | null; gstin: string | null; registered_office: string | null } | null
      setRowId(r?.id ?? null)
      setForm({ legal_name: r?.legal_name || companyName, gstin: r?.gstin ?? '', registered_office: r?.registered_office ?? '' })
    })
    return () => { live = false }
  }, [companyId, companyName])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rowId) { setMsg('This company has no settings row yet. Set it up in Master Data > Company settings.'); return }
    const { error } = await supabase.from('company_settings').update({ legal_name: form.legal_name.trim() || null, gstin: form.gstin.trim() || null, registered_office: form.registered_office.trim() || null }).eq('id', rowId).eq('tenant_id', companyId ?? '')
    setMsg(error ? error.message : `Saved for ${companyName}.`)
  }

  // Siddharth 168-183 (Security texts): the sign-up guard allows 30 accounts across all companies together (SQL 0154/0182), not 10.
  // RKS shows the true cap; Kinetic and Fedrex keep their text as it was.
  const rks = useRksLook()
  const cap = rks ? 30 : 10
  const limitPct = accountCount != null ? Math.min(100, (accountCount / cap) * 100) : 0
  const nearLimit = accountCount != null && accountCount >= cap - 2

  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><Building2 size={16} className="text-primary" />Workspace: {companyName}</span>} />
      <div className="px-5 pb-5">
        <div className="mb-5">
          <p className="text-xs font-medium text-body">Account usage</p>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-surface-2">
            <div className={`h-full rounded-full ${nearLimit ? 'bg-accent-coral' : 'bg-primary'}`} style={{ width: `${limitPct}%` }} />
          </div>
          <p className={`mt-1.5 text-xs ${nearLimit ? 'text-accent-coral' : 'text-muted'}`}>
            {accountCount != null ? (rks ? `${accountCount} sign-in accounts made in this company. Users & Roles also lists people from the other companies who work here. New sign-ups stop at 30 accounts, counting every company together` : `${accountCount} of 10 accounts used`) : 'Loading…'}{nearLimit && (rks ? ': close to the limit.' : ' — approaching the workspace limit.')}
          </p>
        </div>
        <form onSubmit={(e) => void save(e)} className="space-y-3">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-xs font-medium text-body">Organization name<input className={`${inputCls} mt-1.5`} value={form.legal_name} onChange={(e) => setForm((f) => ({ ...f, legal_name: e.target.value }))} /></label>
            <label className="block text-xs font-medium text-body">GSTIN<input className={`${inputCls} mt-1.5`} value={form.gstin} onChange={(e) => setForm((f) => ({ ...f, gstin: e.target.value.toUpperCase() }))} placeholder="e.g. 27AAAAA0000A1Z5" /></label>
            <label className="block text-xs font-medium text-body sm:col-span-2">Registered address<input className={`${inputCls} mt-1.5`} value={form.registered_office} onChange={(e) => setForm((f) => ({ ...f, registered_office: e.target.value }))} /></label>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <Button type="submit">Save organization profile</Button>
            {msg && <p className="text-xs text-primary">{msg}</p>}
          </div>
        </form>
        <label className="mt-5 flex cursor-pointer items-center justify-between gap-3 border-t border-line pt-4">
          <div>
            <p className="text-xs font-medium text-body">Celebrations</p>
            <p className="text-[11px] text-muted">Play a one-time confetti celebration when a booking finishes its final lifecycle step.</p>
          </div>
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={celebrationsEnabled} onChange={(e) => setCelebrationsEnabled(e.target.checked)} />
        </label>
        <p className="mt-4 text-xs text-muted">Logos, addresses on documents and bank details are in Master Data &gt; Company settings.</p>
      </div>
    </Card>
  )
}
