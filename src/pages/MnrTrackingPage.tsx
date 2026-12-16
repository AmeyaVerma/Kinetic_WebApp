import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronDown, ChevronRight, Download } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { useCompanyBrand } from '../lib/useCompanyBrand'
import { downloadPdf, downloadXlsx, sheetBrand } from '../lib/dsrDownload'
import { boxStage as boxStageOf, dailyList, EXPORT_FILTERS, IMPORT_FILTERS, IMPORT_STAGES, daysBetween, groupBookings, leftText, leftTone, type MnrBooking, type MnrBox, type Tone } from '../lib/rksMnr'
import { BkCard, bkDate, todayIst } from '../components/rks-booking/ui'
import { Modal } from '../components/ui/Modal'

/**
 * MNR (RKS, 16 Dec): containers still with MNR, booking by booking. Imports from POL until the empty is back, exports from empty pickup until loaded.
 * Read only: dates are typed inside the booking, on its Container info tab. No amounts anywhere. Data: rks_mnr_boxes() (SQL 1221).
 */
const TONE: Record<Tone, string> = { red: 'text-red-700', amber: 'text-amber-700', green: 'text-emerald-700', grey: 'text-muted' }
const DOT: Record<Tone, string> = { red: 'bg-red-500', amber: 'bg-amber-400', green: 'bg-emerald-500', grey: 'bg-slate-300' }

