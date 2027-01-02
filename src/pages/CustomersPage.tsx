import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { BackLink } from '../components/ui/BackLink'
import { PageHeader } from '../components/ui/PageHeader'
import { Users2, CheckCircle2, Globe2, AlertTriangle, ShieldAlert, CalendarCheck2, FileWarning } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { StatKpi } from '../components/ui/StatKpi'
import { CsvButton } from '../components/ui/CsvButton'
import { Badge } from '../components/ui/Badge'
import { CustomerDetail } from '../components/customers/CustomerDetail'
import { useDataStore } from '../store/useDataStore'
import type { CustomerRecord } from '../lib/types'
import { missingDetails, MISSING_KEYS, type MissingKey, type MissingDetail } from '../lib/partyMissing'
import { CUSTOMER_TONE as STATUS_TONE } from '../lib/statusTone'
import * as kpi from '../lib/kpi'
import { useCompanyKind, useFfKind, useRksLook } from '../lib/company'
import { laterDay, loadNvoccCounts, NO_NV, type NvCounts } from '../lib/nvoccCounts'
import { financialYear } from '../lib/agents'
import { MasterExcelButton } from '../components/masters/MasterExcelButton'
import { useCurrentUser } from '../store/useAuthStore'
import { supabase } from '../lib/supabaseClient'
import { fmtDate, fmtDateTime } from '../lib/dates'
import { Pager, usePaging } from '../components/list/Pager'
import { ColumnChooser } from '../components/list/ColumnChooser'
import { useSavedColumns } from '../components/list/useSavedColumns'
import { Button } from '../components/ui/Button'
import { Plus } from 'lucide-react'
import { useAccess } from '../lib/access'
import { AddCustomerAgentForm } from '../components/masters/AddCustomerAgentForm'
import { useBackState } from '../lib/backState'
import { rowKeys } from '../lib/tabArrows'

/** 17 Dec (SQL 1275): what a party is missing (GSTIN, IEC, address, state, email); replaces the old "KYC" (IEC + GSTIN) mark. */
const missingOf = (c: CustomerRecord) => missingDetails({ ...c, address: c.billingAddress })

