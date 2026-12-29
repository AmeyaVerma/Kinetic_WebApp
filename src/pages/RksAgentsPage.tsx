import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { NoAccessNote } from '../components/ui/LockPage'
import { PageHeader } from '../components/ui/PageHeader'
import { Loading, PageLoading } from '../components/ui/Loading'
import { useAccess } from '../lib/access'
import { Card } from '../components/ui/Card'
import { Badge, type BadgeTone } from '../components/ui/Badge'
import { CsvButton } from '../components/ui/CsvButton'
import { TextInput, Select } from '../components/ui/Field'
import { supabase } from '../lib/supabaseClient'
import { fmtDate } from '../lib/dates'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { laterDay, loadNvoccCounts, NO_NV, type NvCounts } from '../lib/nvoccCounts'
import { AGENT_COLUMNS, agentStatus, financialYear, loadAgentListExtras, type AgentListExtras, type AgentRow, type AgentStatus } from '../lib/agents'
import { MasterExcelButton } from '../components/masters/MasterExcelButton'
import { EmptyState } from '../components/ui/EmptyState'
import { useCompanyKind, useCompanyShortName, useFfKind } from '../lib/company'
import { ROLE_LABEL, loadAgentsOverview, money as klMoneyText, type AgentOverview, type KlRole } from './kinetic/klAgency'
import { Pager, usePaging } from '../components/list/Pager'
import { ColumnChooser } from '../components/list/ColumnChooser'
import { useSavedColumns } from '../components/list/useSavedColumns'
import { Button } from '../components/ui/Button'
import { Plus } from 'lucide-react'
import { amountIn, useIsAdmin } from '../components/finance/shared'
import { AddCustomerAgentForm } from '../components/masters/AddCustomerAgentForm'
import { useBackState } from '../lib/backState'

const TONE = { Active: 'success', 'Needs review': 'attention', Inactive: 'neutral' } as const
const PILLS: ('All' | AgentStatus)[] = ['All', 'Active', 'Needs review', 'Inactive']
// K18 (Kinetic, 1009): role tabs; an agent with no role set counts as a forwarding agent, as at RKS
type RoleTab = 'all' | KlRole
const ROLE_TABS: { key: RoleTab; label: string }[] = [{ key: 'all', label: 'All' }, { key: 'nvocc', label: 'NVOCC agents' }, { key: 'forwarding', label: 'Forwarding agents' }, { key: 'both', label: 'Both' }]

/**
 * RKS Agents: a list you can search and filter. Picking an agent opens its own page (/agents/:id, item 115).
 * Admin, Documentation and Operations see the agents; Finance sees only an agent's invoices and bills.
 */
