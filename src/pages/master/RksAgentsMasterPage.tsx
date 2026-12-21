import { Fragment, useCallback, useEffect, useState } from 'react'
import { MasterExtras, AGENT_EXTRAS } from '../../components/masters/MasterExtras'
import { MasterDeleteButton } from '../../components/masters/MasterDeleteButton'
import { ArrowLeft, Plus } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { TextInput } from '../../components/ui/Field'
import { CountrySelect } from '../../components/ui/GeoPicker'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { agentStatus, type AgentRow } from '../../lib/agents'
import { EmptyState } from '../../components/ui/EmptyState'
import { useCompanyShortName } from '../../lib/company'
import { BackLink } from '../../components/ui/BackLink'

const TONE = { Active: 'success', 'Needs review': 'attention', Inactive: 'neutral' } as const

/**
 * Master Data > Agents for RKS: the company's own agent list. An Admin adds directly; anyone else's add goes to Approvals
 * (the master-change rule) and the agent joins the list once approved. Details, contacts and documents are kept on the Agents page.
 */
export function RksAgentsMasterPage() {
  const companyShort = useCompanyShortName()
  const user = useCurrentUser()
  const isAdmin = user?.role === 'admin'
  const [rows, setRows] = useState<AgentRow[]>([])
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [form, setForm] = useState({ name: '', code: '', country: '' })
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('agents').select('id, tenant_id, code, name, country, status, review_status, created_at').order('name').limit(2000)
    setRows((data as AgentRow[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  const add = async () => {
    if (!form.name.trim()) { setMsg('An agent needs a name.'); return }
    const tenant = useAuthStore.getState().activeCompanyId
    const { data, error } = await supabase.from('agents').insert({
      tenant_id: tenant, name: form.name.trim(), code: form.code.trim() || null, country: form.country.trim() || null, status: 'Active', review_status: 'Needs review',
    }).select()
    if (error) { setMsg(error.code === '23505' ? 'That agent is already in the master.' : error.message); return }
    setMsg(data && data.length > 0 ? 'Added. It is marked Needs review until an Admin has checked its details.' : 'Sent to Approvals; it joins the list once approved.')
    setForm({ name: '', code: '', country: '' }); setAdding(false)
    await load()
  }
  const shown = rows.filter((r) => !query.trim() || `${r.name} ${r.code ?? ''} ${r.country ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className="space-y-5">
      <div>
        <BackLink to="/master" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Master Data</BackLink>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Agents ({rows.length})</h1>
            <p className="mt-1 text-sm text-muted">{companyShort}'s agents. Open the Agents page for an agent's bookings, contacts, documents and invoices.</p>
          </div>
          <Button onClick={() => setAdding((v) => !v)}><Plus size={15} /> Add agent</Button>
        </div>
      </div>
      {adding && (
        <Card className="space-y-3 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs text-muted">Agent name *<TextInput className="mt-1" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></label>
            <label className="text-xs text-muted">Short code<TextInput className="mt-1" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} /></label>
            <label className="text-xs text-muted">Country<CountrySelect className="mt-1" value={form.country} onChange={(v) => setForm((f) => ({ ...f, country: v }))} /></label>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => void add()}>{isAdmin ? 'Save to master' : 'Send for approval'}</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
        </Card>
      )}
      {msg && <p className="text-xs text-muted">{msg}</p>}
      <Card className="overflow-hidden">
        <div className="border-b border-line px-4 py-3"><TextInput placeholder="Search an agent, code or country" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-3 font-medium">Agent</th><th className="px-3 py-3 font-medium">Code</th><th className="px-3 py-3 font-medium">Country</th><th className="px-5 py-3 font-medium">Status</th><th className="px-3 py-3" /></tr></thead>
          <tbody>
            {shown.map((r) => (<Fragment key={r.id}>
              <tr className="border-b border-line last:border-0">
                <td className="px-5 py-3 font-medium text-heading"><button type="button" className="text-left hover:underline" onClick={() => setOpen(open === r.id ? null : r.id)}>{r.name}</button></td>
                <td className="px-3 py-3 font-mono text-xs text-muted">{r.code ?? '—'}</td>
                <td className="px-3 py-3 text-xs text-muted">{r.country ?? '—'}</td>
                <td className="px-5 py-3"><Badge tone={TONE[agentStatus(r)]} label={agentStatus(r)} /></td>
                <td className="px-3 py-3 text-right"><MasterDeleteButton table="agents" id={r.id} name={r.name} onDone={() => void load()} /></td>
              </tr>
              {open === r.id && <tr className="border-b border-line bg-surface-2/40"><td colSpan={5} className="px-5 py-3"><MasterExtras table="agents" id={r.id} fields={AGENT_EXTRAS} canEdit={isAdmin} /></td></tr>}
            </Fragment>))}
            {shown.length === 0 && <tr><td colSpan={5}><EmptyState title={rows.length === 0 ? 'No agents yet' : 'No agent matches'} hint={rows.length === 0 ? 'Use Add agent to create the first one.' : 'Clear the search to see every agent.'} /></td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  )
}
