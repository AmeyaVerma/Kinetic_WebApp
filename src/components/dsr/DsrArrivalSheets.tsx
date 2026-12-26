import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Copy, Download, Monitor } from 'lucide-react'
import { ScreenView } from './ScreenView'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { rowContainers } from '../../lib/dsrData'
import { downloadPdf, downloadXlsx, downloadXlsxZip, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useAuthStore } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useRksLook } from '../../lib/company'
import { reloadedHere } from '../../lib/arrival'

type SheetRow = Record<string, unknown>
const BASE_COLS: { key: string; label: string; date?: boolean }[] = [
  { key: 'booking_no', label: 'Booking no.' }, { key: 'hbl_no', label: 'HBL no.' }, { key: 'mbl_no', label: 'MBL no.' }, { key: 'containers', label: 'Containers' },
  { key: 'shipper', label: 'Shipper' }, { key: 'pol', label: 'POL' }, { key: 'pod', label: 'POD' }, { key: 'fpod', label: 'FPOD' },
  { key: 'line', label: 'Line' }, { key: 'vessel', label: 'Vessel' }, { key: 'etd_pol', label: 'ETD POL', date: true }, { key: 'eta_nhava_sheva', label: 'ETA Nhava Sheva', date: true },
]
const str = (v: unknown) => (v == null ? '' : String(v))
const NAVY = { head: '1F3A5F', band: '1F3A5F' }
const cell = (c: (typeof BASE_COLS)[number], r: SheetRow) => (c.date ? fmtDate(str(r[c.key])) : c.key === 'containers' ? str(r.containers_label ?? r.containers) : str(r[c.key]))

/**
 * Customer arrival sheets (D3): one customer's open import shipments in blocks by POL country. Built from dsr_customer_sheet, which never returns agent, CHA,
 * money, remarks or internal dates. The ERP sends nothing: staff copy the table or download it and send it themselves.
 */