export function CustomersPage({ fromMaster = false }: { fromMaster?: boolean } = {}) {
  const { customers: allCustomersRaw, fetchCustomers, ffShipments, fetchFfShipments } = useDataStore()
  // RKS: credit is handled outside the ERP (I2), so no credit limit and no credit requests are shown
  const rks = useFfKind() === 'rks' // KP5: follows the RKS rules switch
  // Part E (final decisions): the RKS company's Parties list (Master Data > Parties). Kinetic keeps the list as it was.
  const rksFinal = rks // KR4: the final Parties page at RKS and Kinetic
  const rksOnly = useCompanyKind() === 'rks' // Ameya 19 Dec: at RKS the Parties master reads Customers
  const navigate = useNavigate()
  // Part E: the Agent tag comes off parties (SQL 1181 removes it; until then the list simply does not show it)
  const allCustomers = useMemo(() => rksFinal ? allCustomersRaw.map((c) => (c.tags ?? []).includes('Agent') ? { ...c, tags: (c.tags ?? []).filter((t) => t !== 'Agent') } : c) : allCustomersRaw, [allCustomersRaw, rksFinal])
  // bug 2: a search box over name, code and GSTIN
  const [q, setQ] = useBackState('customers.q', '')
  // 12 Dec (Siddharth 26): on RKS, Parties and Customers are one list with one count; the party's role tags filter it
  const [roleF, setRoleF] = useBackState('customers.roleF', '')
  const [missingTax, setMissingTax] = useBackState('customers.missingTax', false)
  // 17 Dec: the missing-details chips ('' = off, 'any' = anything missing, or one detail)
  const [missingF, setMissingF] = useBackState<'' | 'any' | MissingKey>('customers.missingF', '')
  const missingMap = useMemo(() => new Map(allCustomers.map((c) => [c.id, missingOf(c)])), [allCustomers])
  const missingCount = useMemo(() => {
    const m = new Map<string, number>([['any', 0]])
    for (const list of missingMap.values()) {
      if (list.length) m.set('any', (m.get('any') ?? 0) + 1)
      for (const d of list) m.set(d.key, (m.get(d.key) ?? 0) + 1)
    }
    return m
  }, [missingMap])
  const roleCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of allCustomers) for (const t of c.tags ?? []) m.set(t, (m.get(t) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [allCustomers])
  const customers = useMemo(() => {
    const n = q.trim().toLowerCase()
    let list = allCustomers
    if (rks && roleF === '__none') list = list.filter((c) => !(c.tags ?? []).length)
    else if (rks && roleF) list = list.filter((c) => (c.tags ?? []).includes(roleF))
    if (rksFinal && missingF) list = list.filter((c) => { const m = missingMap.get(c.id) ?? []; return missingF === 'any' ? m.length > 0 : m.some((d) => d.key === missingF) })
    else if (!rksFinal && rks && missingTax) list = list.filter((c) => /^india$/i.test(String(c.country ?? '').trim()) && (!c.pan || !c.gstin))
    return n ? list.filter((c) => [c.displayName, c.legalName, c.code, c.gstin, c.pan].some((v) => String(v ?? '').toLowerCase().includes(n))) : list
  }, [allCustomers, q, rks, rksFinal, roleF, missingTax, missingF, missingMap])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const user = useCurrentUser()
  const access = useAccess()
  const isAdmin = user?.role === 'admin'
  const canMoney = rks && access.can('acc.invoices.view')
  const canAdd = rks && (isAdmin || access.can('cust.add.use'))
  const [adding, setAdding] = useState(false)
  const [addMsg, setAddMsg] = useState('')
  const fullId = useParams().id ?? null
  const noOwner = useRksLook() // F4: RKS has no sales owners
  // P3: the columns that fit show by default, the rest sit behind the Columns picker (remembered per person)
  const COLS = useMemo(() => [
    { key: 'code', label: 'Code' }, ...(rks ? [{ key: 'city', label: 'City' }] : []), { key: 'industry', label: 'Industry' },
    ...(rks ? [] : [{ key: 'credit', label: 'Credit limit' }]),
    { key: 'portal', label: 'Portal' },
    ...(noOwner ? [] : [{ key: 'owner', label: 'Sales owner' }]),
    ...(rks ? [{ key: 'open', label: 'Open' }, { key: 'bookings', label: 'Bookings (all time)' }, { key: 'last', label: 'Last booking' }, ...(canMoney ? [{ key: 'owed', label: 'Outstanding' }] : [])] : []),
    ...(rksFinal ? [{ key: 'fy', label: 'Bookings this FY' }, { key: 'kyc', label: 'Missing details' }] : []),
    { key: 'status', label: 'Status' },
  ], [rks, rksFinal, noOwner, canMoney])
  const allKeys = COLS.map((c) => c.key)
  // Part E: default columns Name with roles, City, Bookings this FY, Last booking, KYC, Status (code hidden, still searchable)
  const [visible, setVisible] = useSavedColumns(rksFinal ? 'parties-final' : 'customers', allKeys, rksFinal ? ['city', 'fy', 'last', 'kyc', 'status'] : rks ? ['city', 'open', 'bookings', 'owed', 'status'] : allKeys)
  const show = (k: string) => visible.includes(k)

  // Bug 38: the counts and the "not linked" check wait for both lists, so the page does not show 0 and then the real number
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    let live = true
    void Promise.allSettled([fetchCustomers({ allParties: rks }), rks ? fetchFfShipments() : Promise.resolve()]).then(() => { if (live) setLoaded(true) })
    return () => { live = false }
  }, [fetchCustomers, fetchFfShipments, rks])
  const kv = (n: number) => (loaded ? n : '…')

  // R0: a party's role belongs to each booking, not to the party. Importer where they are the customer on an import, Shipper where they are on an export.
  const [nv, setNv] = useState<NvCounts>(NO_NV) // Kinetic: its NVOCC bookings (SQL 4041)
  const kinetic = useCompanyKind() === 'kinetic'
  useEffect(() => { if (!kinetic) return; let live = true; void loadNvoccCounts().then((c) => { if (live) setNv(c) }); return () => { live = false } }, [kinetic])
  const roleText = (c: { id: string; roles: string[] }) => {
    if (!rks) return c.roles.join(' · ')
    const r = new Set<string>()
    for (const f of ffShipments) {
      if (f.customerId === c.id || f.bookingPartyId === c.id) r.add(f.bookingType === 'Export' ? 'Shipper' : 'Importer')
      else if (f.shipperPartyId === c.id) r.add('Shipper')
    }
    const n = nv.parties.get(c.id); if (n?.imp) r.add('Importer'); if (n?.exp) r.add('Shipper')
    return r.size ? [...r].sort().join(' · ') : 'No bookings yet'
  }

  // F5: each customer's real bookings, from the booking party link. Test, deleted and child bookings are left out.
  const bookingsOf = useMemo(() => {
    const m = new Map<string, typeof ffShipments>()
    for (const f of ffShipments) {
      // full check bug 4: a booking that names the customer but has no booking party link still counts for that customer
      const pid = f.bookingPartyId || f.customerId
      if (f.isTest || f.parentId || !pid) continue
      const a = m.get(pid) ?? []
      a.push(f)
      m.set(pid, a)
    }
    for (const a of m.values()) a.sort((x, y) => String(y.createdAt ?? '').localeCompare(String(x.createdAt ?? '')))
    return m
  }, [ffShipments])
  // B4: the number and the last date come from rks_customer_booking_stats, the same count Reports use
  const [stat, setStat] = useState<Map<string, { n: number; last: string | null; open: number }>>(new Map())
  // Redesign 23: City column. Bug list 13 Dec #1: the city comes with the party row itself (the old separate read was not company-scoped and stopped at 1000 rows, so this company's parties came back with no city).
  useEffect(() => {
    if (!rks) return
    void Promise.resolve(supabase.rpc('rks_customer_booking_stats')).then(({ data: d }) => setStat(new Map(((d as { party_id: string; bookings_total: number; open_bookings: number; last_booking: string | null }[]) ?? []).map((r) => [r.party_id, { n: r.bookings_total, last: r.last_booking, open: r.open_bookings }]))))
  }, [rks, ffShipments.length])
  // 11 Dec (Siddharth): Outstanding = every unpaid issued Tax Invoice, INR and USD kept apart, from the ERP's own invoices (never Zoho). Drafts and proformas do not count.
  const [owed, setOwed] = useState<Map<string, { inr: number; usd: number }>>(new Map())
  useEffect(() => {
    if (!rks || !canMoney) return
    void Promise.resolve(supabase.from('invoices').select('party_id,currency,grand_total,total_inr').eq('doc_kind', 'Tax Invoice').is('paid_at', null).is('deleted_at', null).eq('is_test', false)
      .not('status', 'in', '("Draft","Cancelled","Void","Paid")').limit(20000)).then(({ data: d }) => {
      const m = new Map<string, { inr: number; usd: number }>()
      for (const r of (d as { party_id: string | null; currency: string | null; grand_total: number | null; total_inr: number | null }[]) ?? []) {
        if (!r.party_id) continue
        const a = m.get(r.party_id) ?? { inr: 0, usd: 0 }
        if ((r.currency || 'INR') === 'USD') a.usd += Number(r.grand_total ?? 0); else a.inr += Number(r.total_inr ?? r.grand_total ?? 0)
        m.set(r.party_id, a)
      }
      setOwed(m)
    })
  }, [rks, canMoney])
  const owedText = (id: string) => {
    const a = owed.get(id)
    if (!a || (!a.inr && !a.usd)) return '—'
    return [a.inr ? `₹${a.inr.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '', a.usd ? `$${a.usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : ''].filter(Boolean).join(' + ')
  }
  const countOf = (id: string) => (stat.get(id)?.n ?? bookingsOf.get(id)?.length ?? 0) + (nv.parties.get(id)?.total ?? 0)
  const lastBooking = (id: string) => laterDay(stat.get(id)?.last ?? bookingsOf.get(id)?.[0]?.createdAt, nv.parties.get(id)?.last)
  // Part E: bookings made this financial year (India time), from the same booking rows as the list
  const fyOf = useMemo(() => {
    const fy = financialYear()
    const m = new Map<string, number>()
    for (const [pid, list] of bookingsOf) {
      const n = list.filter((f) => { const d = f.createdAt ? new Date(new Date(f.createdAt).getTime() + 330 * 60000).toISOString().slice(0, 10) : ''; return d >= fy.start && d <= fy.end }).length
      if (n) m.set(pid, n)
    }
    for (const [pid, n] of nv.parties) if (n.fy) m.set(pid, (m.get(pid) ?? 0) + n.fy)
    return m
  }, [bookingsOf, nv])
  // Part E: newest last booking first; parties with no booking follow, by name
  const sorted = useMemo(() => !rksFinal ? customers : [...customers].sort((a, b) => String(lastBooking(b.id) ?? '').localeCompare(String(lastBooking(a.id) ?? '')) || (a.displayName || a.legalName).localeCompare(b.displayName || b.legalName)),
    [customers, rksFinal, stat, bookingsOf, nv]) // eslint-disable-line react-hooks/exhaustive-deps
  const paging = usePaging(sorted, rksFinal ? 'parties-final' : 'customers', rksFinal ? 50 : 15)
  // bookings whose booking party is missing, or is not in the Customers list: Admin links them by hand
  const customerIds = useMemo(() => new Set(allCustomers.map((c) => c.id)), [allCustomers]) // bug 53: all customers, not only the ones the search shows
  const unmatched = useMemo(
    () => ffShipments.filter((f) => { const pid = f.bookingPartyId || f.customerId; return !f.isTest && !f.parentId && (!pid || !customerIds.has(pid)) }),
    [ffShipments, customerIds],
  )
  const [linkMsg, setLinkMsg] = useState('')
  // a booking with an invoice or an approved proforma takes a customer only with a reason (SQL 4040); the link is the reason
  const linkedWhy = () => `Linked to the customer in the Customers list, ${fmtDateTime(new Date().toISOString())}`
  const link = async (f: { dbId?: string }, partyId: string) => {
    if (!f.dbId || !partyId) return
    const { error } = await supabase.from('ff_shipments').update({ booking_party_id: partyId, edit_reason: linkedWhy() }).eq('id', f.dbId)
    setLinkMsg(error ? error.message : 'Linked.')
    if (!error) void fetchFfShipments()
  }
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(ltd|limited|pvt|private|llp|inc|co|company)\b/g, '').replace(/\s+/g, ' ').trim()
  const matchByName = async () => {
    const byName = new Map<string, string[]>()
    for (const c of customers) for (const n of [c.legalName, c.displayName]) if (n) byName.set(norm(n), [...new Set([...(byName.get(norm(n)) ?? []), c.id])])
    let ok = 0
    for (const f of unmatched) {
      const ids = byName.get(norm(f.customerName ?? ''))
      if (f.dbId && ids?.length === 1) { const { error } = await supabase.from('ff_shipments').update({ booking_party_id: ids[0], edit_reason: linkedWhy() }).eq('id', f.dbId); if (!error) ok++ }
    }
    setLinkMsg(`${ok} booking${ok === 1 ? '' : 's'} matched by name. ${unmatched.length - ok} left for you to link by hand.`)
    if (ok) void fetchFfShipments()
  }

  const full = fullId ? customers.find((c) => c.id === fullId) ?? null : null

  const kpis = useMemo(() => ({
    total: customers.length,
    active: kpi.customersActive(customers).length,
    portalEnabled: kpi.customersPortalEnabled(customers).length,
    pendingCredit: kpi.customersPendingCredit(customers).length,
    blacklisted: kpi.customersBlacklisted(customers).length,
  }), [customers])

  const customerRows = useMemo(
    () =>
      customers.map((c) => ({
        Code: c.code,
        Name: c.displayName || c.legalName,
        Industry: c.industry,
        'Portal Enabled': c.portalEnabled ? 'Yes' : 'No',
        ...(noOwner ? {} : { 'Sales Owner': c.salesOwner }),
        ...(rks ? { Bookings: countOf(c.id), 'Last booking': lastBooking(c.id)?.slice(0, 10) ?? '', ...(canMoney ? { Outstanding: owedText(c.id) } : {}) } : {}),
        Status: c.status,
      })),
    [customers, noOwner, rks, bookingsOf], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // The full page of one customer (opened from "Open full page" in the list)
  if (fullId) {
    return (
      <div className="space-y-4">
        {rksFinal ? <BackLink to={access.can('master.parties.view') ? '/master/parties' : '/customers?list=parties'} className="text-xs font-medium text-link hover:underline">← Parties</BackLink>
          : <BackLink to="/customers?list=parties" className="text-xs font-medium text-link hover:underline">← All customers</BackLink>}
        {full ? <CustomerDetail customer={full} /> : <p className="text-sm text-muted">{customers.length === 0 ? 'Loading…' : 'That customer was not found.'}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {fromMaster && <BackLink to="/master" className="text-xs font-medium text-link hover:underline">← Master Data</BackLink>}
      <PageHeader title={rksFinal ? (rksOnly ? 'Customers' : 'Parties') : rks ? 'Parties and customers' : 'Customers'} subtitle={rksFinal ? undefined : rks ? <>
          One list of every party RKS deals with: customers, shippers, consignees, notify parties and agents. A party's roles are tags on it;
          use the role filter to narrow the list. Merged duplicates are left out, and their old names stay on the kept party as aliases.
        </> : <>
          Every party in the shared Parties master that we deal with as a customer, with the
          commercial terms this company has agreed with them. Credit, portal access and terms are
          held per company; the firm's legal identity is shared. Terms drive bookings, invoicing
          and what each customer's portal users can see and do.
        </>} actions={(canAdd || (rks && isAdmin)) ? <div className="flex flex-wrap gap-2">
          {rks && isAdmin && <Link to="/master/parties/merge" className="inline-flex items-center rounded-input border border-border px-3 py-1.5 text-sm font-medium text-text hover:bg-surface-head">Find duplicates and merge</Link>}
          {canAdd && <Button onClick={() => setAdding((v) => !v)}><Plus size={15} /> Add new</Button>}
        </div> : undefined} />
      {adding && <AddCustomerAgentForm kind="customer" isAdmin={isAdmin} onCancel={() => setAdding(false)} onDone={(m) => { setAdding(false); setAddMsg(m); void fetchCustomers({ allParties: rks }) }} />}
      {addMsg && <p className="text-xs text-muted">{addMsg}</p>}

      {/* KPI row. Part E: Total, Booked this FY, Details missing (17 Dec, was KYC missing), Blacklisted, Portal enabled (the Active tile goes) */}
      {rksFinal ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <StatKpi label="Total" value={kv(allCustomers.length)} icon={<Users2 size={17} />} />
          <StatKpi label="Booked this FY" value={kv(allCustomers.filter((c) => fyOf.has(c.id)).length)} icon={<CalendarCheck2 size={17} />} />
          <StatKpi label="Details missing" value={kv(missingCount.get('any') ?? 0)} icon={<FileWarning size={17} />} />
          <StatKpi label="Blacklisted" value={kv(kpi.customersBlacklisted(allCustomers).length)} icon={<ShieldAlert size={17} />} />
          <StatKpi label="Portal enabled" value={kv(kpi.customersPortalEnabled(allCustomers).length)} icon={<Globe2 size={17} />} />
        </div>
      ) : <div className={`grid grid-cols-2 gap-4 sm:grid-cols-3 ${rks ? 'lg:grid-cols-4' : 'lg:grid-cols-5'}`}>
        <StatKpi label={rks ? 'Parties and customers' : 'Total Customers'} value={kv(rks ? allCustomers.length : kpis.total)} icon={<Users2 size={17} />} />
        <StatKpi label="Active" value={kv(kpis.active)} icon={<CheckCircle2 size={17} />} />
        <StatKpi label="Portal Enabled" value={kv(kpis.portalEnabled)} icon={<Globe2 size={17} />} />
        {!rks && <StatKpi label="Pending Credit Requests" value={kv(kpis.pendingCredit)} icon={<AlertTriangle size={17} />} />}
        <StatKpi label="Blacklisted" value={kv(kpis.blacklisted)} icon={<ShieldAlert size={17} />} />
      </div>}

      {loaded && rks && isAdmin && unmatched.length > 0 && (
        <Card className="space-y-2 border-wa/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-text">{unmatched.length} booking{unmatched.length === 1 ? '' : 's'} not linked to a customer</p>
            <button type="button" onClick={() => void matchByName()} className="rounded-input border border-border px-2.5 py-1 text-xs font-medium text-text hover:bg-surface-head">Match by name</button>
          </div>
          <ul className="divide-y divide-row-line text-xs">
            {unmatched.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <Link to={`/freight/${f.ref}`} className="font-mono font-medium text-link hover:underline">{f.ref}</Link>
                <span className="text-muted">typed name: {f.customerName || '—'}</span>
                <select defaultValue="" onChange={(e) => void link(f, e.target.value)} className="ml-auto max-w-[16rem] rounded-input border border-border bg-surface px-2 py-1 text-xs">
                  <option value="">Link to customer…</option>
                  {allCustomers.map((c) => <option key={c.id} value={c.id}>{c.displayName || c.legalName}</option>)}
                </select>
              </li>
            ))}
          </ul>
          {linkMsg && <p className="text-xs text-muted">{linkMsg}</p>}
        </Card>
      )}
      {loaded && rks && isAdmin && unmatched.length === 0 && ffShipments.length > 0 && <p className="text-xs text-muted">Every booking is linked to a customer.</p>}

      <Card className="overflow-hidden">
        {rks && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2.5" data-testid="role-filter" role="group" aria-label="Filter by role">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Role</span>
            {[['', `All ${allCustomers.length}`], ...roleCounts.map(([t, n]) => [t, `${t} ${n}`]),
              ...(allCustomers.some((c) => !(c.tags ?? []).length) ? [['__none', `No role ${allCustomers.filter((c) => !(c.tags ?? []).length).length}`]] : [])].map(([k, label]) => (
              <button key={k} type="button" aria-pressed={roleF === k} onClick={() => setRoleF(k)}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${roleF === k ? 'border-accent bg-accent-tint text-accent' : 'border-border text-text-2 hover:bg-surface-head'}`}>{label}</button>
            ))}
            {!rksFinal && <label className="ml-auto flex items-center gap-1.5 text-xs text-text-2"><input type="checkbox" checked={missingTax} onChange={(e) => setMissingTax(e.target.checked)} /> Indian, PAN or GSTIN missing</label>}
          </div>
        )}
        {/* 17 Dec: missing-details chips. A booking no longer needs IEC or GSTIN; the GSTIN is needed before an invoice. */}
        {rksFinal && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2.5" data-testid="missing-filter" role="group" aria-label="Filter by missing details">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Missing</span>
            {([['any', 'Any detail'], ...MISSING_KEYS.map((k) => [k.key, k.label])] as ['any' | MissingKey, string][])
              .filter(([k]) => k === 'any' || (missingCount.get(k) ?? 0) > 0).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={missingF === k} onClick={() => setMissingF((v) => v === k ? '' : k)}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${missingF === k ? 'border-accent-coral bg-accent-coral/10 text-accent-coral' : 'border-border text-text-2 hover:bg-surface-head'}`}>{label} {missingCount.get(k) ?? 0}</button>
            ))}
            {missingF && <span className="ml-auto text-[11px] text-muted">{missingF === 'gstin' ? 'These parties cannot be invoiced until the GSTIN is added or confirmed as not registered.' : 'Open a party to add what is missing.'}</span>}
          </div>
        )}
        <div className="flex items-center justify-end gap-2 border-b border-border px-4 py-2.5">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={rks ? 'Search name, code, GSTIN, PAN' : 'Search customers'} aria-label="Search customers" className="mr-auto w-full max-w-xs rounded-input border border-border bg-surface px-3 py-1.5 text-sm" />
          <ColumnChooser columns={COLS} visible={visible} onChange={setVisible} />
          {rksFinal ? <MasterExcelButton title="Parties" headers={['Code', 'Name', 'Roles', 'City', 'Country', 'GSTIN', 'IEC', 'PAN', 'Missing details', 'Bookings this FY', 'Bookings (all time)', 'Last booking', ...(canMoney ? ['Outstanding'] : []), 'Portal', 'Status']}
            rows={() => sorted.map((c) => [c.code, c.displayName || c.legalName, (c.tags ?? []).join(', '), c.city ?? '', c.country ?? '', c.gstin ?? '', c.iec ?? '', c.pan ?? '', (missingMap.get(c.id) ?? []).map((d) => d.label).join(', ') || 'None', fyOf.get(c.id) ?? 0, countOf(c.id),
              lastBooking(c.id) ? fmtDate(lastBooking(c.id)!) : '', ...(canMoney ? [owedText(c.id) === '—' ? '' : owedText(c.id)] : []), c.portalEnabled ? 'Enabled' : 'Off', c.status])} disabled={sorted.length === 0} />
            : <CsvButton filename="customers" rows={customerRows} />}
        </div>
        <ul className="divide-y divide-row-line md:hidden">
          {sorted.map((c) => (
            <li key={c.id} className="px-4 py-3">
              <button type="button" onClick={() => rksFinal ? navigate(`/customers/${c.id}`) : setSelectedId(c.id === selectedId ? null : c.id)} className="block w-full text-left">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13.5px] font-semibold text-text">{c.displayName || c.legalName}</span>
                  <Badge tone={STATUS_TONE[c.status]} label={c.status} />
                </div>
                <p className="mt-0.5 text-xs text-text-muted"><span className="font-mono">{c.code}</span> · {roleText(c)}</p>
                {rks && <RoleTags tags={c.tags ?? []} />}
                {selectedId === c.id && <p className="mt-1 text-xs text-text-muted">{c.industry}{noOwner ? '' : ` · ${c.salesOwner}`} · Portal {c.portalEnabled ? 'on' : 'off'}</p>}
              </button>
              {selectedId === c.id && (
                <div className="mt-3">
                  <div className="mb-2 flex justify-end"><Link to={`/customers/${c.id}`} className="text-xs font-medium text-accent hover:underline">Open full page →</Link></div>
                  {rks && <BookingList list={bookingsOf.get(c.id) ?? []} />}
                  <CustomerDetail customer={c} />
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="sd-fit-list max-md:hidden">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted">
                {show('code') && <th className="px-5 py-3 font-medium">Code</th>}
                <th className="px-3 py-3 font-medium">{rksFinal ? 'Name' : 'Customer'}</th>
                {rks && show('city') && <th className="px-3 py-3 font-medium">City</th>}
                {show('industry') && <th className="px-3 py-3 font-medium">Industry</th>}
                {!rks && show('credit') && <th className="px-3 py-3 font-medium">Credit limit</th>}
                {show('portal') && <th className="px-3 py-3 font-medium">Portal</th>}
                {!noOwner && show('owner') && <th className="px-3 py-3 font-medium">Sales owner</th>}
                {rks && show('open') && <th className="px-3 py-3 font-medium">Open</th>}
                {rks && show('bookings') && <th className="px-3 py-3 font-medium">Bookings</th>}
                {rksFinal && show('fy') && <th className="px-3 py-3 font-medium">Bookings this FY</th>}
                {rks && show('last') && <th className="px-3 py-3 font-medium">Last booking</th>}
                {rksFinal && show('kyc') && <th className="px-3 py-3 font-medium" title="Details this party is missing">Missing</th>}
                {rks && canMoney && show('owed') && <th className="px-3 py-3 font-medium">Outstanding</th>}
                {show('status') && <th className="px-5 py-3 font-medium">Status</th>}
              </tr>
            </thead>
            <tbody>
              {paging.pageRows.map((c) => (
                <Fragment key={c.id}>
                <tr
                  onClick={() => rksFinal ? navigate(`/customers/${c.id}`) : setSelectedId(c.id === selectedId ? null : c.id)} {...rowKeys(() => rksFinal ? navigate(`/customers/${c.id}`) : setSelectedId(c.id === selectedId ? null : c.id))}
                  className={`cursor-pointer border-b border-border last:border-0 hover:bg-surface-head ${
                    selectedId === c.id ? 'bg-primary/5' : ''
                  }`}
                >
                  {show('code') && <td className="px-5 py-3 font-mono text-xs font-medium text-link">{c.code}</td>}
                  <td className="px-3 py-3">
                    <p className="text-[13px] font-medium text-text">{c.displayName || c.legalName}</p>
                    {rks ? <RoleTags tags={c.tags ?? []} sub={roleText(c)} /> : <p className="text-[11px] text-muted">{roleText(c)}</p>}
                  </td>
                  {rks && show('city') && <td className="px-3 py-3 text-xs text-text-2">{c.city?.trim() || '—'}</td>}
                  {show('industry') && <td className="px-3 py-3 text-xs text-text-2">{c.industry}</td>}
                  {!rks && show('credit') && <td className="px-3 py-3 font-mono text-xs text-text-2">
                    {c.cashInAdvanceOnly ? 'Cash in advance' : `${c.creditCurrency} ${c.creditLimit.toLocaleString()}`}
                    {c.pendingCreditRequest && (
                      <span className="ml-1.5 rounded-badge bg-chip-customs-bg px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                        ${c.pendingCreditRequest.toLocaleString()} pending
                      </span>
                    )}
                  </td>}
                  {show('portal') && <td className="px-3 py-3 text-xs">
                    {c.portalEnabled ? (
                      <span className="font-medium text-primary">Enabled · {c.portalUsers.length} user(s)</span>
                    ) : (
                      <span className="text-muted">Disabled</span>
                    )}
                  </td>}
                  {!noOwner && show('owner') && <td className="px-3 py-3 text-xs text-text-2">{c.salesOwner}</td>}
                  {rks && show('open') && <td className="px-3 py-3 font-mono text-xs text-text-2">{(stat.get(c.id)?.open ?? 0) + (nv.parties.get(c.id)?.open ?? 0)}</td>}
                  {rks && show('bookings') && <td className="px-3 py-3 font-mono text-xs text-text-2">{countOf(c.id)}</td>}
                  {rksFinal && show('fy') && <td className="px-3 py-3 font-mono text-xs text-text-2">{fyOf.get(c.id) ?? 0}</td>}
                  {rks && show('last') && <td className="px-3 py-3 text-xs text-text-2">{lastBooking(c.id) ? fmtDate(lastBooking(c.id)!) : '—'}</td>}
                  {rksFinal && show('kyc') && <td className="px-3 py-3"><MissingBadges list={missingMap.get(c.id) ?? []} /></td>}
                  {rks && canMoney && show('owed') && <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-text-2">{owedText(c.id)}</td>}
                  {show('status') && <td className="px-5 py-3">
                    <Badge tone={STATUS_TONE[c.status]} label={c.status} />
                  </td>}
                </tr>
                {selectedId === c.id && (
                  <tr className="border-b border-border bg-surface-head last:border-0">
                    <td colSpan={12} className="p-4">
                      <div className="mb-2 flex justify-end"><Link to={`/customers/${c.id}`} className="text-xs font-medium text-link hover:underline">Open full page →</Link></div>
                      {rks && <BookingList list={bookingsOf.get(c.id) ?? []} />}
                      <CustomerDetail customer={c} />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div className="max-md:hidden"><Pager p={paging} /></div>
      </Card>
    </div>
  )
}

/** 17 Dec: what a party is missing, as small red pills (GSTIN first, since it stops an invoice). */
export function MissingBadges({ list }: { list: MissingDetail[] }) {
  if (!list.length) return <span className="text-[11px] font-medium text-primary">✓ Complete</span>
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {list.map((d) => <span key={d.key} title={d.why} className={`rounded-full px-1.5 py-px text-[10px] font-semibold ${d.key === 'gstin' ? 'bg-accent-coral text-white' : 'bg-accent-coral/10 text-accent-coral'}`}>{d.label}</span>)}
    </span>
  )
}

/** 12 Dec (Siddharth 26): the party's role tags as small pills, then (on RKS) the roles it has had on bookings. */
function RoleTags({ tags, sub }: { tags: string[]; sub?: string }) {
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted">
      {tags.length === 0 ? <span className="rounded-full border border-dashed border-border px-1.5 py-px">No role</span>
        : tags.map((t) => <span key={t} className="rounded-full bg-surface-head px-1.5 py-px font-medium text-text-2">{t}</span>)}
      {sub && <span className="ml-1">{sub}</span>}
    </p>
  )
}

/** F5: the bookings of one customer, newest first; each opens the booking. */
function BookingList({ list }: { list: { id: string; dbId?: string; ref: string; bookingType?: string | null; stage?: string; lcStage?: string | null; portOfLoading?: string | null; destination?: string; createdAt?: string | null }[] }) {
  if (list.length === 0) return <p className="mb-3 text-xs text-muted">No bookings yet.</p>
  return (
    <div className="mb-3 rounded-btn border border-border bg-surface">
      <p className="border-b border-border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{list.length} booking{list.length === 1 ? '' : 's'}</p>
      <ul className="max-h-48 divide-y divide-row-line overflow-y-auto text-xs">
        {list.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5">
            <Link to={`/freight/${f.ref}`} className="font-mono font-medium text-link hover:underline">{f.ref}</Link>
            <span className="text-muted">{f.bookingType ?? ''}</span>
            <span>{f.lcStage ?? f.stage}</span>
            <span className="text-muted">{[f.portOfLoading, f.destination].filter(Boolean).join(' → ')}</span>
            <span className="ml-auto text-muted">{f.createdAt ? `booked ${fmtDate(f.createdAt)}` : ""}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
