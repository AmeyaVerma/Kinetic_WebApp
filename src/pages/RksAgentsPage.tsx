import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { PageHeader } from '../components/ui/PageHeader'
import { Loading } from '../components/ui/Loading'
import { useAccess } from '../lib/access'
import { Card } from '../components/ui/Card'
import { Badge } from '../components/ui/Badge'
import { CsvButton } from '../components/ui/CsvButton'
import { TextInput, Select } from '../components/ui/Field'
import { RksAgentDetail } from '../components/agents/RksAgentDetail'
import { supabase } from '../lib/supabaseClient'
import { fmtDate } from '../lib/dates'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { AGENT_COLUMNS, agentStatus, financialYear, type AgentRow, type AgentStatus } from '../lib/agents'
import { EmptyState } from '../components/ui/EmptyState'
import { useCompanyShortName } from '../lib/company'
import { Pager, usePaging } from '../components/list/Pager'
import { ColumnChooser } from '../components/list/ColumnChooser'
import { useSavedColumns } from '../components/list/useSavedColumns'
import { Button } from '../components/ui/Button'
import { Plus } from 'lucide-react'
import { amountIn, useIsAdmin } from '../components/finance/shared'
import { AddCustomerAgentForm } from '../components/masters/AddCustomerAgentForm'

const TONE = { Active: 'success', 'Needs review': 'attention', Inactive: 'neutral' } as const
const PILLS: ('All' | AgentStatus)[] = ['All', 'Active', 'Needs review', 'Inactive']

/**
 * RKS Agents, laid out like Customers: a list you can search and filter, and the selected agent's detail opening below it.
 * Admin, Documentation and Operations see the agents; Finance sees only an agent's invoices and bills.
 */
