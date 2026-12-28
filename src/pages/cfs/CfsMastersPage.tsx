import { useMemo, } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Button } from '../../components/ui/Button'
import { toast } from '../../components/ui/Toast'
import { useAccess } from '../../lib/access'
import { useCfsTenant, useRows, fmtDT } from '../../lib/cfs/core'
import { useAuthStore } from '../../store/useAuthStore'
import {  Chip, ErrorLine, Input,  NoAccess,  Table, Td, Tr } from '../../components/cfs/ui'
import { Back, GoCard } from '../../components/cfs/Sheet'
import { CfsBuyRates } from './CfsBuyRates'
import { CfsChargeMaster, CfsTariffs } from './CfsTariffs'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { MasterList, MastersHub } from './CfsMasterEdit'
import { CfsLists, MissingRates } from './CfsMasterTools'
import { useBackState } from '../../lib/backState'

type Row = Record<string, string | number | null>
function Browse({ table, cols, search }: { table: string; cols: { k: string; label: string; right?: boolean }[]; search: string[] }) {
  const r = useRows<Row>(table, { order: 'name', asc: true, limit: 2000 })
  const [q, setQ] = useBackState(`cfs-masters.${table}.q`, '')
  const [page, setPage] = useBackState(`cfs-masters.${table}.page`, 0)
  const rows = useMemo(() => { const s = q.trim().toLowerCase(); return s ? r.rows.filter((x) => search.some((k) => String(x[k] ?? '').toLowerCase().includes(s))) : r.rows }, [r.rows, q, search])
  const per = 50
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3"><div className="w-full max-w-sm"><Input placeholder="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} /></div><span className="text-[13px] text-mut">{rows.length} of {r.rows.length}</span></div>
      <ErrorLine msg={r.error} />
      <Table head={cols.map((c) => c.label)} loading={r.loading} empty="Nothing here yet.">
        {rows.slice(page * per, page * per + per).map((x, i) => <Tr key={i}>{cols.map((c) => <Td key={c.k} right={c.right}>{c.k === 'status' ? <Chip tone={x[c.k] === 'Active' ? 'green' : 'gray'}>{String(x[c.k] ?? '')}</Chip> : String(x[c.k] ?? '')}</Td>)}</Tr>)}
      </Table>
      {rows.length > per && <div className="mt-3 flex items-center justify-end gap-2 text-[13px]"><Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-mut">Page {page + 1} of {Math.ceil(rows.length / per)}</span><Button variant="secondary" size="sm" disabled={(page + 1) * per >= rows.length} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </>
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
      <div className="mb-3 flex items-center justify-between"><p className="text-[13px] text-mut">Zoho is not connected for Fedrex yet. Customers and vendors are kept in the ERP; once Zoho is connected, entries added here are matched to Zoho.</p>{canEdit && <Button variant="secondary" onClick={refresh}>Refresh from Zoho</Button>}</div>
      <Table head={['When', 'What', 'Action', 'Added', 'Changed', 'Failed', 'By', 'Detail']} loading={r.loading} empty="No syncs yet.">
        {r.rows.map((x) => <Tr key={x.id}><Td>{fmtDT(x.at)}</Td><Td bold>{x.entity}</Td><Td>{x.action}</Td><Td right>{x.added}</Td><Td right>{x.changed}</Td><Td right>{x.failed}</Td><Td>{x.by_name}</Td><Td className="whitespace-normal">{x.detail}</Td></Tr>)}
      </Table>
    </>
  )
}

const RATE_PAGES = [
  { key: 'tariffs', title: 'Our tariff', text: 'What we charge each customer: handling, storage and other charges' }, { key: 'buying', title: 'CFS rates', text: 'What MSWC and DRT charge us. Their bills are checked against these' },
  { key: 'missing', title: 'Missing rates', text: 'Charges an invoice would find no price for' }, { key: 'charges', title: 'Charge list', text: 'Every charge with its GST, SAC and standard rate' },
]

