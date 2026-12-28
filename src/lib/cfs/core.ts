import { useCallback, useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { supabase } from '../supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'

/** Fedrex (CFS) shared helpers: the CFS selector, a tiny data hook, dates and stage maths. Every query is scoped by RLS (cfs_ok); nothing here trusts the client. */

export type CfsFilter = 'all' | 'MSWC' | 'DRT'
interface CfsUi { cfs: CfsFilter; setCfs: (c: CfsFilter) => void }
export const useCfsUi = create<CfsUi>((set) => ({
  cfs: ((): CfsFilter => { try { const v = localStorage.getItem('fx-cfs'); return v === 'MSWC' || v === 'DRT' ? v : 'all' } catch { return 'all' } })(),
  setCfs: (cfs) => { try { localStorage.setItem('fx-cfs', cfs) } catch { /* private mode */ } set({ cfs }) },
}))

export const useCfsTenant = () => useAuthStore((s) => s.activeCompanyId)

/** Load rows of a cfs_ table. `build` can add filters; it must be stable (wrap in useCallback) or pass `deps`. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useRows<T = any>(table: string, opts: { select?: string; order?: string; asc?: boolean; build?: (q: any) => any; deps?: unknown[]; limit?: number } = {}) {
  const tenant = useCfsTenant()
  const [rows, setRows] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [n, setN] = useState(0)
  const reload = useCallback(() => setN((x) => x + 1), [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const deps = opts.deps ?? []
  useEffect(() => {
    if (!tenant) return
    let live = true
    setLoading(true)
    void (async () => {
      // Full check #95 (20 Dec): the server hands back at most 1,000 rows a read, so read page by page up to the limit (counts and lists never fall short)
      const want = opts.limit ?? 1000
      const PAGE = 1000
      const out: T[] = []
      let e: { message: string } | null = null
      for (let from = 0; from < want; from += PAGE) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let q: any = supabase.from(table).select(opts.select ?? '*').eq('tenant_id', tenant)
        if (opts.build) q = opts.build(q)
        if (opts.order) q = q.order(opts.order, { ascending: opts.asc ?? false })
        q = q.order('id', { ascending: true }).range(from, Math.min(from + PAGE, want) - 1)
        const { data, error: err } = await q
        if (err) { e = err; break }
        const got = (data as T[]) ?? []
        out.push(...got)
        if (got.length < Math.min(PAGE, want - from)) break
      }
      if (!live) return
      setError(e ? e.message : null)
      setRows(out)
      setLoading(false)
    })()
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant, table, n, opts.select, opts.order, opts.asc, opts.limit, ...deps])
  return { rows, loading, error, reload }
}

export interface Partner { id: string; code: string; name: string; operator: string | null; address: string | null; edi_code: string | null; noc_note: string | null; mail_to: string[]; mail_cc: string[]; active: boolean }
export function usePartners() { return useRows<Partner>('cfs_partners', { order: 'code', asc: true }) }

/** key -> value of cfs_config */
export function useConfig() {
  const r = useRows<{ id: string; key: string; value: string | null; note: string | null }>('cfs_config', { order: 'key', asc: true })
  const map = useMemo(() => Object.fromEntries(r.rows.map((x) => [x.key, x.value ?? ''])) as Record<string, string>, [r.rows])
  const num = (k: string, d: number) => { const v = Number(map[k]); return Number.isFinite(v) && map[k] !== '' && map[k] != null ? v : d }
  return { ...r, map, num }
}

// ------------------------------------------------------------ dates and numbers
const DAY = 86400000
/** Full check #63 (20 Dec): today on the India day (the UTC day is a day behind before 05:30 IST). */
export const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const toMs = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
/** whole days from a to b (b later = positive). Both ISO dates (or timestamps). */
export const daysBetween = (a: string | null | undefined, b: string | null | undefined) => (a && b ? Math.round((toMs(b.slice(0, 10)) - toMs(a.slice(0, 10))) / DAY) : null)
export const addDays = (d: string, n: number) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10)
// Siddharth 49/58/68: one date format app-wide, DD/MM/YYYY
/** the day of a stored date or time; a time is stored in UTC, so its India day is worked out (00:00 to 05:30 IST is still yesterday in UTC) */
export const istDay = (d: string) => (d.length > 10 && !Number.isNaN(Date.parse(d)) ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : d.slice(0, 10))
export const fmtDate = (v: string | null | undefined) => { if (!v) return ''; const d = istDay(v); return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` }
export const fmtDT = (d: string | null | undefined) => (d ? `${fmtDate(d)} ${new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' })}` : '')
export const inr = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
export const teu = (size: string | null | undefined) => (/^4/.test(size ?? '') ? 2 : 1)

/** Free-days clock (spec 8.5): gate-in (CFS IN) is day 1. Returns days used, days left and the last free day. */
export function freeDays(cfsIn: string | null | undefined, free: number, today = todayIso()) {
  if (!cfsIn) return null
  const used = (daysBetween(cfsIn, today) ?? 0) + 1
  return { used, left: free - used, lastFree: addDays(cfsIn.slice(0, 10), free - 1) }
}

export { CONTAINER_RE, cleanContainer, validContainer } from './boxNo'

// ------------------------------------------------------------ types
export interface Container {
  id: string; job_order_id: string; container_no: string; size: string | null; ctype: string | null; cargo: string | null; seal_no: string | null; weight: number | null
  port_in_date: string | null; cfs_in_date: string | null; cfs_out_date: string | null; free_days: number | null
  rms: boolean; below25: boolean; above25: boolean; destuff_load: 'destuff' | 'load' | null; delivery_type: 'loaded' | 'destuff' | null; scan_type: 'NA' | 'D' | 'M'; scanning: boolean; exam_count: number; scan_done: boolean
  customs_status: string | null; lot_id: string | null; packages: number | null; empty_date: string | null; vehicle_no: string | null
  port_out_date?: string | null; trailer_no?: string | null; condition_remark?: string | null; empty_depot?: string | null; empty_ref?: string | null; out_override_reason?: string | null
}
export interface JobOrder {
  id: string; jo_no: string; partner_code: string; customer_id: string | null; customer_name: string | null; bl_no: string | null; edi_ref: string | null; source: 'BL' | 'EDI'
  jo_type: 'Enbloc' | 'DPD' | 'Non-DPD'; line: string | null; vessel: string | null; voyage: string | null; igm_no: string | null; item_no: string | null; eta: string | null
  igm_date: string | null; delivery_type: 'loaded' | 'destuff' | null; cha: string | null; consignee: string | null; tariff_id: string | null; status: 'draft' | 'ready'; hold: boolean; hold_reason: string | null
  mailed_at: string | null; mail_count: number; delivery: 'full' | 'partial'; edi_count: number | null; created_at: string; updated_at: string; cargo_desc: string | null; packages: number | null; weight: number | null
  boe_no: string | null; boe_date: string | null; bl_date: string | null; invoiced: boolean
  hbl_no?: string | null; hbl_date?: string | null; mbl_no?: string | null; mbl_date?: string | null; etb?: string | null; vessel_id?: string | null; voyage_id?: string | null
  closed: boolean; closed_at: string | null; closed_by_name: string | null; cancelled_at?: string | null; cancel_reason?: string | null
  doc_boe: boolean; doc_bl: boolean; doc_duty: boolean; doc_do: boolean; doc_ooc: boolean; do_no: string | null; do_date: string | null; do_validity: string | null; ooc_no: string | null; ooc_date: string | null
  cu_rms_n: number; cu_below25_n: number; cu_above25_n: number; cu_destuff_n: number; cu_load_n: number; cu_scan_n: number
  port_of_loading: string | null; port_of_discharge: string | null; shipper: string | null; notify_party: string | null; volume: number | null; non_dpd_papers: string | null
}

export type Stage = 'Draft' | 'Received' | 'Mailed' | 'Port in' | 'CFS IN' | 'Customs' | 'Invoiced' | 'CFS OUT' | 'Job closed'
/** FJ8 (Fedrex 18 Dec): Invoiced second to last, CFS OUT last but one, Job closed last. */
export const STAGES: Stage[] = ['Received', 'Mailed', 'Port in', 'CFS IN', 'Customs', 'Invoiced', 'CFS OUT', 'Job closed']
/** Stage line of a job order (spec 12.4): the furthest step reached by the cargo. */
export function stageOf(jo: Pick<JobOrder, 'status' | 'mailed_at' | 'invoiced'> & { closed?: boolean }, cs: Pick<Container, 'port_in_date' | 'cfs_in_date' | 'cfs_out_date' | 'customs_status'>[]): Stage {
  if (jo.closed) return 'Job closed'
  if (cs.length && cs.every((c) => c.cfs_out_date)) return 'CFS OUT'
  if (jo.invoiced) return 'Invoiced'
  if (cs.some((c) => c.cfs_in_date)) return cs.some((c) => c.customs_status && c.customs_status !== 'Cleared') ? 'Customs' : 'CFS IN'
  if (cs.some((c) => c.port_in_date)) return 'Port in'
  if (jo.mailed_at) return 'Mailed'
  return jo.status === 'draft' ? 'Draft' : 'Received'
}
export const stageTone = (s: Stage | string) => ({ Draft: 'gray', Received: 'blue', Mailed: 'green', 'Port in': 'gray', 'CFS IN': 'blue', Customs: 'amber', 'CFS OUT': 'green', Invoiced: 'green', 'Job closed': 'gray' } as Record<string, Tone>)[s] ?? 'gray'
export type Tone = 'green' | 'amber' | 'red' | 'blue' | 'gray'

/** Excel export that opens in Excel (SpreadsheetML), with exactly the rows on the screen. */
export async function exportExcel(filename: string, headers0: string[], rows0: (string | number | null | undefined)[][]) {
  // W4b: money columns are left out for people without the export tick (same word rule as the other exports); loaded on use so this file stays free of the database client
  const { exportMoneyDrop, logExport } = await import('../exportLog')
  const drop = await exportMoneyDrop(headers0)
  const headers = headers0.filter((_, i) => !drop.has(i))
  const rows = rows0.map((r) => r.filter((_, i) => !drop.has(i)))
  if (!headers.length) { window.alert('Every column in this list holds money, which you may not export.'); return }
  logExport('xlsx', filename, rows.length)
  const esc = (v: unknown) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const cell = (v: unknown) => `<Cell><Data ss:Type="${typeof v === 'number' ? 'Number' : 'String'}">${esc(v)}</Data></Cell>`
  const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Report"><Table>` +
    `<Row>${headers.map(cell).join('')}</Row>${rows.map((r) => `<Row>${r.map(cell).join('')}</Row>`).join('')}</Table></Worksheet></Workbook>`
  const url = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.ms-excel' }))
  const a = document.createElement('a'); a.href = url; a.download = filename.replace(/\.(xlsx?|csv)$/i, '') + '.xls'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}
