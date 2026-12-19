import { useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { useAccess } from '../../lib/access'
import { useCfsTenant, useRows, fmtDT } from '../../lib/cfs/core'
import { useAuthStore } from '../../store/useAuthStore'
import { Card, Chip, ErrorLine, Input, Lab, Note, NoAccess, Select, Table, Td, Tr } from '../../components/cfs/ui'
import { CfsChargeMaster, CfsTariffs } from './CfsTariffs'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'

type Row = Record<string, string | number | null>
function Browse({ table, cols, search }: { table: string; cols: { k: string; label: string; right?: boolean }[]; search: string[] }) {
  const r = useRows<Row>(table, { order: 'name', asc: true, limit: 2000 })
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const rows = useMemo(() => { const s = q.trim().toLowerCase(); return s ? r.rows.filter((x) => search.some((k) => String(x[k] ?? '').toLowerCase().includes(s))) : r.rows }, [r.rows, q, search])
  const per = 50
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3"><div className="w-full max-w-sm"><Input placeholder="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} /></div><span className="text-[13px] text-mut">{rows.length} of {r.rows.length}</span></div>
      <ErrorLine msg={r.error} />
      <Table head={cols.map((c) => c.label)} loading={r.loading} empty="Nothing loaded yet. The Zoho export is imported once; see the sync log.">
        {rows.slice(page * per, page * per + per).map((x, i) => <Tr key={i}>{cols.map((c) => <Td key={c.k} right={c.right}>{c.k === 'status' ? <Chip tone={x[c.k] === 'Active' ? 'green' : 'gray'}>{String(x[c.k] ?? '')}</Chip> : String(x[c.k] ?? '')}</Td>)}</Tr>)}
      </Table>
      {rows.length > per && <div className="mt-3 flex items-center justify-end gap-2 text-[13px]"><Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-mut">Page {page + 1} of {Math.ceil(rows.length / per)}</span><Button variant="secondary" size="sm" disabled={(page + 1) * per >= rows.length} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </>
  )
}

const KINDS: [string, string][] = [['line', 'Shipping lines'], ['size', 'Container sizes'], ['ctype', 'Container types'], ['cargo', 'Cargo types'], ['delivery', 'Delivery types'], ['cha', 'CHAs']]
function Lists({ canEdit }: { canEdit: boolean }) {
  const tenant = useCfsTenant()
  const r = useRows<{ id: string; kind: string; name: string; code: string | null; active: boolean }>('cfs_lookups', { order: 'sort', asc: true })
  const [kind, setKind] = useState('line')
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const add = async () => {
    if (!name.trim()) return
    const { error } = await supabase.from('cfs_lookups').insert({ tenant_id: tenant, kind, name: name.trim(), sort: 100 + r.rows.length })
    if (error) setErr(error.message); else { setName(''); setErr(null); r.reload(); toast('Added') }
  }
  return (
    <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
      {KINDS.map(([k, label]) => (
        <Card key={k} title={label} right={`${r.rows.filter((x) => x.kind === k).length}`}>
          <ul className="flex flex-wrap gap-1.5">{r.rows.filter((x) => x.kind === k).map((x) => <li key={x.id}><Chip tone={x.active ? 'gray' : 'amber'} dot={false}>{x.name}</Chip></li>)}</ul>
        </Card>
      ))}
      {canEdit && (
        <Card title="Add to a list">
          <ErrorLine msg={err} />
          <div className="grid gap-3"><Lab label="List"><Select value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Lab><Lab label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Lab><Button onClick={add}>Add</Button></div>
        </Card>
      )}
    </div>
  )
}

function SyncLog({ canEdit }: { canEdit: boolean }) {
  const tenant = useCfsTenant()
  const name = useAuthStore((s) => s.profile?.name)
  const r = useRows<{ id: string; entity: string; action: string; detail: string | null; added: number; changed: number; failed: number; by_name: string | null; at: string }>('cfs_sync_log', { order: 'at', limit: 200 })
  const refresh = async () => {
    // Fedrex's Zoho is not connected: the stub records the attempt and fetches nothing.
    const rows = ['items', 'vendors', 'customers'].map((entity) => ({ tenant_id: tenant, entity, action: 'refresh from Zoho', detail: 'Zoho is not connected for Fedrex yet: nothing was fetched.', failed: 0, by_name: name ?? null }))
    const { error } = await supabase.from('cfs_sync_log').insert(rows)
    if (error) toast(error.message); else { toast('Logged: Zoho is not connected, so nothing was fetched'); r.reload() }
  }
  return (
    <>
      <div className="mb-3 flex items-center justify-between"><p className="text-[13px] text-mut">Masters are read-only here. They are refreshed from Zoho, never changed in the ERP.</p>{canEdit && <Button variant="secondary" onClick={refresh}>Refresh from Zoho</Button>}</div>
      <Table head={['When', 'What', 'Action', 'Added', 'Changed', 'Failed', 'By', 'Detail']} loading={r.loading} empty="No syncs yet.">
        {r.rows.map((x) => <Tr key={x.id}><Td>{fmtDT(x.at)}</Td><Td bold>{x.entity}</Td><Td>{x.action}</Td><Td right>{x.added}</Td><Td right>{x.changed}</Td><Td right>{x.failed}</Td><Td>{x.by_name}</Td><Td className="whitespace-normal">{x.detail}</Td></Tr>)}
      </Table>
    </>
  )
}

