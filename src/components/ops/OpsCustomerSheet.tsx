import { compareEta } from '../../lib/etaOrder'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { useAuthStore } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { downloadPdf, downloadXlsx, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { Card } from './ui'
import { chipOf, loadPortCountries, portCountry, type OpsBooking, vesselVoyage } from './data'
import { fmtDay, plural, todayIso } from './format'
import { pushRecent } from './recent'
import { latestText, latestUpdate, type UpdateBox, type UpdateTick } from '../../lib/latestUpdate'
import { readAll } from '../../lib/readAll'
import { openCellEditor, CELL_OPEN_CLASS } from '../../lib/cellOpen'
import { useCompanyKind, useFfKind } from '../../lib/company'
import { entryGet, entrySet, isReturning } from '../../lib/backState'
import { rowKeys } from '../../lib/tabArrows'

/**
 * Customer sheet (Siddharth, 12 Dec: the old arrival sheet, renamed): the open bookings in his customer format, one section per country
 * (POL country on an import, POD country on an export), each with its own navy header row. Filled from the live bookings, never typed.
 * It opens by ETA POD: the next arrival first, then those already arrived. Sort by any column (click its header, click again to turn it round), or by booking number or newest added.
 * Filters: Import or Export, customer, country, line, POL or POD, and a search box. No money column exists here, for anyone.
 */

type Kind = 'Import' | 'Export'
/** 'added' is no column: it orders by when the booking was added, newest on top (one press on its button; the sheet opens by ETA POD, Siddharth 31 Dec). */
type SortKey = 'added' | 'booking' | 'bl' | 'containers' | 'party' | 'pol' | 'pod' | 'fpod' | 'line' | 'vessel' | 'etd' | 'eta' | 'status' | 'payment' | 'remark'
interface Sort { key: SortKey; dir: 'asc' | 'desc' }
type Hbl = '' | 'missing' | 'sailed'
interface Filters { type: Kind; customer: string; country: string; line: string; port: string; /** imports whose HBL number is not on the booking yet: all of them, or only those that have sailed (Siddharth, 24 Dec) */ hbl: Hbl; q: string; sort: Sort }

interface SheetCol { key: SortKey; header: string; text: (b: OpsBooking) => string; sort?: (b: OpsBooking) => string | number | null; mono?: boolean; center?: boolean }

// v4: the default order is ETD POL, the earliest first (Siddharth, 24 Dec), so an order kept from before that change does not stay on
const STORE = 'rks-customer-sheet-v4'
const DEFAULT: Filters = { type: 'Import', customer: '', country: '', line: '', port: '', hbl: '', q: '', sort: { key: 'eta', dir: 'asc' } }

/** Per booking, read beside the list: the line's own booking number and the customer-facing remark typed on this sheet (SQL 1160). */
interface Extra { line: string; remark: string; /** the latest thing that happened, in words with its date (24 Dec) */ latest?: string; latestOn?: string }
type ExtraMap = Map<string, Extra>
const REMARK_STORE = 'rks-customer-sheet-remarks'
const localRemarks = (): Record<string, string> => { try { return JSON.parse(window.localStorage.getItem(REMARK_STORE) ?? '{}') as Record<string, string> } catch { return {} } }

/**
 * Final decisions (14 Dec): Booking No. is the line's booking number only, and stays blank when there is none (never the RKS number).
 * Until the line number has been read, the old rule (line, else agent) fills it so the sheet is not blank while loading.
 */
const sheetBookingNo = (b: OpsBooking, x?: ExtraMap) => (x ? x.get(b.id)?.line ?? '' : b.theirRef)
const dayIso = (v: string | null) => (v ? v.slice(0, 10) : null)
/** Final decisions: Status from the lifecycle, in the customer's four words. On-hold bookings never reach the sheet. */
function sheetStatus(b: OpsBooking): string {
  const k = chipOf(b).kind
  return k === 'transit' ? 'Sailed' : k === 'arrived' || k === 'customs' ? 'Arrived' : k === 'delivered' ? 'Delivered' : 'Booked'
}

/** Fills each booking's latest update from its lifecycle ticks and container dates. If either cannot be read, the plain status word stays: half the picture could name an old step. */
async function readLatest(m: ExtraMap, ids: string[], rows: OpsBooking[] | undefined): Promise<void> {
  const parts: string[][] = []
  for (let i = 0; i < ids.length; i += 200) parts.push(ids.slice(i, i + 200))
  const [steps, ...reads] = await Promise.all([supabase.from('lifecycle_steps').select('id, code').not('code', 'is', null),
    ...parts.map((p) => Promise.all([
      readAll((from, to) => supabase.from('ff_lifecycle_ticks').select('ff_shipment_id, step_id, done_on, skipped').in('ff_shipment_id', p).is('unticked_at', null).order('id').range(from, to)),
      readAll((from, to) => supabase.from('ff_containers').select('ff_shipment_id, discharged_on, port_out_on, fpod_in_on, fpod_out_on, cfs_in_on, cfs_out_on, empty_dropoff_on, empty_pickup_on, gate_in_on').in('ff_shipment_id', p).order('id').range(from, to)),
    ]))])
  if (steps.error || reads.some(([t, c]) => t.error || c.error)) return
  const code = new Map(((steps.data ?? []) as { id: string; code: string }[]).map((s) => [s.id, s.code]))
  const ticks = new Map<string, UpdateTick[]>(), boxes = new Map<string, UpdateBox[]>()
  for (const [t, c] of reads) {
    for (const r of (t.data ?? []) as unknown as { ff_shipment_id: string; step_id: string; done_on: string | null; skipped: boolean | null }[]) {
      const k = code.get(r.step_id)
      if (k && !r.skipped) ticks.set(r.ff_shipment_id, [...(ticks.get(r.ff_shipment_id) ?? []), { code: k, on: r.done_on }])
    }
    for (const r of (c.data ?? []) as unknown as (UpdateBox & { ff_shipment_id: string })[]) boxes.set(r.ff_shipment_id, [...(boxes.get(r.ff_shipment_id) ?? []), r])
  }
  for (const b of rows ?? []) {
    const x = m.get(b.id), u = b.type ? latestUpdate(b.type, ticks.get(b.id) ?? [], boxes.get(b.id) ?? [], b.containers, b.engine?.byDate ? b.etd : null) : null
    if (x && u) m.set(b.id, { ...x, latest: latestText(u), latestOn: u.on ?? undefined })
  }
}

/** the long columns wrap, so Status and Remarks stay on the screen */
const WRAP: Partial<Record<SortKey, string>> = { party: 'ops-sheet-wrap', vessel: 'ops-sheet-wrap', fpod: 'ops-sheet-wrap', status: 'ops-sheet-wrap' }
/** HBL not received: no HBL number on the booking, the blank cell on the sheet. Sailed: the sailing is recorded, or the ETD at POL has passed. */
function hblIs(b: OpsBooking, want: Hbl): boolean {
  if (!want) return true
  if (b.hbl) return false
  return want === 'missing' || ['transit', 'arrived', 'customs', 'delivered'].includes(chipOf(b).kind) || (!!b.etd && b.etd.slice(0, 10) <= todayIso())
}
const HBL_WORD: Record<Hbl, string> = { '': '', missing: 'HBL not received', sailed: 'Sailed, HBL not received' }

const PAY_STORE = 'rks-customer-sheet-payment'

function colsFor(type: Kind, x?: ExtraMap, pay = false): SheetCol[] {
  return [
    { key: 'booking', header: 'Booking No.', text: (b) => sheetBookingNo(b, x), mono: true },
    { key: 'bl', header: 'HBL No.', text: (b) => b.hbl, mono: true },  // Siddharth 12 Dec: HBL number only, no MBL
    { key: 'containers', header: 'Containers', text: (b) => (b.containers ? String(b.containers) : ''), sort: (b) => b.containers || null, center: true },
    // the other side of the trade: the shipper on an import (the customer is the consignee), the consignee on an export
    type === 'Import'
      ? { key: 'party', header: 'Shipper', text: (b) => b.shipper }
      : { key: 'party', header: 'Consignee', text: (b) => b.consignee },
    { key: 'pol', header: 'POL', text: (b) => b.pol, center: true },
    { key: 'pod', header: 'POD', text: (b) => b.pod, center: true },
    // Final decisions: FPOD always shows, even when it is the same as the POD ("should show the same even if it's the same")
    { key: 'fpod', header: 'FPOD', text: (b) => b.fpod || b.pod, center: true },
    { key: 'line', header: 'Line', text: (b) => b.line },
    { key: 'vessel', header: 'Vessel', text: (b) => vesselVoyage(b.vessel, b.voyage) },
    { key: 'etd', header: 'ETD POL', text: (b) => (b.etd ? fmtDay(b.etd) : ''), sort: (b) => dayIso(b.etd), center: true },
    // Final decisions: "ETA POD" for both directions, since Hazira shipments show here too
    { key: 'eta', header: 'ETA POD', text: (b) => (b.eta ? fmtDay(b.eta) : ''), sort: (b) => dayIso(b.eta), center: true },
    { key: 'status', header: 'Status', text: (b) => x?.get(b.id)?.latest ?? sheetStatus(b), sort: (b) => x?.get(b.id)?.latestOn ?? null, center: true },
    // 1610 (RKS, Ameya 19 Dec): Paid, Pending or Not invoiced; a word only, never an amount. "Payment column" in the filters turns it off.
    ...(pay ? [{ key: 'payment' as const, header: 'Payment', text: (b: OpsBooking) => b.payStatus ?? '', center: true }] : []),
    { key: 'remark', header: 'Remarks', text: (b) => x?.get(b.id)?.remark ?? '' },
  ]
}

/** Blanks always go last, whichever way the column is sorted; text compares with numbers in order (EBKG9 before EBKG10). */
function compare(a: string | number | null, b: string | number | null, dir: 'asc' | 'desc'): number {
  const ea = a === null || a === '', eb = b === null || b === ''
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1
  const r = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  return dir === 'asc' ? r : -r
}

function readSaved(): Filters {
  try {
    // Siddharth (21 Dec): kept per history step, so Back (or a reload) brings the sheet back as it was left; a fresh open starts on everything
    const mine = isReturning() ? entryGet<Partial<Filters> & { at?: number }>(STORE) : undefined
    const v = (mine ?? JSON.parse(window.sessionStorage.getItem(STORE) ?? 'null')) as (Partial<Filters> & { at?: number }) | null
    if (!v) return DEFAULT
    // Siddharth 18 Dec (Chitra saw 18 shipments, he saw 33): a customer or country picked long ago stayed on in an open tab and hid the rest,
    // so the picks come back only to the same history step (Back, Forward or reload); opening the sheet fresh starts on everything.
    const fresh = !!mine
    const picks: Pick<Filters, 'customer' | 'country' | 'line' | 'port' | 'hbl' | 'q'> = fresh ? { customer: v.customer ?? '', country: v.country ?? '', line: v.line ?? '', port: v.port ?? '', hbl: v.hbl === 'missing' || v.hbl === 'sailed' ? v.hbl : '' as Hbl, q: v.q ?? '' } : { customer: '', country: '', line: '', port: '', hbl: '', q: '' }
    return { ...DEFAULT, ...v, ...picks, type: v.type === 'Export' ? 'Export' : 'Import', ...(v.type === 'Export' ? { hbl: '' as Hbl } : {}), sort: v.sort?.key ? { key: v.sort.key, dir: v.sort.dir === 'asc' ? 'asc' : 'desc' } : DEFAULT.sort }
  } catch { return DEFAULT }
}

/** The sheet on a customer's own page (MD view): kept per history step under its own name, so it never changes the picks of the full sheet, nor takes them over. */
const ONE_STORE = 'party-arrival-sheet'
function readOne(rows: OpsBooking[] | undefined): Filters {
  const v = isReturning() ? entryGet<Partial<Filters>>(ONE_STORE) : undefined
  if (v) return { ...DEFAULT, ...v, customer: '' }
  return { ...DEFAULT, type: rows?.length && !rows.some((b) => b.type === 'Import') ? 'Export' : 'Import' }
}

/** only: the sheet of one customer, on that customer's page; `rows` then holds that customer's bookings alone and there is no customer to pick.
 *  kind: the Import / Export pick of the DSR view (Ameya 21 Dec). When it names a direction the sheet opens on it; changing Type here changes it there. */
export function OpsCustomerSheet({ rows, kind, onKind, only }: { rows: OpsBooking[] | undefined; kind?: '' | Kind; onKind?: (k: Kind) => void; only?: string }) {
  const navigate = useNavigate()
  const access = useAccess()
  const [f, setF] = useState<Filters>(() => { if (only !== undefined) return readOne(rows); const v = readSaved(); return kind && kind !== v.type ? { ...v, type: kind, country: '', port: '', hbl: '' } : v })
  const [countries, setCountries] = useState<Map<string, string> | null>(null)
  const [msg, setMsg] = useState('')
  const set = (patch: Partial<Filters>) => { setMsg(''); setF((old) => ({ ...old, ...patch })) }

  useEffect(() => {
    let live = true
    loadPortCountries().then((m) => { if (live) setCountries(m) }).catch(() => { if (live) setCountries(new Map()) })
    return () => { live = false }
  }, [])
  useEffect(() => { if (only !== undefined) { entrySet(ONE_STORE, f); return } try { window.sessionStorage.setItem(STORE, JSON.stringify({ ...f, at: Date.now() })) } catch { /* private mode: nothing kept */ } entrySet(STORE, { ...f, at: Date.now() }) }, [f, only])

  // the line booking number and the sheet remark of every booking on the sheet, read once per list (SQL 1160 adds the remark column;
  // before it is applied the read falls back to the line number alone and remarks are kept in this browser)
  const [extra, setExtra] = useState<ExtraMap | undefined>(undefined)
  const [remarkDb, setRemarkDb] = useState(true)
  const rksCo = useFfKind() === 'rks'
  const freightCo = useCompanyKind() !== 'fedrex' // RKS, and Kinetic's freight forwarding (Siddharth, 24 Dec), which run on the same steps
  const seesSteps = access.can('rb.lifecycle.view')
  const rowsRef = useRef(rows); rowsRef.current = rows
  const ids = useMemo(() => (rows ?? []).map((b) => b.id).join(','), [rows])
  useEffect(() => {
    if (!ids) { setExtra(new Map()); return }
    let live = true
    void (async () => {
      const list = ids.split(','), m: ExtraMap = new Map()
      let withRemark = true
      for (let i = 0; i < list.length; i += 300) {
        const part = list.slice(i, i + 300)
        let res = withRemark ? await supabase.from('ff_shipments').select('id, line_booking_no, customer_sheet_remark').in('id', part) : null
        if (!res || res.error) { withRemark = false; res = await supabase.from('ff_shipments').select('id, line_booking_no').in('id', part) as typeof res }
        for (const r of ((res?.data ?? []) as { id: string; line_booking_no: string | null; customer_sheet_remark?: string | null }[])) {
          m.set(r.id, { line: String(r.line_booking_no ?? '').trim(), remark: String(r.customer_sheet_remark ?? '') })
        }
      }
      if (!withRemark) { const loc = localRemarks(); for (const [id, v] of m) v.remark = loc[id] ?? '' }
      if (freightCo && seesSteps) await readLatest(m, list, rowsRef.current)
      if (live) { setExtra(m); setRemarkDb(withRemark) }
    })()
    return () => { live = false }
  }, [ids, freightCo, seesSteps])
  const canRemark = access.can('rb.shipment.use')
  const saveRemark = useCallback(async (id: string, text: string): Promise<string> => {
    const next = text.trim()
    if (remarkDb) {
      const { error } = await supabase.from('ff_shipments').update({ customer_sheet_remark: next || null }).eq('id', id)
      if (error) return error.message
    } else {
      const loc = localRemarks(); if (next) loc[id] = next; else delete loc[id]
      try { window.localStorage.setItem(REMARK_STORE, JSON.stringify(loc)) } catch { /* private mode */ }
    }
    setExtra((old) => { const m = new Map(old ?? []); m.set(id, { line: '', ...m.get(id), remark: next }); return m })
    return ''
  }, [remarkDb])

  const [payOn, setPayOnRaw] = useState(() => { try { return window.localStorage.getItem(PAY_STORE) !== 'off' } catch { return true } })
  const setPayOn = (v: boolean) => { setPayOnRaw(v); try { window.localStorage.setItem(PAY_STORE, v ? 'on' : 'off') } catch { /* private mode */ } }
  const cols = useMemo(() => colsFor(f.type, extra, rksCo && payOn), [f.type, extra, rksCo, payOn])
  const portWord = f.type === 'Import' ? 'POL' : 'POD'
  const word = f.type.toUpperCase()

  // the open bookings of this direction, not on hold (a hold is internal and never goes to a customer, as on the old arrival sheet), never closed or cancelled (Ameya 14 Dec),
  // and no import whose empties are all back (Siddharth 24 Dec); one with even a single empty still out stays
  const base = useMemo(() => (rows ?? []).filter((b) => b.type === f.type && !b.onHold && !b.closed && !b.cancelled && !b.emptiesBack).map((b) => ({
    b, country: (countries ? portCountry(countries, f.type === 'Import' ? b.polId : b.podId, f.type === 'Import' ? b.pol : b.pod) : '') || 'OTHER',
  })), [rows, f.type, countries])

  const noHbl = useMemo(() => ({ missing: base.filter((x) => hblIs(x.b, 'missing')).length, sailed: base.filter((x) => hblIs(x.b, 'sailed')).length }), [base])
  // the choices each filter offers come from these bookings, with how many each
  const options = useMemo(() => {
    const count = (pick: (x: (typeof base)[number]) => string, key?: (x: (typeof base)[number]) => string) => {
      const m = new Map<string, { label: string; n: number }>()
      for (const x of base) { const label = pick(x); if (!label) continue; const k = key ? key(x) : label; const c = m.get(k) ?? { label, n: 0 }; c.n++; m.set(k, c) }
      return [...m.entries()].sort((a, b) => a[1].label.localeCompare(b[1].label))
    }
    return {
      customers: count((x) => x.b.customer, (x) => x.b.customerKey),
      countries: count((x) => x.country),
      lines: count((x) => x.b.line),
      ports: count((x) => (f.type === 'Import' ? x.b.pol : x.b.pod)),
    }
  }, [base, f.type])

  const sections = useMemo(() => {
    const q = f.q.trim().toLowerCase()
    const added = (b: OpsBooking) => b.created || null
    const col = cols.find((c) => c.key === f.sort.key)
    const val = f.sort.key === 'added' || !col ? added : col.sort ?? col.text
    const list = base.filter((x) => (!f.customer || x.b.customerKey === f.customer) && (!f.country || x.country === f.country) && (!f.line || x.b.line === f.line)
      && (!f.port || (f.type === 'Import' ? x.b.pol : x.b.pod) === f.port) && hblIs(x.b, f.hbl)
      && (!q || [sheetBookingNo(x.b, extra), x.b.ref, x.b.hbl, x.b.mbl, x.b.shipper, x.b.consignee, x.b.customer, x.b.vessel, x.b.voyage, ...x.b.containerNos].some((t) => t.toLowerCase().includes(q))))
      .sort((a, b) => (f.sort.key === 'eta' && f.sort.dir === 'asc' ? compareEta(a.b.eta, b.b.eta) : compare(val(a.b), val(b.b), f.sort.dir)) || compare(a.b.ref, b.b.ref, f.sort.key === 'added' ? f.sort.dir : 'desc')
        || compare(sheetBookingNo(a.b, extra), sheetBookingNo(b.b, extra), 'desc'))
    const m = new Map<string, OpsBooking[]>()
    for (const x of list) m.set(x.country, [...(m.get(x.country) ?? []), x.b])
    return [...m.entries()].map(([country, items]) => ({ country, items, containers: items.reduce((n, b) => n + (b.containers || 0), 0) }))
      .sort((a, b) => (a.country === 'OTHER' ? 1 : 0) - (b.country === 'OTHER' ? 1 : 0) || b.items.length - a.items.length || a.country.localeCompare(b.country))
  }, [base, cols, f, extra])

  const total = { ships: sections.reduce((n, s) => n + s.items.length, 0), conts: sections.reduce((n, s) => n + s.containers, 0) }
  const customerName = only ?? options.customers.find(([k]) => k === f.customer)?.[1].label ?? ''
  const filtered = !!(f.customer || f.country || f.line || f.port || f.hbl || f.q)
  const sortBy = (key: SortKey) => set({ sort: f.sort.key === key ? { key, dir: f.sort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'booking' ? 'desc' : 'asc' } })
  const bookingDir = f.sort.key === 'booking' ? f.sort.dir : null

  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const brandLogo = useCompanyBrand().logoUrl
  const today = fmtDay(todayIso())
  const heading = `${customerName ? customerName.toUpperCase() : 'ALL CUSTOMERS'} — ${f.country ? `${f.country} ` : ''}${word} SHIPMENT UPDATE`
  const spec = (): SheetSpec => {
    const out: string[][] = [], kinds: ('row' | 'band' | 'head')[] = []
    for (const s of sections) {
      out.push([`${s.country} ${word}S · ${plural(s.items.length, 'shipment')} · ${plural(s.containers, 'container')}`, ...cols.slice(1).map(() => '')]); kinds.push('band')
      out.push(cols.map((c) => c.header)); kinds.push('head')
      for (const b of s.items) { out.push(cols.map((c) => c.text(b))); kinds.push('row') }
    }
    const lane = [f.line && `Line: ${f.line}`, f.port && `${portWord}: ${f.port}`, HBL_WORD[f.hbl], f.q && `Search: ${f.q}`].filter(Boolean).join(' · ')
    return {
      title: 'Customer sheet', ...sheetBrand(companyName, brandLogo), heading: [heading, `Date: ${today}`],
      // F145: with no customer chosen this is every customer on one sheet, which must not go to a customer
      subtitle: [`${customerName || !rksCo ? '' : 'INTERNAL, all customers: do not send to a customer · '}${customerName ? `Customer: ${customerName} · ` : ''}${f.type} · ${plural(total.ships, 'shipment')}, ${plural(total.conts, 'container')}${lane ? ` · ${lane}` : ''}`],
      cols: cols.map((c) => ({ label: c.header, group: customerName })), rows: out, rowKinds: kinds, noGroups: true, theme: { head: '1F3A5F', band: '1F3A5F' }, repeatHead: true,
    }
  }
  const fileName = (ext: string) => `${(customerName || (rksCo ? 'INTERNAL_All_customers' : 'All_customers')).replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '')}_${f.type}_Customer_sheet_${todayIso().replace(/-/g, '')}.${ext}`
  const run = async (fn: typeof downloadXlsx, ext: string) => { setMsg(''); const m = await fn(spec(), fileName(ext)); if (m) setMsg(m) }

  const loading = !rows || !countries || !extra
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="ops-cap flex flex-col gap-1">Type
          <select className="ops-input" value={f.type} onChange={(e) => { const t: Kind = e.target.value === 'Export' ? 'Export' : 'Import'; set({ type: t, country: '', port: '', hbl: '' }); onKind?.(t) }}>
            <option value="Import">Import</option>
            <option value="Export">Export</option>
          </select></label>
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
        <label className="ops-cap flex flex-col gap-1">{portWord}
          <select className="ops-input" value={f.port} onChange={(e) => set({ port: e.target.value })}>
            <option value="">All {portWord}s</option>
            {options.ports.map(([k, c]) => <option key={k} value={k}>{c.label} ({c.n})</option>)}
          </select></label>
        {f.type === 'Import' && <label className="ops-cap flex flex-col gap-1">HBL
          <select className="ops-input" value={f.hbl} onChange={(e) => set({ hbl: e.target.value as Hbl })}>
            <option value="">All</option>
            <option value="missing">Not received ({noHbl.missing})</option>
            <option value="sailed">Sailed, not received ({noHbl.sailed})</option>
          </select></label>}
        <label className="ops-cap flex flex-col gap-1">Search
          <input className="ops-input w-[200px]" value={f.q} placeholder="Booking, BL, shipper, vessel" onChange={(e) => set({ q: e.target.value })} /></label>
        <button type="button" className="ops-btn" aria-pressed={f.sort.key === 'added'} title="Newest-added booking on top in every section; click again to turn it round"
          onClick={() => set({ sort: { key: 'added', dir: f.sort.key === 'added' && f.sort.dir === 'desc' ? 'asc' : 'desc' } })}>
          {f.sort.key === 'added' && f.sort.dir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
          {f.sort.key === 'added' && f.sort.dir === 'asc' ? 'Oldest added first' : 'Newest added first'}
        </button>
        <button type="button" className="ops-btn" aria-label="Booking number order" title="Order every section by booking number; click to turn it round"
          onClick={() => set({ sort: { key: 'booking', dir: bookingDir === 'desc' ? 'asc' : 'desc' } })}>
          {bookingDir === 'asc' ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
          {bookingDir === 'asc' ? 'Booking no. low to high' : bookingDir === 'desc' ? 'Booking no. high to low' : 'Order by booking no.'}
        </button>
        {filtered && <button type="button" className="ops-btn" onClick={() => set({ customer: '', country: '', line: '', port: '', hbl: '', q: '' })}>Clear filters</button>}
        {rksCo && <label className="ops-cap flex items-center gap-1.5 pb-1.5" title="Paid, Pending or Not invoiced for each booking. It also goes into the Excel and PDF while it is on.">
          <input type="checkbox" checked={payOn} onChange={(e) => setPayOn(e.target.checked)} />Payment column</label>}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {access.can('dsr.download_xlsx.use') && <button type="button" className="ops-btn ops-btn-sm" disabled={!total.ships} onClick={() => void run(downloadXlsx, 'xlsx')}>Download Excel</button>}
          {access.can('dsr.download_pdf.use') && <button type="button" className="ops-btn ops-btn-sm" disabled={!total.ships} onClick={() => void run(downloadPdf, 'pdf')}>Download PDF</button>}
        </span>
      </div>
      {msg && <p className="ops-note">{msg}</p>}
      {rksCo && only === undefined && !f.customer && !loading && total.ships > 0 && <p className="ops-note" data-testid="sheet-internal"><b>Internal.</b> This sheet has every customer on it. Choose a customer above before you send it to one.</p>}
      {loading && <Card><p className="px-4 py-6 ops-cap">Loading the customer sheet…</p></Card>}
      {!loading && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="ops-h2">{heading}</h2>
            <span className="ops-cap">{today} · {plural(total.ships, 'shipment')} · {plural(total.conts, 'container')}</span>
          </div>
          {filtered && total.ships < base.length && (
            <p className="ops-note flex flex-wrap items-center gap-2" data-testid="sheet-filter-note">
              Showing {total.ships} of {plural(base.length, `open ${f.type.toLowerCase()} shipment`)} because a filter is on
              ({[customerName && `customer ${customerName}`, f.country && `country ${f.country}`, f.line && `line ${f.line}`, f.port && `${portWord} ${f.port}`, HBL_WORD[f.hbl], f.q && `search "${f.q}"`].filter(Boolean).join(', ')}).
              <button type="button" className="ops-btn ops-btn-sm" onClick={() => set({ customer: '', country: '', line: '', port: '', hbl: '', q: '' })}>Show all</button>
            </p>
          )}
          {sections.length === 0 && <Card><p className="px-4 py-6 ops-cap">{filtered ? 'No open bookings match these filters.' : `No open ${f.type.toLowerCase()} bookings.`}</p></Card>}
          {sections.map((s) => (
            <Card key={s.country} className="ops-sheet">
              <div className="ops-sheet-band">{s.country} {word}S <span className="ops-sheet-band-n">· {plural(s.items.length, 'shipment')} · {plural(s.containers, 'container')}</span></div>
              <div className="overflow-x-auto">
                <table className="ops-sheet-table">
                  <thead>
                    <tr>{cols.map((c) => {
                      const on = f.sort.key === c.key
                      return (
                        <th key={c.key} aria-sort={on ? (f.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                          <button type="button" onClick={() => sortBy(c.key)} title={`Sort by ${c.header}`}>
                            {c.header}{on && (f.sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                          </button>
                        </th>
                      )
                    })}</tr>
                  </thead>
                  <tbody>
                    {s.items.map((b) => (
                      <tr key={b.id} className="ops-click" title={`Booking ${b.ref}${b.customer ? ` · ${b.customer}` : ''}`}
                        onClick={() => { pushRecent({ id: b.id, ref: b.ref, customer: b.customer }); navigate(`/freight/${b.id}`) }} {...rowKeys(() => { pushRecent({ id: b.id, ref: b.ref, customer: b.customer }); navigate(`/freight/${b.id}`) })}>
                        {cols.map((c) => <td key={c.key} className={`${c.mono ? 'mono' : ''} ${c.center ? 'text-center' : ''} ${WRAP[c.key] ?? ''} ${c.key === 'remark' && canRemark ? CELL_OPEN_CLASS : ''}`}
                          onClick={c.key === 'remark' && canRemark ? openCellEditor : undefined}>
                          {c.key === 'remark' && canRemark ? <SheetRemark id={b.id} value={c.text(b)} onSave={saveRemark} /> : c.text(b) || ''}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
          <p className="ops-cap">Built from the open bookings (bookings on hold are left out{f.type === 'Import' ? ', and so are shipments with every empty returned' : ''}). Remarks are typed here and go into the Excel and PDF{remarkDb ? '' : ' (kept in this browser until the database update is applied)'}. The ERP sends nothing: download the sheet and send it yourself.</p>
        </>
      )}
    </div>
  )
}

/** Final decisions: the Remarks cell is typed on the sheet. Click, type, Enter or click away to save; Esc puts the old text back. */
function SheetRemark({ id, value, onSave }: { id: string; value: string; onSave: (id: string, text: string) => Promise<string> }) {
  const [val, setVal] = useState(value)
  const [editing, setEditing] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (!editing) setVal(value) }, [value, editing])
  const save = async () => { setEditing(false); if (val.trim() === value.trim()) return; const m = await onSave(id, val); setErr(m); if (m) setVal(value) }
  return (
    <span className="block min-w-[140px]" onClick={(e) => e.stopPropagation()}>
      {editing
        ? <input autoFocus value={val} maxLength={300} aria-label="Remark" className="ops-input w-full" onChange={(e) => setVal(e.target.value)} onBlur={() => void save()}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setVal(value); setEditing(false) } }} />
        : <button type="button" data-cell-open className="block w-full truncate text-left hover:underline" title={err || 'Click to type a remark'} onClick={() => setEditing(true)}>
            {value || <span className="text-text-muted">Add remark</span>}</button>}
      {err && <span className="block text-[11px] text-er">{err}</span>}
    </span>
  )
}
