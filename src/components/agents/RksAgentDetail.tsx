import { HeroTitle } from '../ui/HeroTitle'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { hideMoneyDiffs } from '../../lib/moneyRedact'
import { StatementsPanel } from '../../pages/soa/Statements'
import { AgentReportsTab } from './AgentReportsTab'
import { Pencil, Plus, Trash2, Upload, Eye, Download, FileText } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { Tabs } from '../ui/Tabs'
import { CsvButton } from '../ui/CsvButton'
import { Field, Select, TextInput, Textarea } from '../ui/Field'
import { CountrySelect } from '../ui/GeoPicker'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { PartySearchField } from '../nvocc/PartySearchField'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { laterDay, loadNvoccCounts, type NvAgent } from '../../lib/nvoccCounts'
import { agentStats, agentStatus, bookingDate, financialYear, loadAgentBookings, type AgentBooking, type AgentRow } from '../../lib/agents'
import { DateBox } from '../ui/DateInput'
import { Loading } from '../ui/Loading'
import { useAccess } from '../../lib/access'
import { amountIn } from '../finance/shared'
import { AgentAgreementTab } from './AgentAgreementTab'
import { YearEndDialog } from '../../pages/soa/SoaExtras'
import { useCompanyKind, useFfKind } from '../../lib/company'
import { Bars, VIZ } from '../reports/ops/Charts'
import { useAgentPortalOn } from '../../lib/klAgentPortal'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { useUrlParam } from '../../lib/useUrlState'
import { useBackState } from '../../lib/backState'
import { DeleteButton } from '../ui/DeleteButton'
import { removeRow } from '../../lib/removeRow'
import { capsName } from '../../lib/partyName'

// Kinetic only (Siddharth 18 Dec, Q7): the NVOCC agency agreement is a tab on the agent's page; the separate page goes
const AgentPortalLogins = lazy(() => import('./AgentPortalLogins').then((m) => ({ default: m.AgentPortalLogins })))
const KlAgreementTab = lazy(() => import('../../pages/kinetic/AgreementsPage').then((m) => ({ default: m.AgreementsPage })))

const TONE = { Active: 'success', 'Needs review': 'attention', Inactive: 'neutral' } as const
const ROLES = ['Operations', 'Documentation', 'Accounts', 'Management']
// Part E (final decisions, RKS): each contact is tagged Operations, Accounts or Management; SOAs go to the Accounts contact (nothing is sent automatically)
const RKS_TAGS = ['Operations', 'Accounts', 'Management']
const CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'INR', 'SGD', 'CNY', 'JPY', 'AUD', 'CAD', 'SAR', 'HKD']
const SLOTS = [['AGREEMENT', 'Agency agreement'], ['KYC', 'KYC'], ['CERTIFICATE', 'Certificates'], ['OTHER', 'Other']] as const
const PAGE = 20

/**
 * An agent's detail (RKS Phase 7), built like the Customers detail: a header with four figures, then short tabs that each load
 * only when opened. Who sees what is enforced by the database; the tabs hidden here are only a convenience.
 */
