import { compareEta } from '../../lib/etaOrder'
import { todayIso } from '../ops/format'
import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { downloadXlsx, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { ColumnChooser } from '../list/ColumnChooser'
import { useSavedColumns } from '../list/useSavedColumns'
import { DataTable, type Column } from '../ui/DataTable'
import { Card } from '../ops/ui'
import { fmtDay, plural } from '../ops/format'
import { KlNvChip } from './KlNvChip'
import { KlNvoccSheet } from './KlNvoccSheet'
import { nvIsDone, nvStatusLabel } from '../../pages/kinetic/klNvList'
import type { NvItem } from '../../pages/kinetic/klNvData'
import { useBackState } from '../../lib/backState'

/**
 * NVOCC DSR view (plan part 2, 18 Dec), the same layout as the freight DSR (ops/OpsDsr): an Import DSR and an Export DSR of the open
 * bookings, read live from the bookings and never typed separately, and the customer arrival sheet for imports. Pick a customer,
 * choose the columns, download Excel. No money column exists here, for anyone.
 */

type Pane = 'Import' | 'Export' | 'sheet'
const PANE_KEY = 'kl-nvocc-dsr-pane'

interface DsrCol { key: string; header: string; text: (b: NvItem) => string; render?: (b: NvItem) => ReactNode; mono?: boolean; sort?: (b: NvItem) => string | number | null; only?: 'Import' | 'Export' }

const boxNosText = (b: NvItem) => b.boxNos.join(', ')
const COLS: DsrCol[] = [
  { key: 'booking', header: 'Booking no.', text: (b) => b.ref, mono: true },
  { key: 'hbl', header: 'HBL no.', text: (b) => b.hbl, mono: true },
  { key: 'containers', header: 'Containers', text: (b) => b.boxText },
  { key: 'boxNos', header: 'Container nos.', text: boxNosText, mono: true,
    render: (b) => <span title={boxNosText(b) || undefined}>{b.boxNos.length ? `${b.boxNos.slice(0, 2).join(', ')}${b.boxNos.length > 2 ? ` +${b.boxNos.length - 2}` : ''}` : '—'}</span> },
  { key: 'cro', header: 'CRO no.', text: (b) => b.cros.join(', '), mono: true, only: 'Export' },
  { key: 'shipper', header: 'Shipper', text: (b) => b.shipper, only: 'Import' },
  { key: 'consignee', header: 'Consignee', text: (b) => b.consignee, only: 'Export' },
  { key: 'vessel', header: 'Vessel', text: (b) => b.vessel },
  { key: 'pol', header: 'POL', text: (b) => b.pol },
  { key: 'pod', header: 'POD', text: (b) => b.pod },
  { key: 'fpod', header: 'FPOD', text: (b) => (b.fpod && b.fpod !== b.pod ? b.fpod : '') },
  { key: 'cutoff', header: 'Cut-off', text: (b) => (b.cutoff ? fmtDay(b.cutoff) : ''), sort: (b) => b.cutoff, only: 'Export' },
  { key: 'etd', header: 'ETD (POL)', text: (b) => (b.etd ? fmtDay(b.etd) : ''), sort: (b) => b.etd },
  { key: 'eta', header: 'ETA (POD)', text: (b) => (b.eta ? fmtDay(b.eta) : ''), sort: (b) => b.eta },
  { key: 'do', header: 'DO no.', text: (b) => b.dos.join(', '), mono: true, only: 'Import' },
  { key: 'status', header: 'Status', text: (b) => nvStatusLabel(b.status), render: (b) => <KlNvChip status={b.status} /> },
  { key: 'next', header: 'Next step', text: (b) => b.next },
]

function NvDsrReport({ dir, items, canDownload }: { dir: 'Import' | 'Export'; items: NvItem[] | undefined; canDownload: boolean }) {
  const navigate = useNavigate()
  const cols = useMemo(() => COLS.filter((c) => !c.only || c.only === dir), [dir])
  const keys = useMemo(() => cols.map((c) => c.key), [cols])
  const [visible, setVisible] = useSavedColumns(`kl-nvocc-dsr-${dir.toLowerCase()}`, keys, keys)
  const [customer, setCustomer] = useBackState('kl-dsr.customer', '')
  const [msg, setMsg] = useState('')
  // the open bookings of this direction: empty returned, closed and cancelled stay out (as the freight DSR leaves closed ones out)
  const rows = useMemo(() => items?.filter((b) => b.type === dir && !nvIsDone(b.status) && !b.b.cancelled), [items, dir])
  const customers = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>()
    for (const b of rows ?? []) { const k = b.customer.trim().toLowerCase(); if (!k) continue; const c = m.get(k) ?? { name: b.customer, n: 0 }; c.n++; m.set(k, c) }
    return [...m.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name))
  }, [rows])
  const list = useMemo(() => (rows ?? []).filter((b) => !customer || b.customer.trim().toLowerCase() === customer)
    .sort((a, b) => compareEta(a.eta, b.eta) || b.created.localeCompare(a.created) || b.ref.localeCompare(a.ref, undefined, { numeric: true })), [rows, customer])
  const shown = cols.filter((c) => c.key === 'booking' || visible.includes(c.key))
  const columns: Column<NvItem>[] = shown.map((c) => ({ key: c.key, header: c.header, mono: c.mono, render: c.render ?? ((b: NvItem) => c.text(b) || '—'), sortValue: c.sort ?? c.text }))
  const name = customers.find(([k]) => k === customer)?.[1].name ?? ''

  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const brandLogo = useCompanyBrand().logoUrl
  const download = async () => {
    setMsg('')
    const spec: SheetSpec = {
      title: `${dir} DSR`,
      ...sheetBrand(companyName, brandLogo),
      heading: [`${dir} daily status report${name ? `: ${name}` : ''}`, `Date: ${fmtDay(new Date().toISOString())}`],
      subtitle: [plural(list.length, `open ${dir.toLowerCase()} booking`)],
      noGroups: true,
      cols: [{ label: 'Sr', group: '' }, ...shown.map((c) => ({ label: c.header, group: '' }))],
      rows: list.map((b, i) => [String(i + 1), ...shown.map((c) => c.text(b))]),
    }
    const m = await downloadXlsx(spec, `nvocc-${dir.toLowerCase()}-dsr-${(name || 'all').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${todayIso()}.xlsx`)
    if (m) setMsg(m)
  }

  return (
    <>
      {msg && <p className="ops-note">{msg}</p>}
      {customer && rows && (
        <p className="ops-note flex flex-wrap items-center gap-2" data-testid="kl-dsr-filter-note">
          Showing {plural(list.length, 'booking')} of {rows.length} for customer {name}.
          <button type="button" className="ops-btn ops-btn-sm" onClick={() => setCustomer('')}>Show all customers</button>
        </p>
      )}
      <Card>
        <DataTable<NvItem>
          screen={`kl-nvocc-dsr-${dir.toLowerCase()}`}
          loading={!rows}
          rows={list}
          rowKey={(b) => b.id}
          onRowClick={(b) => navigate(`/nvocc/${b.id}`)}
          rowHref={(b) => `/nvocc/${b.id}`} rowLabel={(b) => `Open ${b.ref}`}
          columns={columns}
          empty={{ title: customer ? `This customer has no open ${dir.toLowerCase()} bookings` : `No open ${dir.toLowerCase()} bookings` }}
          toolbar={<>
            <label className="ops-cap flex items-center gap-2">Customer
              <select className="ops-input min-w-[220px]" value={customer} onChange={(e) => setCustomer(e.target.value)}>
                <option value="">All customers</option>
                {customers.map(([k, c]) => <option key={k} value={k}>{c.name} ({c.n})</option>)}
              </select></label>
            <button type="button" className="ops-btn ops-btn-sm" disabled title="Sending from the ERP is off for now. Download the Excel and attach it to your mail.">Email to customer</button>
            {canDownload && <button type="button" className="ops-btn ops-btn-sm" disabled={!list.length} onClick={() => void download()}>Download Excel</button>}
            <ColumnChooser columns={cols.filter((c) => c.key !== 'booking').map((c) => ({ key: c.key, label: c.header }))} visible={visible} onChange={setVisible} fixed={['Booking no.']} />
          </>}
        />
      </Card>
    </>
  )
}

export function KlNvoccDsr({ items, canDownload }: { items: NvItem[] | undefined; canDownload: boolean }) {
  const [pane, setPaneRaw] = useState<Pane>(() => {
    try { const v = window.sessionStorage.getItem(PANE_KEY); return v === 'Export' || v === 'sheet' ? v : 'Import' } catch { return 'Import' }
  })
  const setPane = (p: Pane) => { setPaneRaw(p); try { window.sessionStorage.setItem(PANE_KEY, p) } catch { /* private mode */ } }
  const panes: [Pane, string][] = [['Import', 'Import DSR'], ['Export', 'Export DSR'], ['sheet', 'Arrival sheet']]
  return (
    <div className="ops space-y-3">
      <div role="tablist" aria-label="DSR view" className="inline-flex rounded-btn border border-line p-0.5">
        {panes.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={pane === k} onClick={() => setPane(k)}
            className={`ops-btn ops-btn-sm border-0 ${pane === k ? 'ops-btn-primary' : ''}`}>{label}</button>
        ))}
      </div>
      {pane === 'sheet' ? <KlNvoccSheet items={items} canDownload={canDownload} />
        : <NvDsrReport key={pane} dir={pane} items={items} canDownload={canDownload} />}
    </div>
  )
}
