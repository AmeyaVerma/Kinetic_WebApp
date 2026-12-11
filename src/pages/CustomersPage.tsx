import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Users2, CheckCircle2, Globe2, AlertTriangle, ShieldAlert } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { StatKpi } from '../components/ui/StatKpi'
import { CsvButton } from '../components/ui/CsvButton'
import { Badge } from '../components/ui/Badge'
import { CustomerDetail } from '../components/customers/CustomerDetail'
import { useDataStore } from '../store/useDataStore'
import type {} from '../lib/types'
import { CUSTOMER_TONE as STATUS_TONE } from '../lib/statusTone'
import * as kpi from '../lib/kpi'
import { useCompanyKind, useFfKind } from '../lib/company'
import { useCurrentUser } from '../store/useAuthStore'
import { supabase } from '../lib/supabaseClient'
import { fmtDate } from '../lib/dates'
import { Pager, usePaging } from '../components/list/Pager'
import { ColumnChooser } from '../components/list/ColumnChooser'
import { useSavedColumns } from '../components/list/useSavedColumns'
import { Button } from '../components/ui/Button'
import { Plus } from 'lucide-react'
import { useAccess } from '../lib/access'
import { AddCustomerAgentForm } from '../components/masters/AddCustomerAgentForm'

export function CustomersPage() {
  const { customers: allCustomers, fetchCustomers, ffShipments, fetchFfShipments } = useDataStore()
  // bug 2: a search box over name, code and GSTIN
  const [q, setQ] = useState('')
  const customers = useMemo(() => {
    const n = q.trim().toLowerCase()
    return n ? allCustomers.filter((c) => [c.displayName, c.legalName, c.code].some((v) => String(v ?? '').toLowerCase().includes(n))) : allCustomers
  }, [allCustomers, q])
  // RKS: credit is handled outside the ERP (I2), so no credit limit and no credit requests are shown
  const rks = useFfKind() === 'rks' // KP5: follows the RKS rules switch
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const user = useCurrentUser()
  const access = useAccess()
  const isAdmin = user?.role === 'admin'
  const canMoney = rks && access.can('acc.invoices.view')
  const canAdd = rks && (isAdmin || access.can('cust.add.use'))
  const [adding, setAdding] = useState(false)
  const [addMsg, setAddMsg] = useState('')
  const fullId = useParams().id ?? null
  const noOwner = useCompanyKind() === 'rks' // F4: RKS has no sales owners
  // P3: the columns that fit show by default, the rest sit behind the Columns picker (remembered per person)
  const COLS = useMemo(() => [
    { key: 'code', label: 'Code' }, ...(rks ? [{ key: 'city', label: 'City' }] : []), { key: 'industry', label: 'Industry' },
    ...(rks ? [] : [{ key: 'credit', label: 'Credit limit' }]),
    { key: 'portal', label: 'Portal' },
    ...(noOwner ? [] : [{ key: 'owner', label: 'Sales owner' }]),
    ...(rks ? [{ key: 'open', label: 'Open' }, { key: 'bookings', label: 'Bookings (all time)' }, { key: 'last', label: 'Last booking' }, ...(canMoney ? [{ key: 'owed', label: 'Outstanding' }] : [])] : []),
    { key: 'status', label: 'Status' },
  ], [rks, noOwner, canMoney])
  const allKeys = COLS.map((c) => c.key)
  const [visible, setVisible] = useSavedColumns('customers', allKeys, rks ? ['city', 'open', 'bookings', 'owed', 'status'] : allKeys)
  const show = (k: string) => visible.includes(k)
  const paging = usePaging(customers, 'customers')

  useEffect(() => {
    fetchCustomers()
    if (rks) void fetchFfShipments()
  }, [fetchCustomers, fetchFfShipments, rks])

  // R0: a party's role belongs to each booking, not to the party. Importer where they are the customer on an import, Shipper where they are on an export.
  const roleText = (c: { id: string; roles: string[] }) => {
    if (!rks) return c.roles.join(' · ')
    const r = new Set<string>()
    for (const f of ffShipments) {
      if (f.customerId === c.id || f.bookingPartyId === c.id) r.add(f.bookingType === 'Export' ? 'Shipper' : 'Importer')
      else if (f.shipperPartyId === c.id) r.add('Shipper')
    }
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
  // Redesign 23: City column
  const [cities, setCities] = useState<Map<string, string>>(new Map())
  useEffect(() => { if (rks) void Promise.resolve(supabase.from('parties').select('id, city').not('city', 'is', null).limit(20000)).then(({ data: d }) => setCities(new Map(((d as { id: string; city: string }[]) ?? []).map((r) => [r.id, r.city])))) }, [rks])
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
  const countOf = (id: string) => stat.get(id)?.n ?? bookingsOf.get(id)?.length ?? 0
  const lastBooking = (id: string) => stat.get(id)?.last ?? bookingsOf.get(id)?.[0]?.createdAt ?? null
  // bookings whose booking party is missing, or is not in the Customers list: Admin links them by hand
  const customerIds = useMemo(() => new Set(customers.map((c) => c.id)), [customers])
  const unmatched = useMemo(
    () => ffShipments.filter((f) => { const pid = f.bookingPartyId || f.customerId; return !f.isTest && !f.parentId && (!pid || !customerIds.has(pid)) }),
    [ffShipments, customerIds],
  )
  const [linkMsg, setLinkMsg] = useState('')
  const link = async (f: { dbId?: string }, partyId: string) => {
    if (!f.dbId || !partyId) return
    const { error } = await supabase.from('ff_shipments').update({ booking_party_id: partyId }).eq('id', f.dbId)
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
      if (f.dbId && ids?.length === 1) { const { error } = await supabase.from('ff_shipments').update({ booking_party_id: ids[0] }).eq('id', f.dbId); if (!error) ok++ }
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
        <Link to="/customers" className="text-xs font-medium text-link hover:underline">← All customers</Link>
        {full ? <CustomerDetail customer={full} /> : <p className="text-sm text-muted">{customers.length === 0 ? 'Loading…' : 'That customer was not found.'}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Customers</h1>
        <p className="mt-1 text-sm text-muted">
          Every party in the shared Parties master that we deal with as a customer, with the
          commercial terms this company has agreed with them. Credit, portal access and terms are
          held per company; the firm's legal identity is shared. Terms drive bookings, invoicing
          and what each customer's portal users can see and do.
        </p>
        {canAdd && <Button className="mt-3" onClick={() => setAdding((v) => !v)}><Plus size={15} /> Add new</Button>}
      </div>
      {adding && <AddCustomerAgentForm kind="customer" isAdmin={isAdmin} onCancel={() => setAdding(false)} onDone={(m) => { setAdding(false); setAddMsg(m); void fetchCustomers() }} />}
      {addMsg && <p className="text-xs text-muted">{addMsg}</p>}

      {/* KPI row */}
      <div className={`grid grid-cols-2 gap-4 sm:grid-cols-3 ${rks ? 'lg:grid-cols-4' : 'lg:grid-cols-5'}`}>
        <StatKpi label="Total Customers" value={kpis.total} icon={<Users2 size={17} />} tint="#ECFDF5" color="#10B981" />
        <StatKpi label="Active" value={kpis.active} icon={<CheckCircle2 size={17} />} tint="#EFF6FF" color="#3B82F6" />
        <StatKpi label="Portal Enabled" value={kpis.portalEnabled} icon={<Globe2 size={17} />} tint="#F5F3FF" color="#8B5CF6" />
        {!rks && <StatKpi label="Pending Credit Requests" value={kpis.pendingCredit} icon={<AlertTriangle size={17} />} tint="#FEF3C7" color="#B45309" />}
        <StatKpi label="Blacklisted" value={kpis.blacklisted} icon={<ShieldAlert size={17} />} tint="#FEE2E2" color="#DC2626" />
      </div>

      {rks && isAdmin && unmatched.length > 0 && (
        <Card className="space-y-2 border-wa/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-heading">{unmatched.length} booking{unmatched.length === 1 ? '' : 's'} not linked to a customer</p>
            <button type="button" onClick={() => void matchByName()} className="rounded-input border border-line px-2.5 py-1 text-xs font-medium text-heading hover:bg-surface-2">Match by name</button>
          </div>
          <ul className="divide-y divide-line text-xs">
            {unmatched.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <Link to={`/freight/${f.ref}`} className="font-mono font-medium text-link hover:underline">{f.ref}</Link>
                <span className="text-muted">typed name: {f.customerName || '—'}</span>
                <select defaultValue="" onChange={(e) => void link(f, e.target.value)} className="ml-auto max-w-[16rem] rounded-input border border-line bg-surface px-2 py-1 text-xs">
                  <option value="">Link to customer…</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.displayName || c.legalName}</option>)}
                </select>
              </li>
            ))}
          </ul>
          {linkMsg && <p className="text-xs text-muted">{linkMsg}</p>}
        </Card>
      )}
      {rks && isAdmin && unmatched.length === 0 && ffShipments.length > 0 && <p className="text-xs text-muted">Every booking is linked to a customer.</p>}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-end gap-2 border-b border-line px-4 py-2.5">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search customers" aria-label="Search customers" className="mr-auto w-full max-w-xs rounded-input border border-line bg-surface px-3 py-1.5 text-sm" />
          <ColumnChooser columns={COLS} visible={visible} onChange={setVisible} />
          <CsvButton filename="customers" rows={customerRows} />
        </div>
        <ul className="divide-y divide-line md:hidden">
          {customers.map((c) => (
            <li key={c.id} className="px-4 py-3">
              <button type="button" onClick={() => setSelectedId(c.id === selectedId ? null : c.id)} className="block w-full text-left">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13.5px] font-semibold text-ink">{c.displayName || c.legalName}</span>
                  <Badge tone={STATUS_TONE[c.status]} label={c.status} />
                </div>
                <p className="mt-0.5 text-xs text-mut"><span className="font-mono">{c.code}</span> · {roleText(c)}</p>
                {selectedId === c.id && <p className="mt-1 text-xs text-mut">{c.industry}{noOwner ? '' : ` · ${c.salesOwner}`} · Portal {c.portalEnabled ? 'on' : 'off'}</p>}
              </button>
              {selectedId === c.id && (
                <div className="mt-3">
                  <div className="mb-2 flex justify-end"><Link to={`/customers/${c.id}`} className="text-xs font-medium text-acc hover:underline">Open full page →</Link></div>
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
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                {show('code') && <th className="px-5 py-3 font-medium">Code</th>}
                <th className="px-3 py-3 font-medium">Customer</th>
                {rks && show('city') && <th className="px-3 py-3 font-medium">City</th>}
                {show('industry') && <th className="px-3 py-3 font-medium">Industry</th>}
                {!rks && show('credit') && <th className="px-3 py-3 font-medium">Credit limit</th>}
                {show('portal') && <th className="px-3 py-3 font-medium">Portal</th>}
                {!noOwner && show('owner') && <th className="px-3 py-3 font-medium">Sales owner</th>}
                {rks && show('open') && <th className="px-3 py-3 font-medium">Open</th>}
                {rks && show('bookings') && <th className="px-3 py-3 font-medium">Bookings</th>}
                {rks && show('last') && <th className="px-3 py-3 font-medium">Last booking</th>}
                {rks && canMoney && show('owed') && <th className="px-3 py-3 font-medium">Outstanding</th>}
                {show('status') && <th className="px-5 py-3 font-medium">Status</th>}
              </tr>
            </thead>
            <tbody>
              {paging.pageRows.map((c) => (
                <Fragment key={c.id}>
                <tr
                  onClick={() => setSelectedId(c.id === selectedId ? null : c.id)}
                  className={`cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60 ${
                    selectedId === c.id ? 'bg-primary/5' : ''
                  }`}
                >
                  {show('code') && <td className="px-5 py-3 font-mono text-xs font-medium text-link">{c.code}</td>}
                  <td className="px-3 py-3">
                    <p className="text-[13px] font-medium text-heading">{c.displayName || c.legalName}</p>
                    <p className="text-[11px] text-muted">{roleText(c)}</p>
                  </td>
                  {rks && show('city') && <td className="px-3 py-3 text-xs text-body">{cities.get(c.id) ?? '—'}</td>}
                  {show('industry') && <td className="px-3 py-3 text-xs text-body">{c.industry}</td>}
                  {!rks && show('credit') && <td className="px-3 py-3 font-mono text-xs text-body">
                    {c.cashInAdvanceOnly ? 'Cash in advance' : `${c.creditCurrency} ${c.creditLimit.toLocaleString()}`}
                    {c.pendingCreditRequest && (
                      <span className="ml-1.5 rounded-badge bg-was px-1.5 py-0.5 text-[10px] font-semibold text-wa">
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
                  {!noOwner && show('owner') && <td className="px-3 py-3 text-xs text-body">{c.salesOwner}</td>}
                  {rks && show('open') && <td className="px-3 py-3 font-mono text-xs text-body">{stat.get(c.id)?.open ?? 0}</td>}
                  {rks && show('bookings') && <td className="px-3 py-3 font-mono text-xs text-body">{countOf(c.id)}</td>}
                  {rks && show('last') && <td className="px-3 py-3 text-xs text-body">{lastBooking(c.id) ? fmtDate(lastBooking(c.id)!) : '—'}</td>}
                  {rks && canMoney && show('owed') && <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-body">{owedText(c.id)}</td>}
                  {show('status') && <td className="px-5 py-3">
                    <Badge tone={STATUS_TONE[c.status]} label={c.status} />
                  </td>}
                </tr>
                {selectedId === c.id && (
                  <tr className="border-b border-line bg-surface-2/40 last:border-0">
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

/** F5: the bookings of one customer, newest first; each opens the booking. */
function BookingList({ list }: { list: { id: string; dbId?: string; ref: string; bookingType?: string | null; stage?: string; lcStage?: string | null; portOfLoading?: string | null; destination?: string; createdAt?: string | null }[] }) {
  if (list.length === 0) return <p className="mb-3 text-xs text-muted">No bookings yet.</p>
  return (
    <div className="mb-3 rounded-btn border border-line bg-surface">
      <p className="border-b border-line px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{list.length} booking{list.length === 1 ? '' : 's'}</p>
      <ul className="max-h-48 divide-y divide-line overflow-y-auto text-xs">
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