export function MnrTrackingPage() {
  const [boxes, setBoxes] = useState<MnrBox[] | null>(null)
  const [err, setErr] = useState('')
  // ?tab=Export and ?f=over open the page on that tab and filter (Home tiles and the old Free days links use them)
  const [params] = useSearchParams()
  const [tab, setTab] = useState<'Import' | 'Export'>(params.get('tab') === 'Export' ? 'Export' : 'Import')
  const [filter, setFilter] = useState(params.get('f') ?? 'all')
  const [daily, setDaily] = useState(false)
  const [where, setWhere] = useState(''); const [cust, setCust] = useState(''); const [line, setLine] = useState(''); const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const logo = useCompanyBrand().logoUrl
  const today = todayIst()

  useEffect(() => {
    let live = true
    void supabase.rpc('rks_mnr_boxes').then(({ data, error }) => {
      if (!live) return
      if (error) setErr(/does not exist|schema cache|Could not find/i.test(error.message) ? 'The MNR page opens once the database update (SQL 1221) is applied.' : error.message)
      else setBoxes((data as MnrBox[]) ?? [])
    })
    return () => { live = false }
  }, [])
  const [firstTab, setFirstTab] = useState(true)
  useEffect(() => { if (firstTab) { setFirstTab(false); return } setFilter('all'); setWhere(''); setCust(''); setLine(''); setQ(''); setOpen(null) }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps

  const all = useMemo(() => (boxes ? groupBookings(boxes, today) : []), [boxes, today])
  const base = useMemo(() => all.filter((b) => b.type === tab && (tab === 'Import' ? true
    // an export stays here until every box is loaded, and for a week after
    : !(b.nLoaded === b.boxes.length && b.boxes.every((x) => x.loaded_on && daysBetween(x.loaded_on, today) > 7)))), [all, tab, today])
  const filters = tab === 'Import' ? IMPORT_FILTERS : EXPORT_FILTERS
  const counts = useMemo(() => Object.fromEntries(filters.map((f) => [f.id, base.filter((b) => f.test(b, today)).length])), [base, filters, today])
  const customers = useMemo(() => [...new Set(base.map((b) => b.customer).filter(Boolean))].sort(), [base])
  const lines = useMemo(() => [...new Set(base.map((b) => b.line).filter(Boolean))].sort(), [base])
  const whereCounts = useMemo(() => { const m: Record<string, number> = {}; for (const b of base) m[b.stage] = (m[b.stage] ?? 0) + 1; return m }, [base])
  const rows = useMemo(() => {
    const f = filters.find((x) => x.id === filter) ?? filters[0]
    const s = q.trim().toLowerCase()
    return base.filter((b) => f.test(b, today) && (!where || b.stage === where) && (!cust || b.customer === cust) && (!line || b.line === line)
      && (!s || b.ref.toLowerCase().includes(s) || b.boxes.some((x) => (x.container_no ?? '').toLowerCase().includes(s))))
  }, [base, filters, filter, where, cust, line, q, today])
  const nImp = all.filter((b) => b.type === 'Import').length, nExp = all.filter((b) => b.type === 'Export').length

  const excel = async () => {
    const imp = tab === 'Import'
    const cols = imp ? ['Booking', 'Route', 'Customer', 'Line', 'Container', 'Type', 'Where', 'Port in', 'Port out', 'CFS in', 'CFS out', 'Empty return', 'Free days end', 'Left']
      : ['Booking', 'Route', 'Shipper', 'Line', 'Container', 'Type', 'Empty picked up', 'Stuffed', 'Gated in at POL', 'Loaded', 'Gate-in cut-off', 'POL free days left']
    const d = (v: string | null) => (v ? bkDate(v, true) : '')
    const list: string[][] = []
    for (const b of rows) for (const x of b.boxes) {
      const common = [b.ref, b.route, b.customer, b.line, x.container_no ?? '', x.size_type ?? '']
      list.push(imp ? [...common, boxStageOf(x), d(x.port_in_on), d(x.port_out_on), d(x.cfs_in_on), d(x.cfs_out_on), d(x.empty_return_on), d(x.free_ends_on), x.empty_return_on ? '' : leftText(x)]
        : [...common, d(x.empty_pickup_on), d(x.stuffed_on), d(x.gate_in_on), d(x.loaded_on), d(x.cutoff_on), b.polStopped ? 'Stopped' : b.polLeft === null ? '' : b.polLeft < 0 ? `${-b.polLeft} over` : `${b.polLeft} left`])
    }
    const m = await downloadXlsx({ title: `MNR ${tab}`, ...sheetBrand(companyName, logo), heading: [`MNR ${tab}`, `Date: ${bkDate(today)}`], cols: cols.map((label) => ({ label, group: 'MNR' })), rows: list, noGroups: true }, `MNR_${tab}_${today}.xlsx`)
    setMsg(m)
  }

  if (err) return <div className="p-6 text-sm text-muted">{err}</div>
  return (
    <div className="space-y-4 p-1" data-testid="mnr-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-heading">MNR</h1>
          <p className="text-sm text-muted">{tab === 'Import' ? 'Imports from POL until the empty is returned; the free days clock runs from port in at POD.' : 'Exports from empty pickup at POL until every box is loaded on board.'} Dates are typed inside the booking, on its Container info tab.</p>
        </div>
        <div className="flex gap-2">
        <button className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm" onClick={() => setDaily(true)} disabled={boxes === null}>Daily list</button>
        <button className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm" onClick={() => void excel()} disabled={!rows.length}><Download size={14} /> Excel</button>
        </div>
      </div>
      <div className="inline-flex rounded-md border border-line bg-surface-2 p-0.5 text-sm">
        {(['Import', 'Export'] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded px-3 py-1 ${tab === t ? 'bg-white font-semibold shadow-sm' : 'text-muted'}`}>{t} · {t === 'Import' ? nImp : nExp} bookings</button>)}
        <span className="px-3 py-1 text-muted">Today {bkDate(today)}</span>
      </div>
      <BkCard>
        <div className="flex flex-wrap gap-2">
          {filters.map((f) => <button key={f.id} onClick={() => setFilter(f.id)} className={`rounded-full border px-3 py-1 text-[13px] ${filter === f.id ? 'border-brand bg-brand/10 font-semibold text-brand' : 'border-line'}`}>{f.label} <span className="ml-1 text-muted">{counts[f.id]}</span></button>)}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
          {tab === 'Import' && <select aria-label="Where" className="bk-input !w-auto" value={where} onChange={(e) => setWhere(e.target.value)}><option value="">Where: All</option>{IMPORT_STAGES.filter((s) => whereCounts[s]).map((s) => <option key={s} value={s}>{s} ({whereCounts[s]})</option>)}</select>}
          <select aria-label={tab === 'Import' ? 'Customer' : 'Shipper'} className="bk-input !w-auto" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">{tab === 'Import' ? 'Customer' : 'Shipper'}: All</option>{customers.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <select aria-label="Line" className="bk-input !w-auto" value={line} onChange={(e) => setLine(e.target.value)}><option value="">Line: All</option>{lines.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <input aria-label="Search" className="bk-input !w-60" placeholder="Booking or container" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {boxes === null ? <p className="bk-caption mt-4">Loading</p> : !rows.length ? <p className="bk-muted mt-4 text-[13px]">Nothing matches.</p> : (
          <div className="mt-3 overflow-x-auto">
            <table className="bk-table min-w-[56rem]">
              <thead>{tab === 'Import'
                ? <tr><th /><th>Booking · route</th><th>Customer · line</th><th>Containers</th><th>Where they are</th><th>Free days end</th><th>Left</th></tr>
                : <tr><th /><th>Booking · route</th><th>Shipper · line</th><th>Containers</th><th>Empty picked up</th><th>Stuffed</th><th>Gated in at POL</th><th>Loaded</th><th>Gate-in cut-off</th><th>POL free days</th></tr>}</thead>
              <tbody>
                {rows.map((b) => <BookingRow key={b.ff_id} b={b} open={open === b.ff_id} toggle={() => setOpen(open === b.ff_id ? null : b.ff_id)} today={today} />)}
              </tbody>
            </table>
          </div>
        )}
        {msg && <p className="bk-caption mt-2" role="status">{msg}</p>}
        <p className="bk-caption mt-3">One row per booking, worst container first; bookings at POL or sailed come last. Red: over · Amber: 3 days or fewer · Green: more · Grey: not started or done. Showing {rows.length} of {base.length}.</p>
      </BkCard>
      {daily && <DailyModal bookings={all} today={today} companyName={companyName} logo={logo} onClose={() => setDaily(false)} />}
    </div>
  )
}

/** The daily MNR list: what needs a look today. In the app, with Excel and PDF. No amounts. */
function DailyModal({ bookings, today, companyName, logo, onClose }: { bookings: MnrBooking[]; today: string; companyName: string; logo: string | null | undefined; onClose: () => void }) {
  const items = useMemo(() => dailyList(bookings, today), [bookings, today])
  const sections = useMemo(() => { const m = new Map<string, typeof items>(); for (const i of items) m.set(i.section, [...(m.get(i.section) ?? []), i]); return [...m] }, [items])
  const [msg, setMsg] = useState('')
  const spec = () => ({ title: 'Daily MNR list', ...sheetBrand(companyName, logo), heading: ['Daily MNR list', `Date: ${bkDate(today)}`], noGroups: true,
    cols: ['Section', 'Booking', 'Customer or shipper', 'What'].map((label) => ({ label, group: 'MNR' })), rows: items.map((i) => [i.section, i.ref, i.party, i.detail]) })
  return (
    <Modal open onClose={onClose} wide title="Daily MNR list" subtitle={`As on ${bkDate(today)} · ${items.length} item${items.length === 1 ? '' : 's'}`}
      footer={<div className="flex w-full items-center justify-between"><span className="bk-caption" role="status">{msg}</span>
        <div className="flex gap-2">
          <button className="rounded-md border border-line px-3 py-1.5 text-sm" disabled={!items.length} onClick={async () => setMsg(await downloadXlsx(spec(), `MNR_daily_${today}.xlsx`))}>Excel</button>
          <button className="rounded-md border border-line px-3 py-1.5 text-sm" disabled={!items.length} onClick={async () => setMsg(await downloadPdf(spec(), `MNR_daily_${today}.pdf`))}>PDF</button>
          <button className="rounded-md bg-brand px-3 py-1.5 text-sm text-white" onClick={onClose}>Done</button></div></div>}>
      {!items.length ? <p className="bk-muted text-[13px]">Nothing needs a look today.</p> : (
        <div className="space-y-4" data-testid="mnr-daily">
          {sections.map(([name, list]) => (
            <section key={name}><h4 className="text-sm font-semibold">{name} <span className="font-normal text-muted">· {list.length}</span></h4>
              <ul className="mt-1 divide-y divide-line text-[13px]">{list.map((i, k) => (
                <li key={name + i.ref + k} className="flex flex-wrap gap-x-3 py-1.5"><Link to={`/freight/${i.ffId}?tab=containers`} className="font-semibold text-brand">{i.ref}</Link><span className="text-muted">{i.party}</span><span>{i.detail}</span></li>
              ))}</ul></section>
          ))}
        </div>
      )}
    </Modal>
  )
}

const D = (v: string | null) => (v ? bkDate(v, true) : '–')

function BookingRow({ b, open, toggle, today }: { b: MnrBooking; open: boolean; toggle: () => void; today: string }) {
  const imp = b.type === 'Import'
  const w = b.worst
  const count = (n: number) => <span className={n === b.boxes.length ? 'text-emerald-700' : n ? 'text-amber-700' : 'text-muted'}>{n} of {b.boxes.length}</span>
  const latest = (f: (x: MnrBox) => string | null) => { const ds = b.boxes.map(f).filter(Boolean) as string[]; return ds.length ? bkDate(ds.sort()[ds.length - 1], true) : '' }
  const cutoff = b.boxes[0].cutoff_on
  return (
    <Fragment>
      <tr className="cursor-pointer" onClick={toggle}>
        <td className="w-6">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
        <td><div className="flex items-center gap-2"><span className={`inline-block h-2 w-2 rounded-full ${DOT[b.tone]}`} />
          <div><Link to={`/freight/${b.ff_id}?tab=containers`} onClick={(e) => e.stopPropagation()} className="font-semibold text-brand">{b.ref}</Link><div className="bk-caption">{b.route}</div></div></div></td>
        <td><div>{b.customer}</div><div className="bk-caption">{b.line}</div></td>
        <td><div>{b.sizes}</div></td>
        {imp ? (<>
          <td><div className={b.notStarted ? 'font-semibold' : ''}>{b.stageText}</div>
            {b.datesMissing.length > 0 && <div className="bk-caption text-amber-700">⚠ {b.datesMissing.length} date{b.datesMissing.length > 1 ? 's' : ''} missing</div>}
            {b.notStarted && <div className="bk-caption">{b.stage === 'Sailed' ? `sailed ${D(b.boxes[0].sailed_on)}` : `ETD ${D(b.boxes[0].etd)}`}</div>}</td>
          <td>{w ? <><div>{D(w.free_ends_on)}</div><div className="bk-caption">from port in {D(w.clock_from)}</div></> : <span className="bk-muted">{b.notStarted ? <>Starts at port in<div className="bk-caption">ETA {D(b.boxes[0].eta)}</div></> : '–'}</span>}</td>
          <td className={`font-semibold ${TONE[b.tone]}`}>{w ? leftText(w) : '–'}</td>
        </>) : (<>
          <td>{count(b.nPickup)}<div className="bk-caption">{latest((x) => x.empty_pickup_on)}</div></td>
          <td>{count(b.nStuffed)}<div className="bk-caption">{latest((x) => x.stuffed_on)}</div></td>
          <td>{count(b.nGated)}<div className="bk-caption">{latest((x) => x.gate_in_on)}</div></td>
          <td>{count(b.nLoaded)}<div className="bk-caption">{latest((x) => x.loaded_on)}</div></td>
          <td>{cutoff ? (b.nLoaded === b.boxes.length ? 'Sailed' : <><span className="font-semibold">{bkDate(cutoff, true)}</span><div className="bk-caption">{daysBetween(today, cutoff) < 0 ? 'passed' : daysBetween(today, cutoff) === 0 ? 'today' : `in ${daysBetween(today, cutoff)} day${daysBetween(today, cutoff) === 1 ? '' : 's'}`}</div></>) : <span className="bk-muted">–</span>}</td>
          <td className={`font-semibold ${TONE[b.tone]}`}>{b.polStopped ? <>Stopped<div className="bk-caption font-normal">all gated in</div></> : b.polLeft === null ? <span className="bk-muted font-normal">No clock</span> : b.polLeft < 0 ? `${-b.polLeft} over` : `${b.polLeft} left`}</td>
        </>)}
      </tr>
      {open && (
        <tr className="bg-surface-2/40"><td /><td colSpan={imp ? 6 : 9}>
          <table className="bk-table w-full"><thead><tr><th>Container</th>{imp ? <><th>Port in</th><th>Port out</th><th>CFS in</th><th>CFS out</th><th>Empty return</th><th>Left</th></> : <><th>Empty picked up</th><th>Stuffed</th><th>Gated in</th><th>Loaded</th></>}</tr></thead>
            <tbody>{b.boxes.map((x) => (
              <tr key={x.container_id}><td className="bk-mono whitespace-nowrap">{x.container_no ?? 'No number yet'} <span className="bk-caption">{x.size_type}</span>{x.damage ? <span className="ml-2 text-[11px] font-semibold text-red-700">Damage</span> : null}</td>
                {imp ? <><td>{D(x.port_in_on)}</td><td>{D(x.port_out_on)}</td><td>{D(x.cfs_in_on)}</td><td>{D(x.cfs_out_on)}</td><td>{D(x.empty_return_on)}</td><td className={TONE[leftTone(x)]}>{x.empty_return_on ? '' : leftText(x)}</td></>
                  : <><td>{D(x.empty_pickup_on)}</td><td>{D(x.stuffed_on)}</td><td>{D(x.gate_in_on)}</td><td>{D(x.loaded_on)}</td></>}</tr>
            ))}</tbody></table>
          <p className="bk-caption mt-1">Dates are changed inside the booking, on its Container info tab. <Link to={`/freight/${b.ff_id}?tab=containers`} className="font-medium text-brand underline">Open {b.ref} to edit dates</Link></p>
        </td></tr>
      )}
    </Fragment>
  )
}
