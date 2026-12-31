import { compareEta } from '../../lib/etaOrder'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { downloadPdf, downloadXlsx, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { Card } from '../ops/ui'
import { loadPortCountries, portCountry } from '../ops/data'
import { fmtDay, plural, todayIso } from '../ops/format'
import { loadNvClocks, type NvClockRow, type NvItem } from '../../pages/kinetic/klNvData'
import { nvFreeTill, nvSheetKeeps, nvSheetStatus, nvSearchHit } from '../../pages/kinetic/klNvList'
import { entryGet, entrySet, isReturning } from '../../lib/backState'

/**
 * NVOCC arrival sheet (plan part 2, 18 Dec), laid out like RKS's customer sheet (ops/OpsCustomerSheet): the open NVOCC imports, one
 * section per POL country, filled from the live bookings and never typed. It adds the box numbers and "Free days till" (the last
 * free day of the box whose free days end first, from the same clock Free days and D&D uses). A shipment drops off once its boxes
 * are returned empty (RKS drops at Empty drop-off). Bookings on hold never go to a customer. No money column exists here.
 */

type SortKey = 'added' | 'booking' | 'hbl' | 'containers' | 'shipper' | 'pol' | 'pod' | 'fpod' | 'line' | 'vessel' | 'etd' | 'eta' | 'status' | 'freeTill'
interface Sort { key: SortKey; dir: 'asc' | 'desc' }
interface Filters { customer: string; country: string; line: string; port: string; q: string; sort: Sort }
interface Row { b: NvItem; country: string; freeTill: string | null }
interface SheetCol { key: SortKey | 'boxNos'; header: string; text: (r: Row) => string; sort?: (r: Row) => string | number | null; mono?: boolean; center?: boolean }

const STORE = 'kl-nvocc-arrival-sheet'
const DEFAULT: Filters = { customer: '', country: '', line: '', port: '', q: '', sort: { key: 'eta', dir: 'asc' } }

const COLS: SheetCol[] = [
  { key: 'booking', header: 'Booking No.', text: (r) => r.b.ref, mono: true },
  { key: 'hbl', header: 'HBL No.', text: (r) => r.b.hbl, mono: true },
  { key: 'containers', header: 'Containers', text: (r) => r.b.boxText, sort: (r) => r.b.qty || null, center: true },
  { key: 'boxNos', header: 'Container Nos.', text: (r) => r.b.boxNos.join(', '), mono: true },
  { key: 'shipper', header: 'Shipper', text: (r) => r.b.shipper },
  { key: 'pol', header: 'POL', text: (r) => r.b.pol, center: true },
  { key: 'pod', header: 'POD', text: (r) => r.b.pod, center: true },
  { key: 'fpod', header: 'FPOD', text: (r) => r.b.fpod || r.b.pod, center: true },
  { key: 'line', header: 'Line', text: (r) => r.b.line },
  { key: 'vessel', header: 'Vessel', text: (r) => r.b.vessel },
  { key: 'etd', header: 'ETD POL', text: (r) => (r.b.etd ? fmtDay(r.b.etd) : ''), sort: (r) => r.b.etd?.slice(0, 10) ?? null, center: true },
  { key: 'eta', header: 'ETA POD', text: (r) => (r.b.eta ? fmtDay(r.b.eta) : ''), sort: (r) => r.b.eta?.slice(0, 10) ?? null, center: true },
  { key: 'status', header: 'Status', text: (r) => nvSheetStatus(r.b.status), center: true },
  { key: 'freeTill', header: 'Free days till', text: (r) => (r.freeTill ? fmtDay(r.freeTill) : ''), sort: (r) => r.freeTill, center: true },
]

function compare(a: string | number | null, b: string | number | null, dir: 'asc' | 'desc'): number {
  const ea = a === null || a === '', eb = b === null || b === ''
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1
  const r = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  return dir === 'asc' ? r : -r
}

function readSaved(): Filters {
  try {
    // Siddharth (21 Dec): kept per history step, so Back (or a reload) brings the sheet back as it was left; a fresh open starts on everything
    const v = isReturning() ? entryGet<Partial<Filters> & { at?: number }>(STORE) : undefined
    if (!v) return DEFAULT
    return { ...DEFAULT, ...v, sort: v.sort?.key ? { key: v.sort.key, dir: v.sort.dir === 'asc' ? 'asc' : 'desc' } : DEFAULT.sort }
  } catch { return DEFAULT }
}

/** only: the sheet of one customer, on that customer's page (MD view); `items` then holds that customer's bookings alone. */
export function KlNvoccSheet({ items, canDownload, only }: { items: NvItem[] | undefined; canDownload: boolean; only?: string }) {
  const navigate = useNavigate()
  const [f, setF] = useState<Filters>(() => (only === undefined ? readSaved() : DEFAULT))
  const [countries, setCountries] = useState<Map<string, string> | null>(null)
  const [clocks, setClocks] = useState<Map<string, NvClockRow[]> | null>(null)
  const [msg, setMsg] = useState('')
  const set = (patch: Partial<Filters>) => { setMsg(''); setF((old) => ({ ...old, ...patch })) }
  useEffect(() => { if (only === undefined) entrySet(STORE, { ...f, at: Date.now() }) }, [f, only])
  useEffect(() => {
    let live = true
    loadPortCountries().then((m) => { if (live) setCountries(m) }).catch(() => { if (live) setCountries(new Map()) })
    return () => { live = false }
  }, [])

  // the imports that can be on the sheet (open, not on hold); the box clocks are read for these only
  const imports = useMemo(() => items?.filter((b) => b.type === 'Import' && nvSheetKeeps(b.status, !!b.b.cancelled, [])), [items])
  const idKey = useMemo(() => (imports ?? []).map((b) => b.dbId).filter(Boolean).join(','), [imports])
  useEffect(() => {
    if (!imports) return
    let live = true
    setClocks(null)
    void loadNvClocks(idKey ? idKey.split(',') : []).then((m) => { if (live) setClocks(m) }, () => { if (live) setClocks(new Map()) })
    return () => { live = false }
  }, [idKey, !!imports]) // eslint-disable-line react-hooks/exhaustive-deps

  const base: Row[] = useMemo(() => (imports ?? []).flatMap((b) => {
    const boxes = (b.dbId ? clocks?.get(b.dbId) : undefined) ?? []
    if (!nvSheetKeeps(b.status, !!b.b.cancelled, boxes)) return []
    return [{ b, country: (countries ? portCountry(countries, null, b.pol) : '') || 'OTHER', freeTill: nvFreeTill(boxes, b.b) }]
  }), [imports, clocks, countries])

  const options = useMemo(() => {
    const count = (pick: (r: Row) => string, key?: (r: Row) => string) => {
      const m = new Map<string, { label: string; n: number }>()
      for (const r of base) { const label = pick(r); if (!label) continue; const k = key ? key(r) : label; const c = m.get(k) ?? { label, n: 0 }; c.n++; m.set(k, c) }
      return [...m.entries()].sort((a, b) => a[1].label.localeCompare(b[1].label))
    }
    return { customers: count((r) => r.b.customer, (r) => r.b.customer.trim().toLowerCase()), countries: count((r) => r.country), lines: count((r) => r.b.line), ports: count((r) => r.b.pol) }
  }, [base])

  const sections = useMemo(() => {
    const col = COLS.find((c) => c.key === f.sort.key)
    const val = f.sort.key === 'added' || !col ? (r: Row) => r.b.created || null : col.sort ?? col.text
    const list = base.filter((r) => (!f.customer || r.b.customer.trim().toLowerCase() === f.customer) && (!f.country || r.country === f.country)
      && (!f.line || r.b.line === f.line) && (!f.port || r.b.pol === f.port)
      && nvSearchHit([r.b.ref, r.b.hbl, r.b.mbl, r.b.shipper, r.b.consignee, r.b.customer, r.b.vessel, ...r.b.boxNos, ...r.b.dos], f.q))
      .sort((a, b) => (f.sort.key === 'eta' && f.sort.dir === 'asc' ? compareEta(a.b.eta, b.b.eta) : compare(val(a), val(b), f.sort.dir)) || compare(a.b.ref, b.b.ref, 'desc'))
    const m = new Map<string, Row[]>()
    for (const r of list) m.set(r.country, [...(m.get(r.country) ?? []), r])
    return [...m.entries()].map(([country, rows]) => ({ country, rows, containers: rows.reduce((n, r) => n + (r.b.qty || 0), 0) }))
      .sort((a, b) => (a.country === 'OTHER' ? 1 : 0) - (b.country === 'OTHER' ? 1 : 0) || b.rows.length - a.rows.length || a.country.localeCompare(b.country))
  }, [base, f])

  const total = { ships: sections.reduce((n, s) => n + s.rows.length, 0), conts: sections.reduce((n, s) => n + s.containers, 0) }
  const customerName = only ?? options.customers.find(([k]) => k === f.customer)?.[1].label ?? ''
  const filtered = !!(f.customer || f.country || f.line || f.port || f.q)
  const sortBy = (key: SortKey) => set({ sort: f.sort.key === key ? { key, dir: f.sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'booking' ? 'desc' : 'asc' } })

  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const brandLogo = useCompanyBrand().logoUrl
  const today = fmtDay(todayIso())
  const heading = `${customerName ? customerName.toUpperCase() : 'ALL CUSTOMERS'}: ${f.country ? `${f.country} ` : ''}IMPORT ARRIVAL SHEET`
  const spec = (): SheetSpec => {
    const out: string[][] = [], kinds: ('row' | 'band' | 'head')[] = []
    for (const s of sections) {
      out.push([`${s.country} IMPORTS · ${plural(s.rows.length, 'shipment')} · ${plural(s.containers, 'container')}`, ...COLS.slice(1).map(() => '')]); kinds.push('band')
      out.push(COLS.map((c) => c.header)); kinds.push('head')
      for (const r of s.rows) { out.push(COLS.map((c) => c.text(r))); kinds.push('row') }
    }
    const lane = [f.line && `Line: ${f.line}`, f.port && `POL: ${f.port}`, f.q && `Search: ${f.q}`].filter(Boolean).join(' · ')
    return {
      title: 'Arrival sheet', ...sheetBrand(companyName, brandLogo), heading: [heading, `Date: ${today}`],
      subtitle: [`${customerName ? `Customer: ${customerName} · ` : ''}${plural(total.ships, 'shipment')}, ${plural(total.conts, 'container')}${lane ? ` · ${lane}` : ''}`],
      cols: COLS.map((c) => ({ label: c.header, group: customerName })), rows: out, rowKinds: kinds, noGroups: true, theme: { head: '1F3A5F', band: '1F3A5F' }, repeatHead: true,
    }
  }
  const fileName = (ext: string) => `${(customerName || 'All_customers').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '')}_NVOCC_Arrival_sheet_${todayIso().replace(/-/g, '')}.${ext}`
  const run = async (fn: typeof downloadXlsx, ext: string) => { setMsg(''); const m = await fn(spec(), fileName(ext)); if (m) setMsg(m) }

  const loading = !items || !countries || !clocks
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        {only === undefined && <label className="ops-cap flex flex-col gap-1">Customer
          <select className="ops-input min-w-[200px] max-w-[280px]" value={f.customer} onChange={(e) => set({ customer: e.target.value })}>
            <option value="">All customers</option>
            {options.customers.map(([k, c]) => <option key={k} value={k}>{c.label} ({c.n})</option>)}
          </select></label>}
        <label className="ops-cap flex flex-col gap-1">Country
          <select className="ops-input" value={f.country} onChange={(e) => set({ country: e.target.value })}>
            <option value="">All countries</option>
            {options.countries.map(([k, c]) => <option key={k} value={k}>{c.label} ({c.n})</option>)}
          </select></label>
        <label className="ops-cap flex flex-col gap-1">Line
          <select className="ops-input" value={f.line} onChange={(e) => set({ line: e.target.value })}>
            <option value="">All lines</option>
            {options.lines.map(([k, c]) => <option key={k} value={k}>{c.label} ({c.n})</option>)}
          </select></label>
        <label className="ops-cap flex flex-col gap-1">POL
          <select className="ops-input" value={f.port} onChange={(e) => set({ port: e.target.value })}>
            <option value="">All POLs</option>
            {options.ports.map(([k, c]) => <option key={k} value={k}>{c.label} ({c.n})</option>)}
          </select></label>
        <label className="ops-cap flex flex-col gap-1">Search
          <input className="ops-input w-[200px]" value={f.q} placeholder="Booking, BL, container, shipper" onChange={(e) => set({ q: e.target.value })} /></label>
        <button type="button" className="ops-btn" aria-pressed={f.sort.key === 'added'} title="Newest-added booking on top in every section; click again to turn it round"
          onClick={() => set({ sort: { key: 'added', dir: f.sort.key === 'added' && f.sort.dir === 'desc' ? 'asc' : 'desc' } })}>
          {f.sort.key === 'added' && f.sort.dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
          {f.sort.key === 'added' && f.sort.dir === 'asc' ? 'Oldest added first' : 'Newest added first'}
        </button>
        {filtered && <button type="button" className="ops-btn" onClick={() => set({ customer: '', country: '', line: '', port: '', q: '' })}>Clear filters</button>}
        {canDownload && <span className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" className="ops-btn ops-btn-sm" disabled={!total.ships || loading} onClick={() => void run(downloadXlsx, 'xlsx')}>Download Excel</button>
          <button type="button" className="ops-btn ops-btn-sm" disabled={!total.ships || loading} onClick={() => void run(downloadPdf, 'pdf')}>Download PDF</button>
        </span>}
      </div>
      {msg && <p className="ops-note">{msg}</p>}
      {loading && <Card><p className="px-4 py-6 ops-cap">Loading the arrival sheet…</p></Card>}
      {!loading && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="ops-h2">{heading}</h2>
            <span className="ops-cap">{today} · {plural(total.ships, 'shipment')} · {plural(total.conts, 'container')}</span>
          </div>
          {filtered && total.ships < base.length && (
            <p className="ops-note flex flex-wrap items-center gap-2" data-testid="kl-sheet-filter-note">
              Showing {total.ships} of {plural(base.length, 'open import shipment')} because a filter is on.
              <button type="button" className="ops-btn ops-btn-sm" onClick={() => set({ customer: '', country: '', line: '', port: '', q: '' })}>Show all</button>
            </p>
          )}
          {sections.length === 0 && <Card><p className="px-4 py-6 ops-cap">{filtered ? 'No open imports match these filters.' : 'No open NVOCC imports.'}</p></Card>}
          {sections.map((s) => (
            <Card key={s.country} className="ops-sheet">
              <div className="ops-sheet-band">{s.country} IMPORTS <span className="ops-sheet-band-n">· {plural(s.rows.length, 'shipment')} · {plural(s.containers, 'container')}</span></div>
              <div className="overflow-x-auto">
                <table className="ops-sheet-table">
                  <thead>
                    <tr>{COLS.map((c) => {
                      const on = f.sort.key === c.key
                      return (
                        <th key={c.key} aria-sort={on ? (f.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                          {c.key === 'boxNos' ? <span className="inline-flex w-full justify-center px-2 py-[7px]">{c.header}</span> : (
                            <button type="button" onClick={() => sortBy(c.key as SortKey)} title={`Sort by ${c.header}`}>
                              {c.header}{on && (f.sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                            </button>
                          )}
                        </th>
                      )
                    })}</tr>
                  </thead>
                  <tbody>
                    {s.rows.map((r) => (
                      <tr key={r.b.id} className="ops-click" title={`Booking ${r.b.ref}${r.b.customer ? ` · ${r.b.customer}` : ''}`} onClick={() => navigate(`/nvocc/${r.b.id}`)}>
                        {COLS.map((c) => <td key={c.key} className={`${c.mono ? 'mono' : ''} ${c.center ? 'text-center' : ''} ${c.key === 'boxNos' ? 'whitespace-normal' : ''}`}>{c.key === COLS[0].key ? <Link className="text-inherit no-underline" to={`/nvocc/${r.b.id}`} aria-label={`Open ${r.b.ref}`} onClick={(e) => e.stopPropagation()}>{c.text(r) || r.b.ref}</Link> : c.text(r)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
          <p className="ops-cap">Built from the open NVOCC imports (bookings on hold are left out). A shipment leaves the sheet once its boxes are returned empty. Free days till is the last free day of the box whose free days end first, from the same clock as Free days and D&D; it is blank until a box is discharged. The ERP sends nothing: download the sheet and send it yourself.</p>
        </>
      )}
    </div>
  )
}