export function DsrArrivalSheets() {
  const access = useAccess()
  const [customers, setCustomers] = useState<string[] | null>(null)
  // The filter lives in the page address, so a lane view can be reopened or shared; the last choice is remembered on this computer.
  const [params, setParams] = useSearchParams()
  const customer = params.get('customer') ?? ''
  const type: 'Import' | 'Export' = params.get('type') === 'Export' ? 'Export' : 'Import'
  // more than one POL (import) or POD (export) can be picked at once: the pick is kept as a comma list in the address
  const polList = (params.get('pol') ?? '').split('|').filter(Boolean)
  const pol = polList.join('|')
  const sortBy = params.get('sort') ?? 'booking_asc'   // ascending by booking number unless the person picks otherwise
  const laneWord = type === 'Import' ? 'POL' : 'POD'
  // F46 (Siddharth, 25 Dec, "Line only"): the customer sheet shows the line, not the MBL number. RKS, and Kinetic since 26 Dec.
  const noMbl = useRksLook()
  const COLS = BASE_COLS.filter((c) => !(noMbl && c.key === 'mbl_no')).map((c) => (c.key === 'eta_nhava_sheva' ? { ...c, label: type === 'Import' ? 'ETA Nhava Sheva' : 'ETA at POD' } : c))
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const brandLogo = useCompanyBrand().logoUrl
  const setFilter = (c: string, p: string, t: 'Import' | 'Export' = type) => {
    const next = new URLSearchParams(params)
    if (c) next.set('customer', c); else next.delete('customer')
    if (p) next.set('pol', p); else next.delete('pol')
    if (t === 'Export') next.set('type', 'Export'); else next.delete('type')
    setParams(next, { replace: true })
    try { localStorage.setItem('rks-arrival-filter', JSON.stringify({ customer: c, pol: p, type: t })) } catch { /* private mode */ }
  }
  useEffect(() => {
    // Ameya (19 Dec): coming back to this screen starts every filter at All; only a browser reload of it keeps them
    if (customer || !reloadedHere()) return
    try { const v = JSON.parse(localStorage.getItem('rks-arrival-filter') ?? 'null') as { customer?: string; pol?: string; type?: 'Import' | 'Export' } | null; if (v?.customer) setFilter(v.customer, v.pol ?? '', v.type === 'Export' ? 'Export' : 'Import') } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [rows, setRows] = useState<SheetRow[] | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [screen, setScreen] = useState(false)

  useEffect(() => {
    let live = true
    setCustomers(null)
    void Promise.resolve(supabase.rpc('dsr_arrival_customers', { p_type: type })).then(async ({ data, error }) => {
      if (!live) return
      // before SQL 0760 is applied only the Import functions exist
      if (error && /could not find the function|does not exist|schema cache/i.test(error.message) && type === 'Import') {
        const old = await Promise.resolve(supabase.rpc('dsr_sheet_customers'))
        if (!live) return
        if (old.error) setErr(old.error.message); else setCustomers(((old.data as string[]) ?? []))
        return
      }
      if (error) setErr(error.message); else setCustomers(((data as string[]) ?? []))
    })
    return () => { live = false }
  }, [type])
  useEffect(() => {
    if (!customer) { setRows(null); return }
    let live = true
    setRows(null)
    const done = (data: unknown) => setRows(((data as SheetRow[]) ?? []).map((r) => ({ ...r, containers_label: rowContainers(r) })))
    void Promise.resolve(supabase.rpc('dsr_arrival_sheet', { p_customer: customer, p_type: type })).then(async ({ data, error }) => {
      if (!live) return
      if (error && /could not find the function|does not exist|schema cache/i.test(error.message) && type === 'Import') {
        const old = await Promise.resolve(supabase.rpc('dsr_customer_sheet', { p_customer: customer }))
        if (!live) return
        if (old.error) setErr(old.error.message); else done(old.data)
        return
      }
      if (error) setErr(error.message); else done(data)
    })
    return () => { live = false }
  }, [customer, type])

  const polCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of rows ?? []) { const k = str(r.sector) || 'OTHER'; m.set(k, (m.get(k) ?? 0) + 1) }
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [rows])
  const blocks = useMemo(() => {
    const m = new Map<string, SheetRow[]>()
    const src = (rows ?? []).filter((x) => polList.length === 0 || polList.includes(str(x.sector) || 'OTHER'))
    if (sortBy && sortBy !== 'none') src.sort((a, b) => str(a.booking_no).localeCompare(str(b.booking_no), undefined, { numeric: true, sensitivity: 'base' }) * (sortBy === 'booking_desc' ? -1 : 1))
    for (const r of src) { const k = str(r.sector) || 'OTHER'; m.set(k, [...(m.get(k) ?? []), r]) }
    return [...m.entries()].map(([sector, list]) => ({ sector, list, containers: list.reduce((n, r) => n + (Number(r.containers) || 0), 0) }))
  }, [rows, pol, sortBy])

  const lane = polList.map((x) => x.toUpperCase()).join(', ')
  const word = type.toUpperCase()
  const heading = `${customer.toUpperCase()} — ${lane ? `${lane} ` : ''}${word} SHIPMENT UPDATE`
  const today = fmtDate(new Date())
  const shipLabel = (n: number) => `${n} shipment${n === 1 ? '' : 's'}`
  const totals = { ships: blocks.reduce((n, b) => n + b.list.length, 0), conts: blocks.reduce((n, b) => n + b.containers, 0) }
  type Block = (typeof blocks)[number]
  const flat = (use: Block[] = blocks): { rows: string[][]; kinds: ('row' | 'band' | 'total' | 'head')[] } => {
    const rows: string[][] = [], kinds: ('row' | 'band' | 'total' | 'head')[] = []
    for (const b of use) {
      rows.push([`${b.sector} ${word}S · ${shipLabel(b.list.length)} · ${b.containers} container${b.containers === 1 ? '' : 's'}`, ...COLS.slice(1).map(() => '')]); kinds.push('band')
      rows.push(COLS.map((c) => c.label)); kinds.push('head')
      for (const r of b.list) { rows.push(COLS.map((c) => cell(c, r))); kinds.push('row') }
    }
    return { rows, kinds }
  }
  const spec = (use: Block[] = blocks, laneName = pol): SheetSpec => {
    const f = flat(use)
    const t = { ships: use.reduce((n, b) => n + b.list.length, 0), conts: use.reduce((n, b) => n + b.containers, 0) }
    const head = `${customer.toUpperCase()} — ${laneName ? `${laneName.toUpperCase().split('|').join(', ')} ` : ''}${word} SHIPMENT UPDATE`
    return { title: 'Arrival sheet', ...sheetBrand(companyName, brandLogo), heading: [head, `Date: ${today}`],
      subtitle: [`Customer: ${customer} · ${type}${type === 'Import' ? ' POL' : ' POD'}: ${laneName ? laneName.split('|').join(', ') : 'all'} · ${shipLabel(t.ships)}, ${t.conts} containers`],
      cols: COLS.map((c) => ({ label: c.label, group: customer })), rows: f.rows, rowKinds: f.kinds, noGroups: true, theme: NAVY, repeatHead: true }
  }
  const fileName = (ext: string, lane = pol) => `${customer.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '')}${type === 'Export' ? '_Export' : ''}${lane ? `_${lane.replace(/[^a-z0-9]+/gi, '_')}` : ''}_Arrival_${today.replace(/-/g, '')}.${ext}`
  const runZip = async () => {
    setMsg(await downloadXlsxZip(blocks.map((b) => ({ spec: spec([b], b.sector), filename: fileName('xlsx', b.sector) })), fileName('zip', 'all_lanes')))
  }

  const copy = async () => {
    const text = [heading, today, '', ...blocks.flatMap((b) => [`${b.sector} ${word}S: ${b.list.length} shipment(s), ${b.containers} container(s)`, COLS.map((c) => c.label).join('\t'), ...b.list.map((r) => COLS.map((c) => cell(c, r)).join('\t')), ''])].join('\n')
    try { await navigator.clipboard.writeText(text); setMsg('Table copied.') } catch { setMsg('Copy was blocked by the browser.') }
  }
  const run = async (fn: typeof downloadXlsx, ext: string) => {
    const m = await fn(spec(), fileName(ext))
    setMsg(m)
  }

  if (err) return <p className="rounded-btn bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>
  if (!customers) return <Loading />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Import or Export" className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-heading" value={type} onChange={(e) => { setFilter('', '', e.target.value === 'Export' ? 'Export' : 'Import'); setMsg('') }}>
          <option value="Import">Import</option>
          <option value="Export">Export</option>
        </select>
        <select aria-label="Customer" className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading" value={customer} onChange={(e) => { setFilter(e.target.value, ''); setMsg('') }}>
          <option value="">Pick a customer</option>
          {customers.map((c) => <option key={c}>{c}</option>)}
        </select>
        {customer && rows && rows.length > 0 && (
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading" aria-label={laneWord}>{polList.length === 0 ? `All ${laneWord}s (${rows.length})` : `${laneWord}: ${polList.join(', ')}`}</summary>
            <div className="absolute z-20 mt-1 max-h-64 min-w-[14rem] overflow-auto rounded-card border border-line bg-surface p-2 shadow-lg">
              <button type="button" className="mb-1 text-[11px] text-link hover:underline" onClick={() => { setFilter(customer, ''); setMsg('') }}>Show all</button>
              {polCounts.map(([k, n]) => (
                <label key={k} className="flex items-center gap-2 py-0.5 text-xs text-heading">
                  <input type="checkbox" className="accent-primary" checked={polList.includes(k)} onChange={(e) => { const nx = e.target.checked ? [...polList, k] : polList.filter((x) => x !== k); setFilter(customer, nx.join('|')); setMsg('') }} />{k} ({n})
                </label>
              ))}
            </div>
          </details>
        )}
        {customer && rows && rows.length > 0 && (
          <select aria-label="Sort" className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading" value={sortBy} onChange={(e) => { const n = new URLSearchParams(params); if (e.target.value) n.set('sort', e.target.value); else n.delete('sort'); setParams(n, { replace: true }) }}>
            <option value="none">Sort: as received</option>
            <option value="booking_asc">Booking no. low to high</option>
            <option value="booking_desc">Booking no. high to low</option>
          </select>
        )}
        {customer && rows && rows.length > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setScreen(true)} title="A clean page with no menus: fits the screen, with this customer, POL and sort"><Monitor size={13} /> Page for screenshot</Button>
            <Button size="sm" variant="secondary" onClick={() => void copy()}><Copy size={13} /> Copy table</Button>
            {access.can('dsr.download_xlsx.use') && <Button size="sm" variant="secondary" onClick={() => void run(downloadXlsx, 'xlsx')}><Download size={13} /> Download Excel</Button>}
            {access.can('dsr.download_xlsx.use') && !pol && blocks.length > 1 && <Button size="sm" variant="secondary" onClick={() => void runZip()}><Download size={13} /> All lanes (zip)</Button>}
            {access.can('dsr.download_pdf.use') && <Button size="sm" variant="secondary" onClick={() => void run(downloadPdf, 'pdf')}><Download size={13} /> Download PDF</Button>}
          </div>
        )}
      </div>
      {msg && <p className="text-xs text-muted">{msg}</p>}
      {screen && <ScreenView spec={spec()} onClose={() => setScreen(false)} />}
      <p className="text-xs text-muted">The ERP sends nothing. Copy or download the sheet and send it yourself. Agent, CHA, money, remarks and internal dates are never on it.</p>
      {!customer && <p className="rounded-btn bg-surface-2 px-4 py-6 text-sm text-muted">{customers.length ? `Pick a customer to see their open ${type.toLowerCase()} shipments.` : `No customer has an open ${type.toLowerCase()} booking yet.`}</p>}
      {customer && !rows && <Loading />}
      {customer && rows && blocks.length > 0 && <p className="text-xs text-muted">{shipLabel(totals.ships)} · {totals.conts} container{totals.conts === 1 ? '' : 's'}</p>}
      {customer && rows && (
        <div className="space-y-4">
          <div><h2 className="text-lg font-bold text-heading">{heading}</h2><p className="text-xs text-muted">{today}</p></div>
          {blocks.length === 0 && <p className="text-sm text-muted">This customer has no open {type.toLowerCase()} shipments.</p>}
          {blocks.map((b) => (
            <Card key={b.sector} className="overflow-hidden p-0">
              <div className="border-b border-line px-3 py-2 text-center text-sm font-semibold text-white" style={{ background: `#${NAVY.band}` }}>{b.sector} {word}S <span className="font-normal">· {b.list.length} shipment{b.list.length === 1 ? '' : 's'} · {b.containers} container{b.containers === 1 ? '' : 's'}</span></div>
              <div>
                <table className="w-full table-fixed text-xs">
                  <thead><tr className="text-center text-[11px] font-semibold text-white" style={{ background: `#${NAVY.head}` }}>{COLS.map((c) => <th key={c.key} className="px-2 py-1.5 align-bottom">{c.label}</th>)}</tr></thead>
                  <tbody>{b.list.map((r, i) => <tr key={i} className="border-t border-line">{COLS.map((c) => <td key={c.key} className="break-words px-2 py-1.5 align-top">{cell(c, r) || <span className="text-muted">—</span>}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