export function CfsMastersPage() {
  const a = useAccess()
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam(useInTab() ? 'sub' : 'tab', 'customers')
  const m = a.can('cfs.masters.view')
  const tabs = [...(m ? [{ key: 'customers', label: 'Customers' }, { key: 'vendors', label: 'Vendors' }, { key: 'items', label: 'Items' }, { key: 'parties', label: 'CHA, shipper, consignee' }, { key: 'lines', label: 'Shipping lines' }, { key: 'vessels', label: 'Vessels' }, { key: 'lists', label: 'Lists' }] : []), ...(a.can('cfs.tariffs.view') ? [{ key: 'tariffs', label: 'Tariffs' }, { key: 'charges', label: 'Charges' }] : []), ...(m ? [{ key: 'sync', label: 'Sync log' }] : [])]
  const active = tabs.some((t) => t.key === tab) ? tab : tabs[0]?.key
  if (!tabs.length) return <NoAccess what="masters" />
  return (
    <>
      <PageHeader title="Masters and tariffs" subtitle="Customers, vendors and items come from Zoho and keep their Zoho ID. CHA, shipper, consignee, shipping line and vessel are added from the job order. Tariffs are per customer and CFS." />
      <div className="mb-5"><Tabs tabs={tabs} active={active} onChange={setTab} /></div>
      {active === 'customers' && <Browse table="cfs_customers" search={['name', 'gstin', 'city']} cols={[{ k: 'name', label: 'Customer' }, { k: 'gstin', label: 'GSTIN' }, { k: 'city', label: 'City' }, { k: 'state', label: 'State' }, { k: 'zoho_id', label: 'Zoho ID' }, { k: 'status', label: 'Status' }]} />}
      {active === 'vendors' && <Browse table="cfs_vendors" search={['name', 'gstin', 'city']} cols={[{ k: 'name', label: 'Vendor' }, { k: 'gstin', label: 'GSTIN' }, { k: 'tds_pct', label: 'TDS %', right: true }, { k: 'tds_section', label: 'TDS section' }, { k: 'city', label: 'City' }, { k: 'status', label: 'Status' }]} />}
      {active === 'items' && <Browse table="cfs_items" search={['name', 'sac']} cols={[{ k: 'name', label: 'Item' }, { k: 'sac', label: 'SAC' }, { k: 'gst_rate', label: 'GST %', right: true }, { k: 'zoho_id', label: 'Zoho ID' }, { k: 'status', label: 'Status' }]} />}
      {active === 'parties' && <Browse table="cfs_parties" search={['name', 'kind', 'address']} cols={[{ k: 'name', label: 'Name' }, { k: 'kind', label: 'Kind' }, { k: 'address', label: 'Address' }, { k: 'gstin', label: 'GSTIN' }]} />}
      {active === 'lines' && <Browse table="cfs_lines" search={['name']} cols={[{ k: 'name', label: 'Shipping line' }]} />}
      {active === 'vessels' && <Browse table="cfs_vessels" search={['name']} cols={[{ k: 'name', label: 'Vessel' }]} />}
      {active === 'lists' && <Lists canEdit={a.can('cfs.masters.use')} />}
      {active === 'tariffs' && <CfsTariffs canEdit={a.can('cfs.tariffs.use')} />}
      {active === 'charges' && <CfsChargeMaster canEdit={a.can('cfs.tariffs.use')} />}
      {active === 'sync' && <SyncLog canEdit={a.can('cfs.masters.use')} />}
      {a.can('cfs.masters.view') && active === 'lists' && <Note>CHAs are added from the job order when first used.</Note>}
    </>
  )
}