export function RksAgentsPage({ fromMaster = false }: { fromMaster?: boolean } = {}) {
  const companyShort = useCompanyShortName()
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const access = useAccess()
  // Part E: the Agents master shows this list too, so the master's own View key opens it there
  const allowed = access.can('agents.list.view') || access.can('agents.invoices.view') || (fromMaster && access.can('master.agents.view'))
  const financeView = !access.can('agents.list.view') && !(fromMaster && access.can('master.agents.view'))
  const [agents, setAgents] = useState<AgentRow[] | null>(null)
  // B6: the counts come from one database function (rks_agent_booking_stats), not from a copy kept on this page
  const [nv, setNv] = useState<NvCounts>(NO_NV) // Kinetic: its NVOCC bookings (SQL 4041)
  const [soa, setSoa] = useState<Map<string, string>>(new Map()) // G5: latest SOA month and its status per agent
  const [stats, setStats] = useState<Map<string, { fy: number; total: number; last: string | null }>>(new Map())
  // Redesign 21: open bookings, main contact, KYC and (Admin only, cut in the function) the SOA balance, from rks_agent_list_stats (0633)
  const [ls, setLs] = useState<Map<string, { open: number; contact: string | null; email: string | null; kyc: boolean; soa: number | null }>>(new Map())
  // Bug 37: when the list stats cannot be read, KYC shows a dash, not 'Missing'
  const [lsOk, setLsOk] = useState(true)
  const [q, setQ] = useBackState('agents.q', '')
  const [pill, setPill] = useBackState<'All' | AgentStatus>('agents.pill', 'All')
  const [country, setCountry] = useBackState('agents.country', '')
  const isAdmin = useIsAdmin()
  const [showTest, setShowTest] = useBackState('rks-agents-page.showTest', false)
  const [actMsg, setActMsg] = useState('')
  const [adding, setAdding] = useState(false)
  const canAdd = role === 'admin' || access.can('agents.add.use')
  const navigate = useNavigate()
  // K18: Kinetic only. Null until 1009 is applied (or on RKS / Fedrex): the list is then exactly the RKS list.
  const kinetic = useCompanyKind() === 'kinetic'
  const [klo, setKlo] = useState<Map<string, AgentOverview> | null>(null)
  const [roleTab, setRoleTab] = useBackState<RoleTab>('rks-agents-page.roleTab', 'all')
  // Part E (final decisions, RKS only): Containers (TEU) this FY, Lanes, Documents columns, sort by bookings this FY, Excel download
  const rks = useFfKind() === 'rks' // KR4: RKS and Kinetic (Kinetic keeps its NVOCC role columns)
  const [ex, setEx] = useState<Map<string, AgentListExtras>>(new Map())
  const openAgent = (id: string, tab?: string) => `/agents/${id}${fromMaster || tab ? '?' : ''}${fromMaster ? 'from=master' : ''}${fromMaster && tab ? '&' : ''}${tab ? `tab=${tab}` : ''}`

  const load = useCallback(async () => {
    const { data } = await supabase.from('agents').select(AGENT_COLUMNS).order('name').limit(2000)
    setAgents((data as AgentRow[]) ?? [])
    const sm = await supabase.from('soa_months').select('agent_id, month, status').order('month', { ascending: false }).limit(5000)
    const lm = new Map<string, string>()
    for (const r of (sm.data as { agent_id: string; month: string; status: string }[]) ?? []) if (!lm.has(r.agent_id)) lm.set(r.agent_id, `${String(r.month).slice(0, 7)}: ${r.status}`)
    setSoa(lm)
    const nvc = kinetic ? await loadNvoccCounts() : NO_NV
    setNv(nvc)
    const st = await supabase.rpc('rks_agent_booking_stats')
    setStats(new Map(((st.data as { agent_id: string; bookings_fy: number; bookings_total: number; last_booking: string | null }[]) ?? []).map((r) => [r.agent_id, { fy: r.bookings_fy, total: r.bookings_total, last: r.last_booking }])))
    const l2 = await supabase.rpc('rks_agent_list_stats')
    if (kinetic) { const o = await loadAgentsOverview(); setKlo(o.missing ? null : o.rows) }
    if (rks) void loadAgentListExtras().then(setEx).catch(() => setEx(new Map()))
    setLsOk(!l2.error)
    if (!l2.error) setLs(new Map(((l2.data as { agent_id: string; open_bookings: number; main_contact: string | null; main_contact_email: string | null; kyc_on_file: boolean; soa_balance: number | null }[]) ?? []).map((r) => [r.agent_id, { open: r.open_bookings + (nvc.agents.get(r.agent_id)?.open ?? 0), contact: r.main_contact, email: r.main_contact_email, kyc: r.kyc_on_file, soa: r.soa_balance === null ? null : Number(r.soa_balance) }])))
  }, [financeView, kinetic, rks])
  useEffect(() => { void load() }, [load])

  const fy = financialYear()
  // freight and NVOCC bookings together, with the booking date the agent's own page shows
  const perAgent = useMemo(() => new Map([...new Set([...stats.keys(), ...nv.agents.keys()])].map((id) => {
    const s = stats.get(id), n = nv.agents.get(id)
    return [id, { fy: (s?.fy ?? 0) + (n?.fy ?? 0), total: (s?.total ?? 0) + (n?.total ?? 0), last: laterDay(ex.get(id)?.last ?? s?.last, n?.last) }] as const
  })), [stats, nv, ex])
  const teuOf = (id: string) => (ex.get(id)?.teuFy ?? 0) + (nv.agents.get(id)?.teu ?? 0)

  // F5 (K15): test agents are flagged, not deleted, and stay out of the default view; the country filter lists real countries only.
  // 114: only an Admin can bring test agents into the list; staff never see them or the switch
  const roleOf = (id: string): KlRole => klo?.get(id)?.role ?? 'forwarding'
  const baseRows = (agents ?? []).filter((a) => (isAdmin && showTest) || !a.is_test)
  const roleCounts: Record<RoleTab, number> = { all: baseRows.length, nvocc: 0, forwarding: 0, both: 0 }
  if (klo) for (const a of baseRows) roleCounts[roleOf(a.id)]++
  const rows = klo && roleTab !== 'all' ? baseRows.filter((a) => roleOf(a.id) === roleTab) : baseRows
  const countries = [...new Set(rows.filter((a) => !a.is_test).map((a) => a.country).filter((c) => !!c && !/^test/i.test(c as string)) as string[])].sort()
  const counts: Record<string, number> = { All: rows.length, Active: 0, 'Needs review': 0, Inactive: 0 }
  for (const a of rows) counts[agentStatus(a)]++
  const needle = q.trim().toLowerCase()
  const shown = rows.filter((a) =>
    (pill === 'All' || agentStatus(a) === pill) && (!country || a.country === country) &&
    (!needle || a.name.toLowerCase().includes(needle) || (a.code ?? '').toLowerCase().includes(needle) || (a.legal_name ?? '').toLowerCase().includes(needle)))
  // Part E: busiest agents first (bookings this FY, then the latest booking)
  if (rks) shown.sort((a, b) => (perAgent.get(b.id)?.fy ?? 0) - (perAgent.get(a.id)?.fy ?? 0) || String(perAgent.get(b.id)?.last ?? '').localeCompare(String(perAgent.get(a.id)?.last ?? '')) || a.name.localeCompare(b.name))
  const paging = usePaging(shown, 'rks-agents')
  const COLS = [{ key: 'country', label: 'Based in' }, { key: 'contact', label: 'Main contact' }, { key: 'code', label: 'Short code' }, { key: 'status', label: 'Status' }, { key: 'fy', label: 'Booked this FY' }, { key: 'open', label: 'Open now' }, ...(isAdmin ? [{ key: 'soabal', label: 'SOA balance' }] : []), { key: 'kyc', label: 'KYC' }, ...(rks ? [{ key: 'docs', label: 'Documents' }, { key: 'teu', label: 'Containers (TEU) this FY' }, { key: 'lanes', label: 'Lanes' }] : []), { key: 'last', label: rks ? 'Last booking date' : 'Last booking' }, { key: 'soa', label: 'Last SOA' },
    ...(klo ? [{ key: 'klrole', label: 'Role' }, { key: 'klports', label: 'Ports' }, { key: 'klagr', label: 'Agreement' }, { key: 'klportal', label: 'Portal' }, { key: 'klboxes', label: 'Boxes at port' }, ...(isAdmin ? [{ key: 'klsoa', label: 'Open NVOCC SOA' }] : [])] : [])]
  const [visible, setVisible] = useSavedColumns(klo ? 'kl-agents' : rks ? 'rks-agents-final' : 'rks-agents', COLS.map((c) => c.key),
    COLS.map((c) => c.key).filter((k) => klo ? !['code', 'last', 'soa', 'contact', 'kyc', 'fy', 'soabal'].includes(k) : rks ? !['code', 'soa', 'open'].includes(k) : k !== 'code' && k !== 'last' && k !== 'soa'))
  const show = (k: string) => visible.includes(k)
  if (!access.loaded) return <PageLoading /> // no 'no access' flash while the ticks load
  if (!allowed) return <NoAccessNote />
  const csv = shown.map((a) => ({ Agent: a.name, Country: a.country ?? '', Code: a.code ?? '', Status: agentStatus(a), 'Bookings this FY': perAgent.get(a.id)?.fy ?? 0, 'Last booking': perAgent.get(a.id)?.last?.slice(0, 10) ?? '',
    ...(klo ? { Role: ROLE_LABEL[roleOf(a.id)], Ports: (klo.get(a.id)?.ports ?? []).join(', '), Agreement: klo.get(a.id)?.agreementRef ?? '', 'Portal users': klo.get(a.id)?.portalUsers ?? 0, 'Boxes at port': klo.get(a.id)?.boxesAtPort ?? 0,
      ...(isAdmin ? { 'Open NVOCC SOA': klo.get(a.id)?.openSoa ?? '' } : {}) } : {}) }))
  const xlHeaders = ['Agent', 'Based in', 'Main contact', 'Main contact email', 'Short code', 'Status', `Booked FY ${fy.label}`, 'Containers (TEU) this FY', 'Open now', ...(isAdmin ? ['SOA balance (USD)'] : []), 'KYC', 'Documents', 'Lanes', 'Last booking date', 'Last SOA']
  const xlRows = () => shown.map((a) => [a.name, [a.city, a.country].filter(Boolean).join(', '), ls.get(a.id)?.contact ?? '', ls.get(a.id)?.email ?? '', a.code ?? '', agentStatus(a), perAgent.get(a.id)?.fy ?? 0,
    teuOf(a.id), ls.get(a.id)?.open ?? 0, ...(isAdmin ? [ls.get(a.id)?.soa ?? ''] : []), ls.get(a.id)?.kyc ? 'On file' : 'Missing', ex.get(a.id)?.docs ?? 0,
    (ex.get(a.id)?.lanes ?? []).join(', '), perAgent.get(a.id)?.last ? fmtDate(perAgent.get(a.id)!.last!) : '', soa.get(a.id) ?? ''])
  const setRole = async (id: string, r: string) => {
    setActMsg('')
    const { error } = await supabase.rpc('kl_set_agent_role', { p_agent: id, p_role: r || null })
    setActMsg(error ? error.message : 'Role saved.')
    if (!error) void load()
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Agents" subtitle={rks ? undefined : klo ? 'Forwarding agents work with freight jobs as at RKS · NVOCC agents handle Kinetic boxes at their port' : <>
          {companyShort}'s agents with their bookings, contacts, documents and invoices. Pick an agent to open its page.
          {access.can('agents.invoices.view') && !access.can('agents.money_totals.view') ? ' You see each agent\'s invoices and bills.' : ''}
        </>} actions={canAdd && !financeView ? <Button onClick={() => setAdding((v) => !v)}><Plus size={15} /> Add agent</Button> : undefined} />
      {adding && <AddCustomerAgentForm kind="agent" isAdmin={role === 'admin'} onCancel={() => setAdding(false)} onDone={(m) => { setAdding(false); setActMsg(m); void load() }} />}

      {klo && (
        <div className="flex flex-wrap gap-1 border-b border-border" role="tablist" aria-label="Agent role">
          {ROLE_TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={roleTab === t.key} onClick={() => setRoleTab(t.key)}
              className={`-mb-px border-b-2 px-3 py-2 text-fs-body font-medium ${roleTab === t.key ? 'border-accent text-text' : 'border-transparent text-text-muted hover:text-text'}`}>
              {t.label} <span className="ml-1 rounded bg-surface-head px-1.5 text-fs-caption">{roleCounts[t.key]}</span>
            </button>
          ))}
        </div>
      )}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          {PILLS.map((p) => (
            <button key={p} onClick={() => setPill(p)} className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold ${pill === p ? 'bg-heading text-white dark:text-slate-900' : 'bg-surface-head text-text-2 hover:bg-line'}`}>{p} ({agents === null ? '…' : counts[p]})</button>
          ))}
          {/* bug 37: search, country, columns and export sit in one wrapping row, so the Columns button never covers the dropdown */}
          <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
            <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or code" className="min-w-0 flex-1 sm:w-48 sm:flex-none" />
            {countries.length > 0 && <Select value={country} onChange={(e) => setCountry(e.target.value)} className="w-36 shrink-0" aria-label="Country"><option value="">All countries</option>{countries.map((c) => <option key={c}>{c}</option>)}</Select>}
            {isAdmin && <label className="flex shrink-0 items-center gap-1.5 text-xs text-text-2"><input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} className="h-3.5 w-3.5 accent-acc" />Show test agents</label>}
            <div className="shrink-0"><ColumnChooser columns={COLS} visible={visible} onChange={setVisible} /></div>
            {access.can('agents.export.use') && <div className="shrink-0">{rks ? <MasterExcelButton title="Agents" headers={xlHeaders} rows={xlRows} disabled={shown.length === 0} /> : <CsvButton filename="agents" rows={csv} />}</div>}
          </div>
        </div>
        {actMsg && <p className="border-b border-border px-4 py-2 text-xs text-muted">{actMsg}</p>}
        <div className="sd-fit-list">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-surface text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Agent</th>{show('country') && <th className="px-3 py-3 font-medium">Based in</th>}{show('contact') && <th className="px-3 py-3 font-medium">Main contact</th>}{show('code') && <th className="px-3 py-3 font-medium">Short code</th>}{show('status') && <th className="px-3 py-3 font-medium">Status</th>}
                {show('fy') && <th className="px-3 py-3 text-right font-medium" title={`Bookings made in FY ${fy.label}, open or closed`}>Booked FY {fy.label}</th>}{show('open') && <th className="px-3 py-3 text-right font-medium" title="Bookings not yet closed, whatever year they were made">Open now</th>}{show('soabal') && isAdmin && <th className="px-3 py-3 text-right font-medium">SOA balance</th>}{show('kyc') && <th className="px-3 py-3 font-medium">KYC</th>}{rks && show('docs') && <th className="px-3 py-3 font-medium">Documents</th>}{rks && show('teu') && <th className="px-3 py-3 text-right font-medium" title={`Containers on bookings made in FY ${fy.label}, counted in TEU (a 40ft is 2)`}>TEU FY {fy.label}</th>}{rks && show('lanes') && <th className="px-3 py-3 font-medium" title="The agent's main load ports, most bookings first">Lanes</th>}{show('last') && <th className="px-5 py-3 font-medium">{rks ? 'Last booking date' : 'Last booking'}</th>}{show('soa') && <th className="px-3 py-3 font-medium">Last SOA</th>}
                {klo && <>{show('klrole') && <th className="px-3 py-3 font-medium">Role</th>}{show('klports') && <th className="px-3 py-3 font-medium">Ports</th>}{show('klagr') && <th className="px-3 py-3 font-medium">Agreement</th>}{show('klportal') && <th className="px-3 py-3 font-medium">Portal</th>}{show('klboxes') && <th className="px-3 py-3 text-right font-medium">Boxes at port</th>}{show('klsoa') && isAdmin && <th className="px-3 py-3 text-right font-medium">Open NVOCC SOA</th>}</>}
              </tr>
            </thead>
            <tbody>
              {paging.pageRows.map((a) => {
                const st = agentStatus(a)
                const s = perAgent.get(a.id)
                return (
                  <tr key={a.id} onClick={() => navigate(openAgent(a.id))} className="cursor-pointer border-b border-border last:border-0 hover:bg-surface-head">
                    <td className="px-5 py-3 text-[13px] font-medium text-text"><Link to={openAgent(a.id)} onClick={(e) => e.stopPropagation()} className="hover:underline">{a.name}</Link></td>
                    {show('country') && <td className="px-3 py-3 text-xs text-text-2">{[a.city, a.country].filter(Boolean).join(', ') || '—'}</td>}{show('contact') && <td className="px-3 py-3 text-xs text-text-2">{ls.get(a.id)?.contact ?? '—'}</td>}
                    {show('code') && <td className="px-3 py-3 font-mono text-xs text-text-2">{a.code ?? '—'}</td>}
                    {show('status') && <td className="px-3 py-3"><Badge tone={TONE[st]} label={st} />{a.pending_by && <span className="ml-1.5 text-[10px] font-semibold text-muted">WAITING FOR APPROVAL</span>}{a.is_test && isAdmin && <span className="ml-1.5 text-[10px] font-semibold text-muted">TEST</span>}{isAdmin && st === 'Needs review' && (
                      <button className="ml-2 text-[11px] font-semibold text-link hover:underline" onClick={async (e) => { e.stopPropagation(); setActMsg(''); const { error } = await supabase.from('agents').update({ review_status: 'Ready' }).eq('id', a.id); setActMsg(error ? `${a.name}: ${error.message}` : `${a.name} activated.`); if (!error) void load() }}>Activate</button>
                    )}</td>}
                    {show('fy') && <td className="px-3 py-3 text-right font-mono text-xs">{!access.can('agents.money_totals.view') ? '—' : s?.fy ?? 0}</td>}
                    {show('open') && <td className="px-3 py-3 text-right font-mono text-xs">{!access.can('agents.money_totals.view') ? '—' : ls.get(a.id)?.open ?? 0}</td>}{show('soabal') && isAdmin && <td className="px-3 py-3 text-right font-mono text-xs">{ls.get(a.id)?.soa == null ? '—' : rks ? <Link to={openAgent(a.id, 'money')} onClick={(e) => e.stopPropagation()} className="text-link hover:underline" title="Open this agent's SOA">{amountIn('USD', ls.get(a.id)?.soa, 0)}</Link> : amountIn('USD', ls.get(a.id)?.soa, 0)}</td>}{show('kyc') && <td className="px-3 py-3">{!lsOk ? <span className="text-xs text-text-muted" title="KYC could not be read just now">—</span> : ls.get(a.id)?.kyc ? <Badge tone="success" label="On file" /> : <Badge tone="neutral" label="Missing" />}</td>}{rks && show('docs') && <td className="px-3 py-3">{(ex.get(a.id)?.docs ?? 0) > 0 ? <Badge tone="success" label={`${ex.get(a.id)?.docs} on file`} /> : <Badge tone="neutral" label="None" />}</td>}{rks && show('teu') && <td className="px-3 py-3 text-right font-mono text-xs">{!access.can('agents.money_totals.view') ? '—' : teuOf(a.id)}</td>}{rks && show('lanes') && <td className="px-3 py-3 text-xs text-text-2">{(ex.get(a.id)?.lanes ?? []).join(', ') || '—'}</td>}{show('last') && <td className="px-5 py-3 text-xs text-text-2">{!access.can('agents.money_totals.view') ? '—' : s?.last ? fmtDate(s.last) : '—'}</td>}
                    {show('soa') && <td className="px-3 py-3 text-xs text-text-2">{soa.get(a.id) ?? '—'}</td>}
                    {klo && <KlAgentCells o={klo.get(a.id)} role={roleOf(a.id)} show={show} isAdmin={isAdmin} onRole={(r) => void setRole(a.id, r)} />}
                  </tr>
                )
              })}
              {agents && shown.length === 0 && <tr><td colSpan={6}><EmptyState title={rows.length === 0 ? 'No agents yet' : 'No agents match'} hint={rows.length === 0 ? 'Agents are added in Master Data → Agents, or when a booking names a new agent.' : 'Clear the search or the filters above to see every agent.'} action={rows.length === 0 ? <Link to="/master/agents" className="text-xs font-semibold text-link hover:underline">Open Master Data → Agents</Link> : undefined} /></td></tr>}
              {!agents && <tr><td colSpan={6} className="px-5 py-6"><Loading rows={3} what="agents" /></td></tr>}
            </tbody>
          </table>
        </div>
        <Pager p={paging} />
        {klo && <p className="border-t border-border px-5 py-3 text-fs-caption text-text-muted">Staff see this list without the open SOA. Agreement terms open only for Admin, on the Agreement tab of each agent's page.</p>}
      </Card>

    </div>
  )
}

/** K18: the Kinetic cells of one agent row. Admin sets the role here; staff see it. The open SOA comes back null for staff. */
function KlAgentCells({ o, role, show, isAdmin, onRole }: { o: AgentOverview | undefined; role: KlRole; show: (k: string) => boolean; isAdmin: boolean; onRole: (r: string) => void }) {
  const tone: BadgeTone = role === 'nvocc' ? 'info' : role === 'both' ? 'warn' : 'neutral'
  return (
    <>
      {show('klrole') && <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
        {isAdmin ? (
          <select aria-label="Agent role" value={o?.role ?? ''} onChange={(e) => onRole(e.target.value)} className="rounded-input border border-border bg-surface px-2 py-1 text-xs text-text">
            <option value="">Forwarding agent</option><option value="nvocc">NVOCC agent</option><option value="both">Both</option>
          </select>
        ) : <Badge tone={tone} label={ROLE_LABEL[role]} />}
      </td>}
      {show('klports') && <td className="px-3 py-3 text-xs text-text-2">{(o?.ports ?? []).join(', ') || '—'}</td>}
      {show('klagr') && <td className="px-3 py-3 font-mono text-xs text-text">{o?.agreementRef ? <>{o.agreementRef}<span className="block font-sans text-text-muted">{o.agreementStatus === 'draft' ? 'Draft' : o.agreementStatus === 'expired' ? 'Expired' : o.agreementStatus === 'terminated' ? 'Ended' : o.agreementEnds ? `Ends ${fmtDate(o.agreementEnds)}` : 'No end date'}</span></> : '—'}</td>}
      {show('klportal') && <td className="px-3 py-3">{o && o.portalUsers > 0 ? <Badge tone="success" label={`${o.portalUsers} user${o.portalUsers > 1 ? 's' : ''}`} /> : <Badge tone="neutral" label="No portal" />}</td>}
      {show('klboxes') && <td className="px-3 py-3 text-right font-mono text-xs text-text">{role === 'forwarding' ? '' : o?.boxesAtPort ?? 0}</td>}
      {show('klsoa') && isAdmin && <td className="px-3 py-3 text-right font-mono text-xs text-text">{o?.openSoa == null ? '' : klMoneyText(o.openSoaCurrency ?? 'USD', o.openSoa)}</td>}
    </>
  )
}