export function RksAgentsPage() {
  const companyShort = useCompanyShortName()
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const access = useAccess()
  const allowed = access.can('agents.list.view') || access.can('agents.invoices.view')
  const financeView = !access.can('agents.list.view')
  const [agents, setAgents] = useState<AgentRow[] | null>(null)
  // B6: the counts come from one database function (rks_agent_booking_stats), not from a copy kept on this page
  const [soa, setSoa] = useState<Map<string, string>>(new Map()) // G5: latest SOA month and its status per agent
  const [stats, setStats] = useState<Map<string, { fy: number; total: number; last: string | null }>>(new Map())
  // Redesign 21: open bookings, main contact, KYC and (Admin only, cut in the function) the SOA balance, from rks_agent_list_stats (0633)
  const [ls, setLs] = useState<Map<string, { open: number; contact: string | null; email: string | null; kyc: boolean; soa: number | null }>>(new Map())
  const [q, setQ] = useState('')
  const [pill, setPill] = useState<'All' | AgentStatus>('All')
  const [country, setCountry] = useState('')
  const isAdmin = useIsAdmin()
  const [showTest, setShowTest] = useState(false)
  const [actMsg, setActMsg] = useState('')
  const [adding, setAdding] = useState(false)
  const canAdd = role === 'admin' || access.can('agents.add.use')
  const [selected, setSelected] = useState<string | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    const { data } = await supabase.from('agents').select(AGENT_COLUMNS).order('name').limit(2000)
    setAgents((data as AgentRow[]) ?? [])
    const sm = await supabase.from('soa_months').select('agent_id, month, status').order('month', { ascending: false }).limit(5000)
    const lm = new Map<string, string>()
    for (const r of (sm.data as { agent_id: string; month: string; status: string }[]) ?? []) if (!lm.has(r.agent_id)) lm.set(r.agent_id, `${String(r.month).slice(0, 7)}: ${r.status}`)
    setSoa(lm)
    const st = await supabase.rpc('rks_agent_booking_stats')
    setStats(new Map(((st.data as { agent_id: string; bookings_fy: number; bookings_total: number; last_booking: string | null }[]) ?? []).map((r) => [r.agent_id, { fy: r.bookings_fy, total: r.bookings_total, last: r.last_booking }])))
    const l2 = await supabase.rpc('rks_agent_list_stats')
    if (!l2.error) setLs(new Map(((l2.data as { agent_id: string; open_bookings: number; main_contact: string | null; main_contact_email: string | null; kyc_on_file: boolean; soa_balance: number | null }[]) ?? []).map((r) => [r.agent_id, { open: r.open_bookings, contact: r.main_contact, email: r.main_contact_email, kyc: r.kyc_on_file, soa: r.soa_balance === null ? null : Number(r.soa_balance) }])))
  }, [financeView])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (selected && detailRef.current) detailRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [selected])

  const fy = financialYear()
  const perAgent = stats

  // F5 (K15): test agents are flagged, not deleted, and stay out of the default view; the country filter lists real countries only.
  // 114: only an Admin can bring test agents into the list; staff never see them or the switch
  const rows = (agents ?? []).filter((a) => (isAdmin && showTest) || !a.is_test)
  const countries = [...new Set(rows.filter((a) => !a.is_test).map((a) => a.country).filter((c) => !!c && !/^test/i.test(c as string)) as string[])].sort()
  const counts: Record<string, number> = { All: rows.length, Active: 0, 'Needs review': 0, Inactive: 0 }
  for (const a of rows) counts[agentStatus(a)]++
  const needle = q.trim().toLowerCase()
  const shown = rows.filter((a) =>
    (pill === 'All' || agentStatus(a) === pill) && (!country || a.country === country) &&
    (!needle || a.name.toLowerCase().includes(needle) || (a.code ?? '').toLowerCase().includes(needle) || (a.legal_name ?? '').toLowerCase().includes(needle)))
  const paging = usePaging(shown, 'rks-agents')
  const COLS = [{ key: 'country', label: 'Based in' }, { key: 'contact', label: 'Main contact' }, { key: 'code', label: 'Short code' }, { key: 'status', label: 'Status' }, { key: 'fy', label: 'Booked this FY' }, { key: 'open', label: 'Open now' }, ...(isAdmin ? [{ key: 'soabal', label: 'SOA balance' }] : []), { key: 'kyc', label: 'KYC' }, { key: 'last', label: 'Last booking' }, { key: 'soa', label: 'Last SOA' }]
  const [visible, setVisible] = useSavedColumns('rks-agents', COLS.map((c) => c.key), COLS.map((c) => c.key).filter((k) => k !== 'code' && k !== 'last' && k !== 'soa'))
  const show = (k: string) => visible.includes(k)
  if (!allowed) return <Navigate to="/home" replace />
  const sel = rows.find((a) => a.id === selected) ?? null
  const csv = shown.map((a) => ({ Agent: a.name, Country: a.country ?? '', Code: a.code ?? '', Status: agentStatus(a), 'Bookings this FY': perAgent.get(a.id)?.fy ?? 0, 'Last booking': perAgent.get(a.id)?.last?.slice(0, 10) ?? '' }))

  return (
    <div className="space-y-5">
      <PageHeader title="Agents" subtitle={<>
          {companyShort}'s agents with their bookings, contacts, documents and invoices. Pick an agent to open its detail below.
          {access.can('agents.invoices.view') && !access.can('agents.money_totals.view') ? ' You see each agent\'s invoices and bills.' : ''}
        </>} actions={canAdd && !financeView ? <Button onClick={() => setAdding((v) => !v)}><Plus size={15} /> Add agent</Button> : undefined} />
      {adding && <AddCustomerAgentForm kind="agent" isAdmin={role === 'admin'} onCancel={() => setAdding(false)} onDone={(m) => { setAdding(false); setActMsg(m); void load() }} />}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          {PILLS.map((p) => (
            <button key={p} onClick={() => setPill(p)} className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold ${pill === p ? 'bg-heading text-white' : 'bg-surface-head text-text-2 hover:bg-line'}`}>{p} ({counts[p]})</button>
          ))}
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code" className="min-w-0 flex-1 sm:w-48 sm:flex-none" />
            <Select value={country} onChange={(e) => setCountry(e.target.value)} className="w-36 shrink-0"><option value="">All countries</option>{countries.map((c) => <option key={c}>{c}</option>)}</Select>
          </div>
          {isAdmin && <label className="flex items-center gap-1.5 text-xs text-text-2"><input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} className="h-3.5 w-3.5 accent-acc" />Show test agents</label>}
          <ColumnChooser columns={COLS} visible={visible} onChange={setVisible} />
          {access.can('agents.export.use') && <CsvButton filename="agents" rows={csv} />}
        </div>
        {actMsg && <p className="border-b border-border px-4 py-2 text-xs text-muted">{actMsg}</p>}
        <div className="sd-fit-list">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Agent</th>{show('country') && <th className="px-3 py-3 font-medium">Based in</th>}{show('contact') && <th className="px-3 py-3 font-medium">Main contact</th>}{show('code') && <th className="px-3 py-3 font-medium">Short code</th>}{show('status') && <th className="px-3 py-3 font-medium">Status</th>}
                {show('fy') && <th className="px-3 py-3 text-right font-medium" title={`Bookings made in FY ${fy.label}, open or closed`}>Booked FY {fy.label}</th>}{show('open') && <th className="px-3 py-3 text-right font-medium" title="Bookings not yet closed, whatever year they were made">Open now</th>}{show('soabal') && isAdmin && <th className="px-3 py-3 text-right font-medium">SOA balance</th>}{show('kyc') && <th className="px-3 py-3 font-medium">KYC</th>}{show('last') && <th className="px-5 py-3 font-medium">Last booking</th>}{show('soa') && <th className="px-3 py-3 font-medium">Last SOA</th>}
              </tr>
            </thead>
            <tbody>
              {paging.pageRows.map((a) => {
                const st = agentStatus(a)
                const s = perAgent.get(a.id)
                return (
                  <tr key={a.id} onClick={() => setSelected(a.id === selected ? null : a.id)} className={`cursor-pointer border-b border-border last:border-0 hover:bg-surface-head ${selected === a.id ? 'bg-primary/5' : ''}`}>
                    <td className="px-5 py-3 text-[13px] font-medium text-text">{a.name}</td>
                    {show('country') && <td className="px-3 py-3 text-xs text-text-2">{[a.city, a.country].filter(Boolean).join(', ') || '—'}</td>}{show('contact') && <td className="px-3 py-3 text-xs text-text-2">{ls.get(a.id)?.contact ?? '—'}</td>}
                    {show('code') && <td className="px-3 py-3 font-mono text-xs text-text-2">{a.code ?? '—'}</td>}
                    {show('status') && <td className="px-3 py-3"><Badge tone={TONE[st]} label={st} />{a.pending_by && <span className="ml-1.5 text-[10px] font-semibold text-muted">WAITING FOR APPROVAL</span>}{a.is_test && isAdmin && <span className="ml-1.5 text-[10px] font-semibold text-muted">TEST</span>}{isAdmin && st === 'Needs review' && (
                      <button className="ml-2 text-[11px] font-semibold text-link hover:underline" onClick={async (e) => { e.stopPropagation(); setActMsg(''); const { error } = await supabase.from('agents').update({ review_status: 'Ready' }).eq('id', a.id); setActMsg(error ? `${a.name}: ${error.message}` : `${a.name} activated.`); if (!error) void load() }}>Activate</button>
                    )}</td>}
                    {show('fy') && <td className="px-3 py-3 text-right font-mono text-xs">{!access.can('agents.money_totals.view') ? '—' : s?.fy ?? 0}</td>}
                    {show('open') && <td className="px-3 py-3 text-right font-mono text-xs">{!access.can('agents.money_totals.view') ? '—' : ls.get(a.id)?.open ?? 0}</td>}{show('soabal') && isAdmin && <td className="px-3 py-3 text-right font-mono text-xs">{ls.get(a.id)?.soa == null ? '—' : amountIn('USD', ls.get(a.id)?.soa, 0)}</td>}{show('kyc') && <td className="px-3 py-3">{ls.get(a.id)?.kyc ? <Badge tone="success" label="On file" /> : <Badge tone="neutral" label="Missing" />}</td>}{show('last') && <td className="px-5 py-3 text-xs text-text-2">{!access.can('agents.money_totals.view') ? '—' : s?.last ? fmtDate(s.last) : '—'}</td>}
                    {show('soa') && <td className="px-3 py-3 text-xs text-text-2">{soa.get(a.id) ?? '—'}</td>}
                  </tr>
                )
              })}
              {agents && shown.length === 0 && <tr><td colSpan={6}><EmptyState title={rows.length === 0 ? 'No agents yet' : 'No agents match'} hint={rows.length === 0 ? 'Agents are added in Master Data → Agents, or when a booking names a new agent.' : 'Clear the search or the filters above to see every agent.'} action={rows.length === 0 ? <Link to="/master/agents" className="text-xs font-semibold text-link hover:underline">Open Master Data → Agents</Link> : undefined} /></td></tr>}
              {!agents && <tr><td colSpan={6} className="px-5 py-6"><Loading rows={3} what="agents" /></td></tr>}
            </tbody>
          </table>
        </div>
        <Pager p={paging} />
      </Card>

      {sel && (
        <div ref={detailRef} className="scroll-mt-4">
          <RksAgentDetail agent={sel} onChanged={() => void load()} onDeleted={() => { setSelected(null); void load() }} />
        </div>
      )}
    </div>
  )
}