export function CfsMastersPage() {
  const a = useAccess()
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam(useInTab() ? 'sub' : 'tab', 'hub')
  const [, setOpen] = useUrlParam<string>('open', '', () => true)
  const m = a.can('cfs.masters.view')
  const tabs = [...(m ? [{ key: 'hub', label: 'All masters' }, { key: 'customers', label: 'Customers' }, { key: 'vendors', label: 'Vendors' }, { key: 'items', label: 'Items' }, { key: 'parties', label: 'CHA, shipper, consignee' }, { key: 'lines', label: 'Shipping lines' }, { key: 'vessels', label: 'Vessels' }, { key: 'lists', label: 'Lists' }] : []), ...(a.can('cfs.tariffs.view') ? [{ key: 'rates', label: 'Tariffs and rates' }] : []), ...(m ? [{ key: 'sync', label: 'Sync log' }] : [])]
  // the four rate pages sit under one tab, behind their own cards (Siddharth, 28 Dec 2026); their old addresses still work
  const inside = a.can('cfs.tariffs.view') ? RATE_PAGES.find((p) => p.key === tab) : undefined
  const active = inside ? 'rates' : tabs.some((t) => t.key === tab) ? tab : tabs[0]?.key
  const go = (t: string) => { setTab(t); setOpen('') }
  if (!tabs.length) return <NoAccess what="masters" />
  return (
    <>
      <PageHeader title="Masters and tariffs" subtitle="Customers, vendors, CHAs, lines, vessels and charges, kept the RKS way; tariffs per customer and CFS." />
      <div className="mb-5"><Tabs tabs={tabs} active={active} onChange={go} /></div>
      {active === 'hub' && <MastersHub onOpen={(t, id) => { setTab(t); if (id) setOpen(id) }} />}
      {active === 'customers' && <MasterList table="cfs_customers" canEdit={a.can('cfs.masters.use')} />}
      {active === 'vendors' && <MasterList table="cfs_vendors" canEdit={a.can('cfs.masters.use')} />}
      {active === 'items' && <Browse table="cfs_items" search={['name', 'sac']} cols={[{ k: 'name', label: 'Item' }, { k: 'sac', label: 'SAC' }, { k: 'gst_rate', label: 'GST %', right: true }, { k: 'zoho_id', label: 'Zoho ID' }, { k: 'status', label: 'Status' }]} />}
      {active === 'parties' && <MasterList table="cfs_parties" canEdit={a.can('cfs.masters.use') || a.can('cfs.jo.use')} />}
      {active === 'lines' && <MasterList table="cfs_lines" canEdit={a.can('cfs.masters.use') || a.can('cfs.jo.use')} />}
      {active === 'vessels' && <MasterList table="cfs_vessels" canEdit={a.can('cfs.masters.use') || a.can('cfs.jo.use')} />}
      {active === 'lists' && <CfsLists canEdit={a.can('cfs.masters.use')} />}
      {active === 'rates' && !inside && <div className="grid gap-4 md:grid-cols-2">{RATE_PAGES.map((p) => <GoCard key={p.key} id={`rates-${p.key}`} title={p.title} text={p.text} onClick={() => go(p.key)} />)}</div>}
      {inside && <><Back onClick={() => go('rates')}>Back to Tariffs and rates</Back><h2 className="mb-3.5 text-[20px] font-semibold text-ink">{inside.title}<span className="block text-[14px] font-normal text-mut">{inside.text}</span></h2></>}
      {inside?.key === 'tariffs' && <CfsTariffs canEdit={a.can('cfs.tariffs.use')} />}
      {inside?.key === 'buying' && <CfsBuyRates canEdit={a.can('cfs.tariffs.use')} />}
      {inside?.key === 'missing' && <MissingRates />}
      {inside?.key === 'charges' && <CfsChargeMaster canEdit={a.can('cfs.tariffs.use')} />}
      {active === 'sync' && <SyncLog canEdit={a.can('cfs.masters.use')} />}
    </>
  )
}
