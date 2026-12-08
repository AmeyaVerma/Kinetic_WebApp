import { useEffect, useMemo, useState } from 'react'
import { Copy, Download } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { downloadPdf, downloadXlsx, type SheetSpec } from '../../lib/dsrDownload'
import { useAccess } from '../../lib/access'

type SheetRow = Record<string, unknown>
const COLS: { key: string; label: string; date?: boolean }[] = [
  { key: 'booking_no', label: 'Booking no.' }, { key: 'hbl_mbl', label: 'HBL / MBL no.' }, { key: 'containers', label: 'Containers' },
  { key: 'shipper', label: 'Shipper' }, { key: 'pol', label: 'POL' }, { key: 'pod', label: 'POD' }, { key: 'fpod', label: 'FPOD' },
  { key: 'line', label: 'Line' }, { key: 'vessel', label: 'Vessel' }, { key: 'etd_pol', label: 'ETD POL', date: true }, { key: 'eta_nhava_sheva', label: 'ETA Nhava Sheva', date: true },
]
const str = (v: unknown) => (v == null ? '' : String(v))
const cell = (c: (typeof COLS)[number], r: SheetRow) => (c.date ? fmtDate(str(r[c.key])) : str(r[c.key]))

/**
 * Customer arrival sheets (D3): one customer's open import shipments in blocks by POL country. Built from dsr_customer_sheet, which never returns agent, CHA,
 * money, remarks or internal dates. The ERP sends nothing: staff copy the table or download it and send it themselves.
 */
export function DsrArrivalSheets() {
  const access = useAccess()
  const [customers, setCustomers] = useState<string[] | null>(null)
  const [customer, setCustomer] = useState('')
  const [rows, setRows] = useState<SheetRow[] | null>(null)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')

  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.rpc('dsr_sheet_customers')).then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message); else setCustomers(((data as string[]) ?? []))
    })
    return () => { live = false }
  }, [])
  useEffect(() => {
    if (!customer) { setRows(null); return }
    let live = true
    setRows(null)
    void Promise.resolve(supabase.rpc('dsr_customer_sheet', { p_customer: customer })).then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message); else setRows(((data as SheetRow[]) ?? []).map((r) => ({ ...r, hbl_mbl: [str(r.hbl_no), str(r.mbl_no)].filter(Boolean).join(' / ') })))
    })
    return () => { live = false }
  }, [customer])

  const blocks = useMemo(() => {
    const m = new Map<string, SheetRow[]>()
    for (const r of rows ?? []) { const k = str(r.sector) || 'OTHER'; m.set(k, [...(m.get(k) ?? []), r]) }
    return [...m.entries()].map(([sector, list]) => ({ sector, list, containers: list.reduce((n, r) => n + (Number(r.containers) || 0), 0) }))
  }, [rows])

  const heading = `${customer.toUpperCase()} · IMPORT SHIPMENT UPDATE`
  const today = fmtDate(new Date())
  const flat = (): string[][] => blocks.flatMap((b) => [[`${b.sector} IMPORTS (${b.list.length} shipment${b.list.length === 1 ? '' : 's'}, ${b.containers} containers)`, ...COLS.slice(1).map(() => '')], ...b.list.map((r) => COLS.map((c) => cell(c, r)))])
  const spec = (): SheetSpec => ({ title: 'Arrival sheet', heading: [heading, today], cols: COLS.map((c) => ({ label: c.label, group: customer })), rows: flat(), noGroups: true })

  const copy = async () => {
    const text = [heading, today, '', ...blocks.flatMap((b) => [`${b.sector} IMPORTS: ${b.list.length} shipment(s), ${b.containers} container(s)`, COLS.map((c) => c.label).join('\t'), ...b.list.map((r) => COLS.map((c) => cell(c, r)).join('\t')), ''])].join('\n')
    try { await navigator.clipboard.writeText(text); setMsg('Table copied.') } catch { setMsg('Copy was blocked by the browser.') }
  }
  const run = async (fn: typeof downloadXlsx, ext: string) => {
    const m = await fn(spec(), `arrival-sheet-${customer.replace(/[^a-z0-9]+/gi, '-')}-${new Date().toISOString().slice(0, 10)}.${ext}`)
    setMsg(m)
  }

  if (err) return <p className="rounded-btn bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>
  if (!customers) return <Loading />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Customer" className="rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading" value={customer} onChange={(e) => { setCustomer(e.target.value); setMsg('') }}>
          <option value="">Pick a customer</option>
          {customers.map((c) => <option key={c}>{c}</option>)}
        </select>
        {customer && rows && rows.length > 0 && (
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => void copy()}><Copy size={13} /> Copy table</Button>
            {access.can('dsr.download_xlsx.use') && <Button size="sm" variant="secondary" onClick={() => void run(downloadXlsx, 'xlsx')}><Download size={13} /> Download Excel</Button>}
            {access.can('dsr.download_pdf.use') && <Button size="sm" variant="secondary" onClick={() => void run(downloadPdf, 'pdf')}><Download size={13} /> Download PDF</Button>}
          </div>
        )}
      </div>
      {msg && <p className="text-xs text-muted">{msg}</p>}
      <p className="text-xs text-muted">The ERP sends nothing. Copy or download the sheet and send it yourself. Agent, CHA, money, remarks and internal dates are never on it.</p>
      {!customer && <p className="rounded-btn bg-surface-2 px-4 py-6 text-sm text-muted">{customers.length ? 'Pick a customer to see their open import shipments.' : 'No customer has an open import booking yet.'}</p>}
      {customer && !rows && <Loading />}
      {customer && rows && (
        <div className="space-y-4">
          <div><h2 className="text-lg font-bold text-heading">{heading}</h2><p className="text-xs text-muted">{today}</p></div>
          {blocks.length === 0 && <p className="text-sm text-muted">This customer has no open import shipments.</p>}
          {blocks.map((b) => (
            <Card key={b.sector} className="overflow-hidden p-0">
              <div className="border-b border-line bg-accs px-3 py-2 text-sm font-semibold text-accink">{b.sector} IMPORTS <span className="font-normal">· {b.list.length} shipment{b.list.length === 1 ? '' : 's'} · {b.containers} container{b.containers === 1 ? '' : 's'}</span></div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead><tr className="text-left text-[11px] uppercase text-muted">{COLS.map((c) => <th key={c.key} className="whitespace-nowrap px-2 py-1.5">{c.label}</th>)}</tr></thead>
                  <tbody>{b.list.map((r, i) => <tr key={i} className="border-t border-line">{COLS.map((c) => <td key={c.key} className="whitespace-nowrap px-2 py-1.5">{cell(c, r) || <span className="text-muted">·</span>}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