export function RksAgentDetail({ agent, onChanged, onDeleted, initialTab, backLink }: { backLink?: ReactNode; agent: AgentRow; onChanged: () => void; onDeleted: () => void; initialTab?: string }) {
  // Part E (final decisions): RKS gets six tabs (Overview, Contacts, Bookings, Money, Documents, History); Kinetic keeps its ten
  const rksFinal = useFfKind() === 'rks' // KR4: RKS and Kinetic
  const klParty = useCompanyKind() === 'kinetic' // Kinetic keeps 'Linked party' for its NVOCC agents
  const user = useCurrentUser()
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const navigate = useNavigate()
  const isAdmin = role === 'admin'
  const access = useAccess()
  const canEdit = access.can('agents.profile.use')
  const canContacts = access.can('agents.contacts.use')
  const canSeeInvoices = access.can('agents.invoices.view')
  const financeOnly = !access.can('agents.profile.view') && canSeeInvoices
  // 20 Dec (page plan, Ameya "Build it"): at RKS the rebate terms are Admin only (staff never see rebate); Kinetic keeps the box
  const canAgreement = useCompanyKind() === 'rks' ? isAdmin : access.can('agents.agreement.view')
  const canAskCharge = access.can('agents.agreement.request_change.use')
  const canDocs = access.can('agents.documents.view')
  const canDocsUse = access.can('agents.documents.use')
  const canReports = access.can('agents.reports.view')
  const canSoaTab = access.can('agents.soa_tab.view')
  // Kinetic NVOCC agency agreement: Admins only (staff never get the tab; the table returns nothing to them either). RKS: never.
  const adminView = useIsAdminView()
  const klAgreement = klParty && rksFinal && isAdmin && adminView
  const portalTab = useAgentPortalOn() && klAgreement // logins on the agent portal (SQL 3840): Admins only
  const tabs = useMemo(() => {
    if (rksFinal) {
      const money = canSeeInvoices || canSoaTab || canAgreement
      if (financeOnly) return [{ key: 'money', label: 'Money' }]
      return [{ key: 'general', label: 'Overview' }, { key: 'contacts', label: 'Contacts' }, { key: 'bookings', label: 'Bookings' }, ...(money ? [{ key: 'money', label: 'Money' }] : []),
        ...(klAgreement ? [{ key: 'agreement', label: 'Agreement' }] : []), ...(portalTab ? [{ key: 'portal', label: 'Portal' }] : []),
        ...(canDocs ? [{ key: 'documents', label: 'Documents' }] : []), { key: 'history', label: 'History' }]
    }
    if (financeOnly) return [{ key: 'invoices', label: 'Invoices & bills' }]
    return [
      { key: 'general', label: 'Overview' }, { key: 'contacts', label: 'Contacts' }, { key: 'bookings', label: 'Bookings' }, ...(canReports ? [{ key: 'reports', label: 'Reports' }] : []),
      ...(canSeeInvoices ? [{ key: 'invoices', label: 'Invoices & bills' }] : []),
      ...(canDocs ? [{ key: 'documents', label: 'Documents' }] : []), ...(canAgreement ? [{ key: 'agreement', label: 'Rebate terms' }] : []), { key: 'activity', label: 'Activity' },
      ...(canSoaTab ? [{ key: 'soa', label: 'SOA' }] : []), ...(isAdmin ? [{ key: 'audit', label: 'Audit log' }] : []),
    ]
  }, [financeOnly, canSeeInvoices, isAdmin, canReports, canDocs, canAgreement, canSoaTab, rksFinal, klAgreement, portalTab])
  const firstTab = (initialTab && tabs.some((t) => t.key === initialTab) ? initialTab : tabs[0].key)
  // Ameya (19 Dec): the open tab stays in the address (?tab=), so a reload keeps it
  const [asked, setTab] = useUrlParam<string>('tab', '')
  const tab = tabs.some((t) => t.key === asked) ? asked : firstTab
  const [editing, setEditing] = useState(false)
  useEffect(() => { setEditing(false) }, [agent.id])

  // the header figures come from the same rows as the Bookings tab
  const [bookings, setBookings] = useState<AgentBooking[] | null>(null)
  useEffect(() => {
    let live = true
    setBookings(null)
    // 115: a failed read shows an empty list instead of "…" for ever
    if (!financeOnly) void loadAgentBookings(agent.id).then((r) => { if (live) setBookings(r) }, () => { if (live) setBookings([]) })
    return () => { live = false }
  }, [agent.id, financeOnly])
  const [nv, setNv] = useState<NvAgent | null>(null) // Kinetic: this agent's NVOCC bookings, counted in the header too (SQL 4041)
  useEffect(() => {
    setNv(null)
    if (!klParty) return
    let live = true
    void loadNvoccCounts().then((c) => { if (live) setNv(c.agents.get(agent.id) ?? null) })
    return () => { live = false }
  }, [agent.id, klParty])
  const fy = financialYear()
  const stats = bookings ? agentStats(bookings, fy) : null
  // Redesign 22: open, containers this year, average transit and (Admin only, cut in the function) the open SOA balance
  const [ls, setLs] = useState<{ fy: number; open: number; containers: number; transit: number | null; soa: number | null } | null>(null)
  const [lsDone, setLsDone] = useState(false)
  useEffect(() => {
    let live = true
    setLs(null); setLsDone(false)
    void Promise.resolve(supabase.rpc('rks_agent_list_stats')).then(({ data, error }) => {
      if (!live) return
      setLsDone(true)
      if (error) return
      const r = ((data as { agent_id: string; bookings_fy: number; open_bookings: number; containers_fy: number; avg_transit_days: number | null; soa_balance: number | null }[]) ?? []).find((x) => x.agent_id === agent.id)
      // an agent with no bookings has no row: every figure is then 0, not "…"
      setLs(r ? { fy: r.bookings_fy, open: r.open_bookings, containers: r.containers_fy, transit: r.avg_transit_days === null ? null : Number(r.avg_transit_days), soa: r.soa_balance === null ? null : Number(r.soa_balance) } : { fy: 0, open: 0, containers: 0, transit: null, soa: null })
    }, () => { if (live) setLsDone(true) })
    return () => { live = false }
  }, [agent.id])
  // 115/116: the header reads the same counts as the Agents list (one database function); the booking rows are only the fallback
  const fig = (fromList: number | undefined, fromRows: number | undefined) => fromList !== undefined ? String(fromList) : fromRows !== undefined ? String(fromRows) : lsDone && bookings ? '0' : '…'
  const plus = (n: number | undefined, more: number | undefined) => (n === undefined ? undefined : n + (more ?? 0))
  const lastDay = laterDay(stats?.last ? bookingDate(stats.last) : null, nv?.last)
  const st = agentStatus(agent)

  return (
    <Card className="space-y-5 p-5">
      <HeroTitle>{backLink}<div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-bold text-text">{agent.name}</h1>
            <Badge tone={TONE[st]} label={st} />
          </div>
          <p className="mt-1 text-sm text-muted">{[agent.country, agent.code && `Code ${agent.code}`].filter(Boolean).join(' · ') || 'No country or code yet'}</p>
        </div>
        {!financeOnly && (
          <div className="flex flex-wrap gap-2">
            {canEdit && <Button size="sm" variant="secondary" onClick={() => { setTab('general'); setEditing(true) }}><Pencil size={13} /> Edit</Button>}
            <Button size="sm" onClick={() => navigate(`/freight?newAgent=${agent.id}`)}><Plus size={13} /> New booking with this agent</Button>
          </div>
        )}
      </div></HeroTitle>

      {!financeOnly && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Figure label={`Booked FY ${fy.label}`} value={fig(plus(ls?.fy, nv?.fy), plus(stats?.bookingsFy, nv?.fy))} />
          {rksFinal ? <Figure label="Last booking date" value={bookings ? (lastDay ? fmtDate(lastDay) : '—') : '…'} /> : <Figure label="Open now" value={fig(plus(ls?.open, nv?.open), plus(stats?.activeShipments, nv?.open))} />}
          {isAdmin ? <Figure label="SOA balance" value={ls?.soa != null ? amountIn('USD', ls.soa, 0) : lsDone ? '—' : '…'} /> : <Figure label={`Containers FY ${fy.label}`} value={fig(plus(ls?.containers, nv?.boxes), plus(stats?.containersFy, nv?.boxes))} />}
          {isAdmin ? <Figure label={`Containers FY ${fy.label}`} value={fig(plus(ls?.containers, nv?.boxes), plus(stats?.containersFy, nv?.boxes))} /> : <Figure label="Average transit" value={ls?.transit == null ? (lsDone ? '—' : '…') : `${ls.transit} days`} />}
        </div>
      )}

      {!financeOnly && nv && <p className="text-fs-caption text-text-muted" data-testid="agent-nvocc">NVOCC bookings are counted in these figures: {nv.fy} this financial year ({nv.total} in all, {nv.open} open). The chart and the Bookings tab below show the freight bookings; the NVOCC ones are under <Link className="font-medium text-link hover:underline" to="/nvocc">NVOCC bookings</Link>.</p>}

      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === 'general' && rksFinal && !editing && <MonthlyChart rows={bookings} />}
      {tab === 'general' && <GeneralTab agent={agent} editing={editing} setEditing={setEditing} canEdit={canEdit} isAdmin={isAdmin} onChanged={onChanged} onDeleted={onDeleted} rksFinal={rksFinal} klParty={klParty} />}
      {tab === 'contacts' && <ContactsTab agentId={agent.id} canEdit={canContacts} tags={rksFinal ? RKS_TAGS : ROLES} />}
      {tab === 'bookings' && rksFinal && canReports && <Section title="Summary"><AgentReportsTab agentId={agent.id} /></Section>}
      {tab === 'bookings' && <BookingsTab rows={bookings} />}
      {tab === 'money' && rksFinal && (
        <div className="space-y-6">
          {canSeeInvoices && <Section title="Invoices and bills"><InvoicesTab agentId={agent.id} linked={!!agent.party_id} /></Section>}
          {canSoaTab && <Section title="SOA"><div className="space-y-4"><StatementsPanel agentId={agent.id} /><SoaTab agentId={agent.id} /></div></Section>}
          {canAgreement && <Section title={klParty ? 'Freight job rebate terms' : 'Rebate terms'}><AgentAgreementTab agentId={agent.id} canEdit={canEdit} isAdmin={canAskCharge} /></Section>}
        </div>
      )}
      {tab === 'history' && rksFinal && (
        <div className="space-y-6">
          <Section title="Activity"><ActivityTab agent={agent} bookings={bookings ?? []} canSeeInvoices={canSeeInvoices} /></Section>
          {isAdmin && <Section title="Audit log"><AuditTab agentId={agent.id} /></Section>}
        </div>
      )}
      {tab === 'reports' && canReports && <AgentReportsTab agentId={agent.id} />}
      {tab === 'invoices' && canSeeInvoices && <InvoicesTab agentId={agent.id} linked={!!agent.party_id} />}
      {tab === 'agreement' && rksFinal && klAgreement && <Suspense fallback={<Loading />}><KlAgreementTab agentId={agent.id} /></Suspense>}
      {tab === 'portal' && portalTab && <Suspense fallback={<Loading />}><AgentPortalLogins agentId={agent.id} /></Suspense>}
      {tab === 'agreement' && !rksFinal && canAgreement && <AgentAgreementTab agentId={agent.id} canEdit={canEdit} isAdmin={canAskCharge} />}
      {tab === 'documents' && canDocs && <DocumentsTab agentId={agent.id} canUpload={canDocsUse} isAdmin={isAdmin} />}
      {tab === 'activity' && <ActivityTab agent={agent} bookings={bookings ?? []} canSeeInvoices={canSeeInvoices} />}
      {tab === 'soa' && canSoaTab && <div className="space-y-4"><StatementsPanel agentId={agent.id} /><SoaTab agentId={agent.id} /></div>}
      {tab === 'audit' && isAdmin && <AuditTab agentId={agent.id} />}
    </Card>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</h3>
      {children}
    </section>
  )
}

