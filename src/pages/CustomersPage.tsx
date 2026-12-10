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
import { useFfKind } from '../lib/company'
import { Button } from '../components/ui/Button'
import { Plus } from 'lucide-react'
import { useAccess } from '../lib/access'
import { useCurrentUser } from '../store/useAuthStore'
import { AddCustomerAgentForm } from '../components/masters/AddCustomerAgentForm'

export function CustomersPage() {
  const { customers, fetchCustomers, ffShipments, fetchFfShipments } = useDataStore()
  // RKS: credit is handled outside the ERP (I2), so no credit limit and no credit requests are shown
  const rks = useFfKind() === 'rks' // KP5: follows the RKS rules switch
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const user = useCurrentUser()
  const access = useAccess()
  const isAdmin = user?.role === 'admin'
  const canAdd = rks && (isAdmin || access.can('cust.add.use'))
  const [adding, setAdding] = useState(false)
  const [addMsg, setAddMsg] = useState('')
  const fullId = useParams().id ?? null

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
        'Sales Owner': c.salesOwner,
        Status: c.status,
      })),
    [customers],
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

      <Card className="overflow-hidden">
        <div className="flex items-center justify-end border-b border-line px-4 py-2.5">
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
                {selectedId === c.id && <p className="mt-1 text-xs text-mut">{c.industry} · {c.salesOwner} · Portal {c.portalEnabled ? 'on' : 'off'}</p>}
              </button>
              {selectedId === c.id && (
                <div className="mt-3">
                  <div className="mb-2 flex justify-end"><Link to={`/customers/${c.id}`} className="text-xs font-medium text-acc hover:underline">Open full page →</Link></div>
                  <CustomerDetail customer={c} />
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="overflow-x-auto max-md:hidden">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Code</th>
                <th className="px-3 py-3 font-medium">Customer</th>
                <th className="px-3 py-3 font-medium">Industry</th>
                {!rks && <th className="px-3 py-3 font-medium">Credit limit</th>}
                <th className="px-3 py-3 font-medium">Portal</th>
                <th className="px-3 py-3 font-medium">Sales owner</th>
                <th className="px-5 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <Fragment key={c.id}>
                <tr
                  onClick={() => setSelectedId(c.id === selectedId ? null : c.id)}
                  className={`cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60 ${
                    selectedId === c.id ? 'bg-primary/5' : ''
                  }`}
                >
                  <td className="px-5 py-3 font-mono text-xs font-medium text-link">{c.code}</td>
                  <td className="px-3 py-3">
                    <p className="text-[13px] font-medium text-heading">{c.displayName || c.legalName}</p>
                    <p className="text-[11px] text-muted">{roleText(c)}</p>
                  </td>
                  <td className="px-3 py-3 text-xs text-body">{c.industry}</td>
                  {!rks && <td className="px-3 py-3 font-mono text-xs text-body">
                    {c.cashInAdvanceOnly ? 'Cash in advance' : `${c.creditCurrency} ${c.creditLimit.toLocaleString()}`}
                    {c.pendingCreditRequest && (
                      <span className="ml-1.5 rounded-badge bg-was px-1.5 py-0.5 text-[10px] font-semibold text-wa">
                        ${c.pendingCreditRequest.toLocaleString()} pending
                      </span>
                    )}
                  </td>}
                  <td className="px-3 py-3 text-xs">
                    {c.portalEnabled ? (
                      <span className="font-medium text-primary">Enabled · {c.portalUsers.length} user(s)</span>
                    ) : (
                      <span className="text-muted">Disabled</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-xs text-body">{c.salesOwner}</td>
                  <td className="px-5 py-3">
                    <Badge tone={STATUS_TONE[c.status]} label={c.status} />
                  </td>
                </tr>
                {selectedId === c.id && (
                  <tr className="border-b border-line bg-surface-2/40 last:border-0">
                    <td colSpan={rks ? 6 : 7} className="p-4">
                      <div className="mb-2 flex justify-end"><Link to={`/customers/${c.id}`} className="text-xs font-medium text-link hover:underline">Open full page →</Link></div>
                      <CustomerDetail customer={c} />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