/** Part E: bookings per month for the last 12 months, on the agent's Overview (by booking date, as on the Bookings tab). */
function MonthlyChart({ rows }: { rows: AgentBooking[] | null }) {
  const data = useMemo(() => {
    const now = new Date()
    const months: { key: string; month: string; bookings: number }[] = []
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      months.push({ key, month: d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }), bookings: 0 })
    }
    const at = new Map(months.map((m, i) => [m.key, i]))
    for (const r of rows ?? []) { const i = at.get(bookingDate(r).slice(0, 7)); if (i !== undefined) months[i].bookings++ }
    return months
  }, [rows])
  if (!rows) return null
  return (
    <div className="rounded-card border border-border p-3">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Bookings per month, last 12 months</p>
      <Bars data={data} x="month" series={[{ key: 'bookings', label: 'Bookings', color: VIZ[0] }]} height={170} />
    </div>
  )
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-btn border border-border bg-surface-head/50 px-4 py-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-lg font-bold text-text">{value}</p>
    </div>
  )
}

/* ── General ───────────────────────────────────────────────────── */
function GeneralTab({ agent, editing, setEditing, isAdmin, onChanged, onDeleted, rksFinal, klParty = false }: {
  agent: AgentRow; editing: boolean; setEditing: (v: boolean) => void; canEdit: boolean; isAdmin: boolean; onChanged: () => void; onDeleted: () => void; rksFinal: boolean; klParty?: boolean
}) {
  const mayDelete = useAccess().can('agents.delete.use')
  const [d, setD] = useState(agent)
  // 113: one status for the user (Active / Needs review / Inactive), mapped onto the two stored columns on save
  const [one, setOne] = useState<'Active' | 'Needs review' | 'Inactive'>(agentStatus(agent))
  useEffect(() => { setOne(agentStatus(agent)) }, [agent])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmDel, setConfirmDel] = useState(false)
  const [partyName, setPartyName] = useState('')
  useEffect(() => { setD(agent) }, [agent])
  useEffect(() => {
    if (!agent.party_id) { setPartyName(''); return }
    void supabase.from('parties').select('legal_name, display_name').eq('id', agent.party_id).maybeSingle().then(({ data }) => setPartyName(data ? String(data.legal_name || data.display_name) : ''))
  }, [agent.party_id])
  useEffect(() => { setMsg(null) }, [agent.id])
  const set = (k: keyof AgentRow) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setD((x) => ({ ...x, [k]: e.target.value }))

  const save = async () => {
    const patch = {
      legal_name: capsName(d.legal_name) || null, code: d.code?.trim() || null, country: d.country?.trim() || null, city: d.city?.trim() || null,
      address: d.address?.trim() || null, website: d.website?.trim() || null, network: d.network?.trim() || null, notes: d.notes?.trim() || null,
      status: one === 'Inactive' ? 'Inactive' : 'Active', party_id: d.party_id ?? null,
      // Part E: Default currency (RKS). The column comes with 1180; until then it is left out so the save still works.
      ...(rksFinal && d.default_currency && d.default_currency !== agent.default_currency ? { default_currency: d.default_currency } : {}),
      ...(isAdmin && one !== 'Inactive' ? { review_status: one === 'Needs review' ? 'Needs review' : 'Ready' } : {}),
    }
    const { error } = await supabase.from('agents').update(patch).eq('id', agent.id)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: isAdmin ? 'Saved.' : 'Sent to Approvals. It is saved when an Admin approves it.' })
    setEditing(false)
    onChanged()
  }
  const del = async () => {
    const { error } = await supabase.from('agents').delete().eq('id', agent.id)
    if (error) { setMsg({ ok: false, text: error.message }); setConfirmDel(false); return }
    onDeleted()
  }
  const show = (label: string, v: string | null) => (
    <div><p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label}</p><p className="mt-0.5 min-h-[1.25rem] whitespace-pre-line text-sm text-text">{v || '—'}</p></div>
  )

  if (!editing) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {show('Legal name', agent.legal_name)}{show('Short code', agent.code)}{show('Country', agent.country)}
          {show('City', agent.city)}{show('Website', agent.website)}{rksFinal ? show('Default currency', agent.default_currency ?? 'USD') : show('Network or membership', agent.network)}
          {show('Status', agentStatus(agent))}{(!rksFinal || klParty) && show('Linked party (Parties master)', agent.party_id ? partyName || 'Linked' : 'Not linked')}
        </div>
        {show('Address', agent.address)}
        {show('Notes', agent.notes)}
        {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
        {/* 115: one Edit (in the header); Delete sits on its own, at the foot of the page, away from Edit. Part E (RKS): Delete moves inside Edit */}
        {mayDelete && !rksFinal && (
          <div className="mt-8 rounded-btn border border-border px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Remove this agent</p>
            {!confirmDel ? (
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-text-2">
                <span>An agent that a booking uses cannot be deleted; set it to Inactive instead.</span>
                <button className="text-[13px] font-semibold text-accent-coral hover:underline" onClick={() => setConfirmDel(true)}><Trash2 size={13} className="mr-1 inline" />Delete agent</button>
              </div>
            ) : (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                <span>Delete {agent.name} for good?</span>
                <Button size="sm" variant="secondary" onClick={() => void del()}>Yes, delete</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmDel(false)}>Cancel</Button>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="space-y-4">
      {!isAdmin && <p className="rounded-btn bg-chip-customs-bg px-3 py-2 text-xs text-warning">Your changes go to Approvals and are saved when an Admin approves them.</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Legal name"><TextInput value={d.legal_name ?? ''} onChange={set('legal_name')} /></Field>
        <Field label="Short code"><TextInput value={d.code ?? ''} onChange={set('code')} /></Field>
        <Field label="Country"><CountrySelect value={d.country} onChange={(v) => setD((x) => ({ ...x, country: v }))} /></Field>
        <Field label="City"><TextInput value={d.city ?? ''} onChange={set('city')} /></Field>
        <Field label="Website"><TextInput value={d.website ?? ''} onChange={set('website')} /></Field>
        {rksFinal
          ? <Field label="Default currency"><Select value={d.default_currency ?? 'USD'} onChange={set('default_currency')}>{[...new Set([d.default_currency ?? 'USD', ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          : <Field label="Network or membership"><TextInput value={d.network ?? ''} onChange={set('network')} /></Field>}
        <Field label="Status" help={isAdmin ? "Needs review means an Admin has not yet checked this agent. Choosing Active marks it reviewed." : 'Only an Admin can mark an agent as reviewed.'}>
          <Select value={one} onChange={(e) => setOne(e.target.value as typeof one)}>
            <option value="Active" disabled={!isAdmin && agentStatus(agent) === 'Needs review'}>Active</option>
            <option value="Needs review" disabled={!isAdmin && agentStatus(agent) !== 'Needs review'}>Needs review</option>
            <option value="Inactive">Inactive</option>
          </Select>
        </Field>
      </div>
      {(!rksFinal || klParty) && <Field label="Linked party (Parties master)">
        <div className="space-y-1">
          <PartySearchField value={partyName} roles={['Exporter', 'Importer', 'Forwarder']} placeholder="Search this company's parties…" onSelect={(p) => { setD((x) => ({ ...x, party_id: p.id })); setPartyName(p.name) }} onClear={() => { setD((x) => ({ ...x, party_id: null })); setPartyName('') }} />
          <p className="text-[11px] text-muted">Invoices and bills for this agent are found through this link, never by name. {d.party_id ? <button type="button" className="font-semibold text-accent-coral hover:underline" onClick={() => { setD((x) => ({ ...x, party_id: null })); setPartyName('') }}>Remove the link</button> : null} Not in the list? <Link className="text-link hover:underline" to="/master/parties/new">Add the party in Master Data</Link> first.</p>
        </div>
      </Field>}
      <Field label="Address"><Textarea rows={2} value={d.address ?? ''} onChange={set('address')} /></Field>
      <Field label="Notes"><Textarea rows={3} value={d.notes ?? ''} onChange={set('notes')} /></Field>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void save()}>Save</Button>
        <Button size="sm" variant="ghost" onClick={() => { setD(agent); setEditing(false) }}>Cancel</Button>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
      {mayDelete && rksFinal && (
        <div className="mt-6 rounded-btn border border-border px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">Remove this agent</p>
          {!confirmDel ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-text-2">
              <span>An agent that a booking uses cannot be deleted; set it to Inactive instead.</span>
              <button className="text-[13px] font-semibold text-accent-coral hover:underline" onClick={() => setConfirmDel(true)}><Trash2 size={13} className="mr-1 inline" />Delete agent</button>
            </div>
          ) : (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              <span>Delete {agent.name} for good?</span>
              <Button size="sm" variant="secondary" onClick={() => void del()}>Yes, delete</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDel(false)}>Cancel</Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/* ── Contacts ──────────────────────────────────────────────────── */
interface Contact { id: string; name: string; role: string | null; email: string | null; phone: string | null; is_primary: boolean }
function ContactsTab({ agentId, canEdit, tags }: { agentId: string; canEdit: boolean; tags: string[] }) {
  const [rows, setRows] = useState<Contact[] | null>(null)
  const [edit, setEdit] = useState<Contact | 'new' | null>(null)
  const [d, setD] = useState({ name: '', role: 'Operations', email: '', phone: '', is_primary: false })
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('agent_contacts').select('id, name, role, email, phone, is_primary').eq('agent_id', agentId).order('is_primary', { ascending: false }).order('name')
    setRows((data as Contact[]) ?? [])
  }, [agentId])
  useEffect(() => { void load() }, [load])
  const open = (c: Contact | 'new') => { setEdit(c); setMsg(''); setD(c === 'new' ? { name: '', role: 'Operations', email: '', phone: '', is_primary: false } : { name: c.name, role: c.role ?? 'Operations', email: c.email ?? '', phone: c.phone ?? '', is_primary: c.is_primary }) }
  const save = async () => {
    if (!d.name.trim()) { setMsg('A name is required.'); return }
    const row = { name: d.name.trim(), role: tags.includes(d.role) ? d.role : tags[0], email: d.email.trim() || null, phone: d.phone.trim() || null, is_primary: d.is_primary }
    if (d.is_primary) await supabase.from('agent_contacts').update({ is_primary: false }).eq('agent_id', agentId)
    const { error } = edit === 'new' ? await supabase.from('agent_contacts').insert({ agent_id: agentId, ...row }) : await supabase.from('agent_contacts').update(row).eq('id', (edit as Contact).id)
    if (error) { setMsg(error.message); return }
    setEdit(null); await load()
  }
  const remove = async (id: string) => { const bad = await removeRow('agent_contacts', id); if (!bad) await load(); return bad }
  if (!rows) return <Loading />
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Contacts ({rows.length})</p>
        {canEdit && edit === null && <Button size="sm" variant="secondary" onClick={() => open('new')}><Plus size={13} /> Add contact</Button>}
      </div>
      <div className="overflow-x-auto rounded-card border border-border">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead><tr className="border-b border-border bg-surface-head text-[11px] uppercase tracking-wide text-muted"><th className="px-4 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">{tags === RKS_TAGS ? 'Tag' : 'Role'}</th><th className="px-3 py-2 font-medium">Email</th><th className="px-3 py-2 font-medium">Phone</th><th className="px-3 py-2 font-medium">Primary</th><th className="w-20" /></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-0">
                <td className="px-4 py-2.5 text-[13px] font-medium text-text">{c.name}</td><td className="px-3 py-2.5 text-xs">{c.role ?? '—'}</td>
                <td className="px-3 py-2.5 text-xs">{c.email ?? '—'}</td><td className="px-3 py-2.5 text-xs">{c.phone ?? '—'}</td>
                <td className="px-3 py-2.5 text-xs">{c.is_primary ? 'Yes' : ''}</td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">{canEdit && edit === null && <><button className="mr-2 text-muted hover:text-text" title="Edit" onClick={() => open(c)}><Pencil size={13} /></button><DeleteButton verb="Remove" what={c.name || 'this contact'} onConfirm={() => remove(c.id)} /></>}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-muted">No contacts yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit !== null && (
        <div className="grid grid-cols-1 gap-3 rounded-card border border-border bg-surface-head p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Name"><TextInput value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
          <Field label={tags === RKS_TAGS ? 'Tag' : 'Role'} help={tags === RKS_TAGS ? 'SOAs go to the Accounts contact. Nothing is sent automatically.' : undefined}><Select value={tags.includes(d.role) ? d.role : tags[0]} onChange={(e) => setD({ ...d, role: e.target.value })}>{tags.map((r) => <option key={r}>{r}</option>)}</Select></Field>
          <Field label="Email"><TextInput value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></Field>
          <Field label="Phone"><TextInput value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.is_primary} onChange={(e) => setD({ ...d, is_primary: e.target.checked })} /> Primary contact</label>
          <div className="flex gap-2 sm:col-span-2"><Button size="sm" onClick={() => void save()}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button></div>
        </div>
      )}
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}

/* ── Bookings ──────────────────────────────────────────────────── */
function BookingsTab({ rows }: { rows: AgentBooking[] | null }) {
  const { ffShipments, fetchFfShipments } = useDataStore()
  useEffect(() => { fetchFfShipments() }, [fetchFfShipments])
  const [type, setType] = useBackState('agent-bookings.type', '')
  const [status, setStatus] = useBackState('agent-bookings.status', '')
  const [stage, setStage] = useBackState('agent-bookings.stage', '')
  const [from, setFrom] = useBackState('rks-agent-detail.from', '')
  const [to, setTo] = useBackState('rks-agent-detail.to', '')
  const open = (dbId: string) => ffShipments.find((f) => f.dbId === dbId)?.id ?? dbId
  // 117: the stage list holds every lifecycle step any of this agent's bookings is at, in lifecycle order (furthest along last)
  const stages = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of rows ?? []) m.set(r.stage, Math.max(m.get(r.stage) ?? 0, r.pct))
    return [...m.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([k]) => k)
  }, [rows])
  if (!rows) return <Loading />
  const shown = rows.filter((r) => (!type || r.type === type) && (!status || r.status === status) && (!stage || r.stage === stage) && (!from || bookingDate(r) >= from) && (!to || bookingDate(r) <= to))
  const filtered = !!(type || status || stage || from || to)
  const csv = shown.map((r) => ({ 'Booking no.': r.ref, Type: r.type, POL: r.pol, POD: r.pod, Line: r.line, Containers: r.containers, Status: r.status, Stage: `${r.stage} (${r.pct}%)`, 'ETA/ETD': r.date ? fmtDate(r.date) : '', 'Booking date': fmtDate(bookingDate(r)) }))
  const box = 'w-full rounded-input border border-border bg-surface px-2 py-1.5 text-sm'
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
        <Select value={type} onChange={(e) => setType(e.target.value)} className="sm:w-32"><option value="">Import / Export</option><option>Import</option><option>Export</option></Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-32"><option value="">Any status</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>
        <Select value={stage} onChange={(e) => setStage(e.target.value)} className="col-span-2 sm:col-span-1 sm:w-52"><option value="">Any stage</option>{stages.map((s) => <option key={s}>{s}</option>)}</Select>
        <label className="text-[11px] text-muted">Booked from<DateBox value={from} onChange={(e) => setFrom(e.target.value)} className={`mt-0.5 sm:w-36 ${box}`} /></label>
        <label className="text-[11px] text-muted">to<DateBox value={to} onChange={(e) => setTo(e.target.value)} className={`mt-0.5 sm:w-36 ${box}`} /></label>
        {filtered && <button className="text-xs font-semibold text-link hover:underline sm:pb-2" onClick={() => { setType(''); setStatus(''); setStage(''); setFrom(''); setTo('') }}>Clear</button>}
        <div className="col-span-2 sm:ml-auto"><CsvButton filename="agent-bookings" rows={csv} label="Export to Excel" /></div>
      </div>
      <p className="text-xs text-muted">{shown.length} of {rows.length} bookings{filtered ? ' match' : ''}. Booking date is the booking request date, else the day the booking was made.</p>
      <div className="overflow-x-auto rounded-card border border-border">
        <table className="w-full min-w-[56rem] text-left text-sm">
          <thead><tr className="border-b border-border bg-surface-head text-[11px] uppercase tracking-wide text-muted">
            <th className="px-4 py-2 font-medium">Booking no.</th><th className="px-3 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">POL → POD</th><th className="px-3 py-2 font-medium">Line</th>
            <th className="px-3 py-2 text-right font-medium">Containers</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Stage</th><th className="px-3 py-2 font-medium">ETA / ETD</th><th className="px-3 py-2 font-medium">Booking date</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-surface-head">
                <td className="px-4 py-2.5 font-mono text-xs font-medium"><Link className="text-link hover:underline" to={`/freight/${open(r.id)}`}>{r.ref}</Link></td>
                <td className="px-3 py-2.5 text-xs">{r.type || '—'}</td><td className="px-3 py-2.5 text-xs">{r.pol || '—'} → {r.pod || '—'}</td><td className="px-3 py-2.5 text-xs">{r.line || '—'}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">{r.containers}</td><td className="px-3 py-2.5 text-xs">{r.status}</td><td className="px-3 py-2.5 text-xs">{r.stage} <span className="text-muted">· {r.pct}%</span></td>
                <td className="px-3 py-2.5 text-xs">{r.date ? fmtDate(r.date) : '—'}</td><td className="px-3 py-2.5 text-xs">{fmtDate(bookingDate(r))}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-sm text-muted">No bookings for this agent{rows.length ? ' with those filters' : ' yet'}.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
const STATUSES = ['Booked', 'Open', 'Hold', 'Closed', 'Cancelled']

/* ── Invoices & bills (Admin and Finance; the function refuses everyone else) ─────────────── */
interface Inv { id: string; doc_kind: string; type: string; reference: string; invoice_date: string; booking_ref: string | null; currency: string; subtotal: number; tax_total: number; grand_total: number; status: string; zoho_status: string | null }
function InvoicesTab({ agentId, linked }: { agentId: string; linked: boolean }) {
  const [rows, setRows] = useState<Inv[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void supabase.rpc('agent_invoices', { p_agent: agentId }).then(({ data, error }) => { if (error) setErr(error.message); setRows((data as Inv[]) ?? []) })
  }, [agentId])
  if (!linked) return <p className="rounded-btn bg-chip-customs-bg px-4 py-3 text-sm text-warning">Link this agent to its party to see invoices. Open the General tab, choose Edit and pick the party.</p>
  if (!rows) return <Loading />
  const kind = (r: Inv) => (r.type === 'AP' ? 'Purchase' : r.doc_kind === 'Credit Note' ? 'Credit Note' : r.doc_kind === 'Debit Note' ? 'Debit Note' : 'Sales')
  const totals = new Map<string, { t: number; x: number; g: number }>()
  for (const r of rows) { const e = totals.get(r.currency) ?? { t: 0, x: 0, g: 0 }; e.t += Number(r.subtotal); e.x += Number(r.tax_total); e.g += Number(r.grand_total); totals.set(r.currency, e) }
  return (
    <div className="space-y-3">
      {err && <p className="text-sm text-accent-coral">{err}</p>}
      <div className="overflow-x-auto rounded-card border border-border">
        <table className="w-full min-w-[52rem] text-left text-sm">
          <thead><tr className="border-b border-border bg-surface-head text-[11px] uppercase tracking-wide text-muted">
            <th className="px-4 py-2 font-medium">Type</th><th className="px-3 py-2 font-medium">Reference</th><th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Booking</th>
            <th className="px-3 py-2 text-right font-medium">Taxable</th><th className="px-3 py-2 text-right font-medium">Tax</th><th className="px-3 py-2 text-right font-medium">Total</th><th className="px-3 py-2 font-medium">Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <td className="px-4 py-2.5 text-xs font-semibold">{kind(r)}</td><td className="px-3 py-2.5 text-xs">{r.reference}</td><td className="px-3 py-2.5 text-xs">{fmtDate(r.invoice_date)}</td><td className="px-3 py-2.5 text-xs">{r.booking_ref ?? '—'}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">{money(Number(r.subtotal))}</td><td className="px-3 py-2.5 text-right font-mono text-xs">{money(Number(r.tax_total))}</td><td className="px-3 py-2.5 text-right font-mono text-xs">{r.currency} {money(Number(r.grand_total))}</td>
                <td className="px-3 py-2.5 text-xs">{r.zoho_status === 'Paid' || r.status === 'Paid' ? 'Paid' : r.zoho_status ? 'Linked to Zoho' : r.status === 'Draft' ? 'Draft' : r.doc_kind}</td>
              </tr>
            ))}
            {[...totals.entries()].map(([cur, v]) => (
              <tr key={cur} className="border-t-2 border-border bg-surface-head font-semibold">
                <td className="px-4 py-2 text-xs" colSpan={4}>Total ({cur})</td><td className="px-3 py-2 text-right font-mono text-xs">{money(v.t)}</td><td className="px-3 py-2 text-right font-mono text-xs">{money(v.x)}</td><td className="px-3 py-2 text-right font-mono text-xs">{cur} {money(v.g)}</td><td />
              </tr>
            ))}
            {rows.length === 0 && !err && <tr><td colSpan={8} className="px-4 py-8 text-center text-sm text-muted">No invoices or bills for this agent.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ── Documents ─────────────────────────────────────────────────── */
interface DocFile { id: string; slot: string; version: number; file_name: string; storage_path: string; uploaded_by_name: string | null; uploaded_at: string }
const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_')
function DocumentsTab({ agentId, canUpload, isAdmin }: { agentId: string; canUpload: boolean; isAdmin: boolean }) {
  const [rows, setRows] = useState<DocFile[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const [del, setDel] = useState<{ id: string; reason: string } | null>(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('agent_doc_files').select('id, slot, version, file_name, storage_path, uploaded_by_name, uploaded_at').eq('agent_id', agentId).order('version', { ascending: false })
    setRows((data as DocFile[]) ?? [])
  }, [agentId])
  useEffect(() => { void load() }, [load])
  const upload = async (slot: string, files: File[]) => {
    if (files.length === 0) return
    for (const f of files) {
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(f.type)) { setMsg(`${f.name}: only PDF, JPG or PNG files can be uploaded.`); return }
      if (f.size > 20 * 1024 * 1024) { setMsg(`${f.name}: a file can be at most 20 MB.`); return }
    }
    setBusy(slot); setMsg('')
    const tenant = useAuthStore.getState().activeCompanyId
    for (const f of files) {
      const path = `${tenant}/agents/${agentId}/${slot}/${Date.now()}-${safeName(f.name)}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, f, { contentType: f.type, upsert: false })
      if (up.error) { setMsg(up.error.message); setBusy(''); return }
      const { error } = await supabase.rpc('add_agent_doc_file', { p_agent: agentId, p_slot: slot, p_path: path, p_name: f.name, p_size: f.size, p_type: f.type })
      if (error) { setMsg(error.message); setBusy(''); return }
    }
    setBusy(''); setMsg(`${files.length} file${files.length === 1 ? '' : 's'} added.`); await load()
  }
  const view = async (f: DocFile, download = false) => {
    const { data, error } = await supabase.storage.from('ff-doc-files').createSignedUrl(f.storage_path, 120, download ? { download: f.file_name } : undefined)
    if (error || !data) { setMsg('Could not open that file.'); return }
    window.open(data.signedUrl, '_blank')
  }
  const remove = async () => {
    if (!del) return
    const { error } = await supabase.rpc('delete_agent_doc_file', { p_id: del.id, p_reason: del.reason })
    if (error) { setMsg(error.message); return }
    setDel(null); await load()
  }
  if (!rows) return <Loading />
  return (
    <div className="space-y-3">
      {SLOTS.map(([key, label]) => {
        const mine = rows.filter((r) => r.slot === key)
        const latest = mine[0]
        return (
          <div key={key} className="rounded-card border border-border p-3">
            <div className="flex flex-wrap items-center gap-3">
              <FileText size={15} className="text-muted" />
              <p className="min-w-[9rem] text-sm font-medium text-text">{label}</p>
              <span className={`rounded-badge px-2 py-0.5 text-[11px] font-semibold ${latest ? 'bg-chip-delivered-bg text-success' : 'bg-surface-head text-muted'}`}>{latest ? `v${latest.version}` : 'Nothing yet'}</span>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {latest && <Button size="sm" variant="ghost" onClick={() => void view(latest)}><Eye size={13} /> View</Button>}
                {latest && <Button size="sm" variant="ghost" onClick={() => void view(latest, true)}><Download size={13} /> Download</Button>}
                {canUpload && (
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-btn border border-border bg-surface px-3 py-1.5 text-xs font-medium hover:bg-surface-head">
                    <Upload size={13} /> {busy === key ? 'Uploading…' : 'Upload'}
                    <input type="file" multiple className="hidden" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => { void upload(key, Array.from(e.target.files ?? [])); e.target.value = '' }} />
                  </label>
                )}
              </div>
            </div>
            {mine.length > 0 && (
              <div className="mt-2 space-y-1 rounded-btn bg-surface-head p-2.5">
                {mine.map((v) => (
                  <div key={v.id} className="flex flex-wrap items-center gap-2 text-[12px]">
                    <span className="w-8 font-mono text-muted">v{v.version}</span>
                    <span className="min-w-0 flex-1 truncate">{v.file_name}</span>
                    <span className="text-muted">{v.uploaded_by_name ?? '—'} · {fmtDateTime(v.uploaded_at)}</span>
                    <button className="text-muted hover:text-text" onClick={() => void view(v)} title="View"><Eye size={12} /></button>
                    {isAdmin && <button className="text-muted hover:text-accent-coral" onClick={() => setDel({ id: v.id, reason: '' })} title="Delete"><Trash2 size={12} /></button>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
      {del && (
        <div className="flex flex-wrap items-center gap-2 rounded-btn border border-border bg-surface-head/50 p-3 text-sm">
          <TextInput value={del.reason} onChange={(e) => setDel({ ...del, reason: e.target.value })} placeholder="Reason for deleting (required)" className="min-w-[16rem] flex-1" />
          <Button size="sm" variant="secondary" disabled={!del.reason.trim()} onClick={() => void remove()}>Delete document</Button>
          <Button size="sm" variant="ghost" onClick={() => setDel(null)}>Cancel</Button>
        </div>
      )}
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </div>
  )
}

/* ── Activity ──────────────────────────────────────────────────── */
interface Event { at: string; text: string; kind: string }
function ActivityTab({ agent, bookings, canSeeInvoices }: { agent: AgentRow; bookings: AgentBooking[]; canSeeInvoices: boolean }) {
  const [events, setEvents] = useState<Event[] | null>(null)
  const [note, setNote] = useState('')
  const [page, setPage] = useBackState('agent-activity.page', 0)
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const ev: Event[] = bookings.map((b) => ({ at: b.created, kind: 'Booking', text: `Booking ${b.ref} created with this agent` }))
    const ids = bookings.map((b) => b.id)
    const [notes, ticks, approvals, invs] = await Promise.all([
      supabase.from('agent_notes').select('note, by_name, created_at').eq('agent_id', agent.id).order('created_at', { ascending: false }).limit(200),
      ids.length ? supabase.from('ff_lifecycle_ticks').select('ff_shipment_id, step_name, done_on, ticked_at, ticked_by_name').in('ff_shipment_id', ids.slice(0, 200)).is('unticked_at', null).limit(500) : Promise.resolve({ data: [] }),
      supabase.from('approvals').select('summary, requested_by, status, created_at').eq('entity_type', 'master_change').eq('entity_id', agent.id).limit(100),
      canSeeInvoices ? supabase.rpc('agent_invoices', { p_agent: agent.id }) : Promise.resolve({ data: [] }),
    ])
    for (const n of (notes.data as { note: string; by_name: string | null; created_at: string }[]) ?? []) ev.push({ at: n.created_at, kind: 'Note', text: `${n.note} — ${n.by_name ?? 'someone'}` })
    const refOf = new Map(bookings.map((b) => [b.id, b.ref]))
    for (const t of (ticks.data as { ff_shipment_id: string; step_name: string; done_on: string; ticked_at: string; ticked_by_name: string | null }[]) ?? []) ev.push({ at: t.ticked_at ?? t.done_on, kind: 'Lifecycle', text: `${refOf.get(t.ff_shipment_id) ?? 'Booking'}: ${t.step_name} ticked for ${fmtDate(t.done_on)}${t.ticked_by_name ? ` by ${t.ticked_by_name}` : ''}` })
    for (const a of (approvals.data as { summary: string; requested_by: string; status: string; created_at: string }[]) ?? []) ev.push({ at: a.created_at, kind: 'Master change', text: `${a.summary} (${a.status}) — ${a.requested_by}` })
    for (const i of (invs.data as Inv[]) ?? []) ev.push({ at: i.invoice_date, kind: 'Invoice', text: `${i.reference} · ${i.doc_kind} · ${i.currency} ${money(Number(i.grand_total))}` })
    ev.sort((a, b) => b.at.localeCompare(a.at))
    setEvents(ev)
  }, [agent.id, bookings, canSeeInvoices])
  useEffect(() => { void load() }, [load])
  const add = async () => {
    if (!note.trim()) return
    const { error } = await supabase.from('agent_notes').insert({ tenant_id: agent.tenant_id, agent_id: agent.id, note: note.trim() })
    if (error) { setMsg(error.message); return }
    setNote(''); setMsg(''); await load()
  }
  if (!events) return <Loading />
  const shown = events.slice(page * PAGE, (page + 1) * PAGE)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note about this agent" className="min-w-[18rem] flex-1" />
        <Button size="sm" disabled={!note.trim()} onClick={() => void add()}>Add note</Button>
      </div>
      {msg && <p className="text-xs text-accent-coral">{msg}</p>}
      <ul className="divide-y divide-row-line rounded-card border border-border">
        {shown.map((e, i) => (
          <li key={i} className="flex flex-wrap items-start gap-3 px-4 py-2.5 text-sm">
            <span className="w-36 shrink-0 text-xs text-muted">{fmtDateTime(e.at)}</span>
            <span className="w-24 shrink-0 text-[11px] font-semibold uppercase text-muted">{e.kind}</span>
            <span className="min-w-0 flex-1 text-[13px] text-text">{e.text}</span>
          </li>
        ))}
        {events.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">Nothing yet.</li>}
      </ul>
      {events.length > PAGE && (
        <div className="flex items-center gap-2 text-xs">
          <Button size="sm" variant="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Button>
          <span className="text-muted">{page * PAGE + 1}–{Math.min((page + 1) * PAGE, events.length)} of {events.length}</span>
          <Button size="sm" variant="ghost" disabled={(page + 1) * PAGE >= events.length} onClick={() => setPage(page + 1)}>Older</Button>
        </div>
      )}
    </div>
  )
}

/* ── SOA (Admin only): this agent's months; each opens the month screen ───────────────────────── */
function SoaTab({ agentId }: { agentId: string }) {
  const rks = useCompanyKind() === 'rks' // RKS has no statement lines: an open month's net is on its SOA page
  const navigate = useNavigate()
  const [rows, setRows] = useState<{ id: string; month: string; status: string; opening: number | null; net: number | null; lines: number }[] | null>(null)
  const [month, setMonth] = useBackState('rks-agent-detail.month', new Date().toISOString().slice(0, 7))
  const [msg, setMsg] = useState('')
  const [yearEnd, setYearEnd] = useState<{ id: string; name: string }[] | null>(null)
  useEffect(() => {
    void (async () => {
      const { data: ms } = await supabase.from('soa_months').select('id, month, status, opening_balance, net_payable').eq('agent_id', agentId).order('month', { ascending: false }).limit(60)
      const months = (ms as { id: string; month: string; status: string; opening_balance: number | null; net_payable: number | null }[]) ?? []
      const sums = new Map<string, { net: number; n: number }>()
      if (months.length) {
        const { data: ls } = await supabase.from('soa_lines').select('month_id, kind, billed_usd').in('month_id', months.map((m) => m.id)).limit(50000)
        for (const l of (ls as { month_id: string; kind: string; billed_usd: number }[]) ?? []) { const e = sums.get(l.month_id) ?? { net: 0, n: 0 }; e.net += (l.kind === 'collection' ? 1 : -1) * Number(l.billed_usd); e.n++; sums.set(l.month_id, e) }
      }
      setRows(months.map((m) => ({ id: m.id, month: m.month, status: m.status, opening: m.opening_balance === null ? null : Number(m.opening_balance), net: m.status === 'Finalised' || m.status === 'Completed' ? (m.net_payable === null ? null : Number(m.net_payable)) : m.opening_balance === null ? null : Math.round(((sums.get(m.id)?.net ?? 0) + Number(m.opening_balance)) * 100) / 100, lines: sums.get(m.id)?.n ?? 0 })))
    })()
  }, [agentId])
  const open = async () => {
    setMsg('')
    const { error } = await supabase.rpc('soa_open', { p_agent: agentId, p_month: `${month}-01` })
    if (error) { setMsg(error.message); return }
    navigate(`/soa/${agentId}/${month}`)
  }
  if (!rows) return <Loading />
  return (
    <div className="space-y-3">
      {yearEnd && <YearEndDialog agents={yearEnd} agentId={yearEnd[0].id} onClose={() => setYearEnd(null)} />}
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="rounded-input border border-border bg-surface px-3 py-1.5 text-sm" />
        <Button size="sm" onClick={() => void open()}>Open this month</Button>
        <Link to="/soa" className="text-xs text-link hover:underline">All SOA reports</Link>
        <Button size="sm" variant="secondary" onClick={async () => { const { data } = await supabase.from('agents').select('name').eq('id', agentId).maybeSingle(); setYearEnd([{ id: agentId, name: (data as { name: string } | null)?.name ?? 'Agent' }]) }}>Year-end statement</Button>
        {msg && <span className="text-xs text-accent-coral">{msg}</span>}
      </div>
      <div className="overflow-x-auto rounded-card border border-border">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead><tr className="border-b border-border bg-surface-head text-[11px] uppercase tracking-wide text-muted"><th className="px-4 py-2 font-medium">Month</th><th className="px-3 py-2 font-medium">Status</th>{!rks && <th className="px-3 py-2 text-right font-medium">Lines</th>}<th className="px-3 py-2 text-right font-medium">Brought forward (USD)</th><th className="px-3 py-2 text-right font-medium">Net payable (USD)</th><th className="px-3 py-2" /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-surface-head">
                <td className="px-4 py-2.5 text-[13px] font-medium">{r.month.slice(0, 7)}</td><td className="px-3 py-2.5 text-xs">{r.status}</td>
                {!rks && <td className="px-3 py-2.5 text-right font-mono text-xs">{r.lines}</td>}<td className="px-3 py-2.5 text-right font-mono text-xs">{r.opening === null ? '—' : money(r.opening)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs font-semibold">{r.status === 'Finalised' || r.status === 'Completed' ? (r.net === null ? '—' : money(r.net)) : rks ? 'open' : r.net === null ? '— (so far)' : `${money(r.net)} (so far)`}</td>
                <td className="px-3 py-2.5 text-right"><Link className="text-xs font-semibold text-link hover:underline" to={`/soa/${agentId}/${r.month.slice(0, 7)}`}>Open</Link></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-muted">No SOA month for this agent yet. Open one above.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ── Audit log (Admin) ─────────────────────────────────────────── */
function AuditTab({ agentId }: { agentId: string }) {
  const [rows, setRows] = useState<{ id: string; action: string; changed_at: string; actor_role: string | null; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }[] | null>(null)
  useEffect(() => {
    void supabase.from('audit_log').select('id, action, changed_at, actor_role, old_data, new_data').eq('table_name', 'agents').eq('record_id', agentId).order('changed_at', { ascending: false }).limit(200).then(({ data }) => setRows((data as never) ?? []))
  }, [agentId])
  if (!rows) return <Loading />
  const diff = (o: Record<string, unknown> | null, n: Record<string, unknown> | null) => {
    const keys = [...new Set([...Object.keys(o ?? {}), ...Object.keys(n ?? {})])].filter((k) => k !== 'updated_at' && JSON.stringify(o?.[k]) !== JSON.stringify(n?.[k]))
    const lines = keys.map((k) => ({ k, text: `${k}: ${o?.[k] == null ? '—' : String(o[k])} → ${n?.[k] == null ? '—' : String(n[k])}` }))
    return hideMoneyDiffs(lines, (d) => d.k, (line) => ({ k: line, text: line })).map((d) => d.text)
  }
  return (
    <ul className="divide-y divide-row-line rounded-card border border-border">
      {rows.map((r) => (
        <li key={r.id} className="px-4 py-2.5 text-sm">
          <p className="text-xs text-muted">{fmtDateTime(r.changed_at)} · {r.action} · {r.actor_role ?? '—'}</p>
          {r.action === 'UPDATE' ? <ul className="mt-1 space-y-0.5 text-[13px] text-text">{diff(r.old_data, r.new_data).map((d) => <li key={d}>{d}</li>)}</ul> : <p className="mt-1 text-[13px] text-text">{r.action === 'INSERT' ? 'Agent created' : 'Agent deleted'}</p>}
        </li>
      ))}
      {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">No changes recorded.</li>}
    </ul>
  )
}
