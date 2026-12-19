import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { shownNo } from '../../lib/containerSlots'
import {
  SHOWN_LABEL, SHOWN_ORDER, chargeText, costNum, groupRepairs, inRange, isOpen, openDays, repairMatches, shownStatus, statusCounts, totalsText,
  type GroupLine, type RepairRow, type ShownStatus,
} from '../../lib/rksRepairs'
import { DateInput } from '../ui/DateInput'
import { BkCard, amount, bkDate } from './ui'

/**
 * MNR > Repairs report (RKS, Ameya 19 Dec): the Repair status report and the repairs per line and per customer, from rks_mnr_repairs() (SQL 1613).
 * Every repair record (open and closed bookings) and every damaged container on an open booking with no record yet.
 * Filters narrow all three views. Money is the damage cost only, kept per currency (never added across currencies).
 */
type View = 'status' | 'line' | 'customer'
type Chip = ShownStatus | 'all' | 'open'
const TONE: Record<ShownStatus, string> = {
  none: 'text-red-700', reported: 'text-amber-700', estimate: 'text-amber-700', approved: 'text-sky-800', repaired: 'text-sky-800',
  invoiced: 'text-violet-800', settled: 'text-emerald-700', no_charge: 'text-muted',
}
const money = (n: number, cur: string) => amount(n, cur)

export function MnrRepairReports({ today, companyName, logo }: { today: string; companyName: string; logo: string | null | undefined }) {
  const navigate = useNavigate()
  const [rows, setRows] = useState<RepairRow[] | null>(null)
  const [err, setErr] = useState('')
  const [view, setView] = useState<View>('status')
  const [chip, setChip] = useState<Chip>('open')
  const [line, setLine] = useState(''); const [cust, setCust] = useState(''); const [book, setBook] = useState<'' | 'open' | 'closed'>(''); const [q, setQ] = useState('')
  const [dateBy, setDateBy] = useState<'return' | 'invoice'>('return'); const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_mnr_repairs', { p_ff: null })
    if (error) setErr(/does not exist|schema cache|Could not find/i.test(error.message) ? 'The repairs report starts once the database update SQL 1613 is run.' : error.message)
    else setRows((data as RepairRow[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  const all = useMemo(() => rows ?? [], [rows])
  const opts = (f: (r: RepairRow) => string | null) => [...new Set(all.map((r) => (f(r) ?? '').trim()).filter(Boolean))].sort()
  // the drop-downs, dates and search narrow everything; the status chip narrows only the status list
  const scoped = useMemo(() => all.filter((r) => (!line || (r.line_name ?? '').trim() === line) && (!cust || (r.customer ?? '').trim() === cust)
    && (!book || (book === 'closed') === r.closed) && inRange(dateBy === 'return' ? r.empty_return_on : r.invoice_date, from, to) && repairMatches(r, q)),
  [all, line, cust, book, dateBy, from, to, q])
  const counts = useMemo(() => statusCounts(scoped), [scoped])
  const nOpen = scoped.filter((r) => isOpen(shownStatus(r))).length
  const list = useMemo(() => scoped.filter((r) => chip === 'all' || (chip === 'open' ? isOpen(shownStatus(r)) : shownStatus(r) === chip))
    .sort((a, b) => (openDays(b, today) ?? -1) - (openDays(a, today) ?? -1) || a.ref.localeCompare(b.ref)), [scoped, chip, today])
  const grouped = useMemo(() => (view === 'status' ? null : groupRepairs(scoped, view)), [scoped, view])
  const filtText = [line && `Line ${line}`, cust && `Customer ${cust}`, book === 'open' ? 'Open bookings' : book === 'closed' ? 'Closed bookings' : '',
    (from || to) && `${dateBy === 'return' ? 'Empty return' : 'Invoice date'} ${from ? bkDate(from) : '…'} to ${to ? bkDate(to) : '…'}`, q && `Search ${q}`].filter(Boolean).join(' · ')

  const excel = async () => {
    const d = (v: string | null) => (v ? bkDate(v, true) : '')
    const brand = sheetBrand(companyName, logo)
    if (view === 'status') {
      const cols = ['Booking', 'Booking open', 'Customer', 'Line', 'Container', 'Type', 'Empty return', 'Status', 'Days open', 'Who pays', 'Currency', 'Damage cost', 'Invoice no.', 'Invoice date', 'Repaired on', 'Repair photos', 'Note']
      const body = list.map((r) => [r.ref, r.closed ? 'Closed' : 'Open', r.customer ?? '', r.line_name ?? '', shownNo(r.container_no) ?? '', r.size_type ?? '', d(r.empty_return_on),
        SHOWN_LABEL[shownStatus(r)], String(openDays(r, today) ?? ''), r.repair_id ? chargeText(r.charge_to) : '', costNum(r.damage_cost) === null ? '' : (r.currency ?? 'INR'),
        costNum(r.damage_cost) === null ? '' : String(costNum(r.damage_cost)), r.invoice_no ?? '', d(r.invoice_date), d(r.repaired_on), String((r.photos ?? []).length), r.note ?? ''])
      setMsg(await downloadXlsx({ title: 'Repair status', ...brand, heading: ['Repair status report', `Date: ${bkDate(today)}`, [chip === 'all' ? 'All statuses' : chip === 'open' ? 'Still open' : SHOWN_LABEL[chip], filtText].filter(Boolean).join(' · ')],
        noGroups: true, cols: cols.map((label) => ({ label, group: 'Repairs' })), rows: body }, `Repair_status_${today}.xlsx`))
      return
    }
    const g = grouped!
    const cur = [...new Set(scoped.filter((r) => costNum(r.damage_cost) !== null).map((r) => (r.currency || 'INR').toUpperCase()))].sort()
    const cols = [view === 'line' ? 'Line' : 'Customer', 'Containers', 'Bookings', 'Open', 'Settled', 'No charge', 'With invoice',
      ...cur.flatMap((c) => [`Damage cost ${c}`, `Open ${c}`, `Customer pays ${c}`, `Our company pays ${c}`])]
    const line1 = (x: GroupLine) => [x.name, ...[x.containers, x.bookings, x.open, x.settled, x.noCharge, x.invoiced].map(String),
      ...cur.flatMap((c) => [x.total, x.openTotal, x.customerTotal, x.companyTotal].map((t) => (t[c] === undefined ? '' : String(t[c]))))]
    const title = view === 'line' ? 'Repairs per line' : 'Repairs per customer'
    setMsg(await downloadXlsx({ title, ...brand, heading: [title, `Date: ${bkDate(today)}`, filtText], noGroups: true,
      cols: cols.map((label) => ({ label, group: 'Repairs' })), rows: [...g.groups.map(line1), line1({ ...g.all, name: 'All' })] }, `${title.replace(/ /g, '_')}_${today}.xlsx`))
  }

  if (err) return <p className="bk-note bk-note-warn" data-testid="mnr-repair-reports">{err}</p>
  if (rows === null) return <p className="bk-caption">Loading</p>
  const chips: Chip[] = ['open', ...SHOWN_ORDER, 'all']
  return (
    <div className="space-y-4" data-testid="mnr-repair-reports">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md border border-line bg-surface-2 p-0.5 text-sm">
          {([['status', 'Repair status'], ['line', 'Per line'], ['customer', 'Per customer']] as const).map(([v, label]) =>
            <button key={v} onClick={() => setView(v)} className={`rounded px-3 py-1 ${view === v ? 'bg-surface font-semibold text-heading shadow-sm' : 'text-muted'}`}>{label}</button>)}
        </div>
        <button className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm" onClick={() => void excel()} disabled={view === 'status' ? !list.length : !scoped.length}><Download size={14} /> Excel</button>
      </div>

      <BkCard>
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <select aria-label="Line" className="bk-input !w-auto" value={line} onChange={(e) => setLine(e.target.value)}><option value="">Line: All</option>{opts((r) => r.line_name).map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select aria-label="Customer" className="bk-input !w-auto" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">Customer: All</option>{opts((r) => r.customer).map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select aria-label="Booking" className="bk-input !w-auto" value={book} onChange={(e) => setBook(e.target.value as '' | 'open' | 'closed')}><option value="">Bookings: open and closed</option><option value="open">Open bookings</option><option value="closed">Closed bookings</option></select>
          <select aria-label="Date to filter by" className="bk-input !w-auto" value={dateBy} onChange={(e) => setDateBy(e.target.value as 'return' | 'invoice')}><option value="return">Empty return date</option><option value="invoice">Invoice date</option></select>
          <label className="flex items-center gap-1">from <DateInput aria-label="From" value={from} onChange={setFrom} className="w-36" /></label>
          <label className="flex items-center gap-1">to <DateInput aria-label="To" value={to} onChange={setTo} className="w-36" /></label>
          <input aria-label="Search" className="bk-input !w-64" placeholder="Booking, container or invoice no." value={q} onChange={(e) => setQ(e.target.value)} />
          {(line || cust || book || from || to || q) && <button className="bk-link text-[13px]" onClick={() => { setLine(''); setCust(''); setBook(''); setFrom(''); setTo(''); setQ('') }}>Clear</button>}
        </div>
      </BkCard>

      {view === 'status' ? (
        <BkCard title={`Repair status · ${scoped.length} container${scoped.length === 1 ? '' : 's'}, ${nOpen} open`}>
          <div className="flex flex-wrap gap-2">
            {chips.map((c) => <button key={c} onClick={() => setChip(c)} className={`rounded-full border px-3 py-1 text-[13px] ${chip === c ? 'border-brand bg-brand/10 font-semibold text-brand' : 'border-line'}`}>
              {c === 'all' ? 'All' : c === 'open' ? 'Still open' : SHOWN_LABEL[c]} <span className="ml-1 text-muted">{c === 'all' ? scoped.length : c === 'open' ? nOpen : counts[c]}</span></button>)}
          </div>
          {!list.length ? <p className="bk-muted mt-4 text-[13px]">Nothing matches.</p> : (
            <div className="mt-3 overflow-x-auto">
              <table className="bk-table min-w-[64rem]">
                <thead><tr><th>Booking no.</th><th>Container</th><th>Customer · line</th><th>Status</th><th>Days open</th><th>Who pays</th><th className="text-right">Damage cost</th><th>Invoice</th><th>Repaired on</th><th>Photos</th></tr></thead>
                <tbody>{list.map((r) => {
                  const s = shownStatus(r); const n = costNum(r.damage_cost)
                  const open = () => { if (!r.closed) navigate(`/mnr-tracking/${r.ff_id}`, { state: { back: '/mnr-tracking?tab=Repairs' } }); else navigate(`/freight/${r.ff_id}`) }
                  return (
                    <tr key={r.container_id} className="cursor-pointer hover:bg-surface-2/60" tabIndex={0} aria-label={`Open ${r.ref}`} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open() }}>
                      <td><span className="font-semibold text-brand">{r.ref}</span>{r.closed && <div className="bk-caption">Booking closed</div>}</td>
                      <td><span className="bk-mono">{shownNo(r.container_no) ?? 'No number yet'}</span> <span className="bk-caption">{r.size_type}</span>{r.empty_return_on && <div className="bk-caption">Empty back {bkDate(r.empty_return_on, true)}</div>}</td>
                      <td><div>{r.customer}</div><div className="bk-caption">{r.line_name}</div></td>
                      <td className={TONE[s]}>{SHOWN_LABEL[s]}</td>
                      <td className={(openDays(r, today) ?? 0) > 15 ? 'font-semibold text-amber-700' : ''}>{openDays(r, today) ?? '–'}</td>
                      <td>{r.repair_id ? chargeText(r.charge_to) : '–'}</td>
                      <td className="text-right bk-mono">{n === null ? '–' : amount(n, r.currency)}</td>
                      <td>{r.invoice_no || r.invoice_file ? <><div className="bk-mono">{r.invoice_no || 'Copy added'}</div>{r.invoice_date && <div className="bk-caption">{bkDate(r.invoice_date, true)}</div>}</> : <span className="bk-muted">–</span>}</td>
                      <td className="bk-mono">{r.repaired_on ? bkDate(r.repaired_on, true) : '–'}</td>
                      <td>{(r.photos ?? []).length || '–'}</td>
                    </tr>)
                })}</tbody>
              </table>
            </div>
          )}
          <p className="bk-caption mt-3">One row per container, longest open first. Days open: from the empty return (or the first save) to today, until it is Settled or No charge. A damaged container on an open booking shows even before anything is entered. Open a row to change the repair on the booking's MNR page.</p>
        </BkCard>
      ) : (
        <BkCard title={view === 'line' ? 'Repairs per line' : 'Repairs per customer'}>
          {!grouped!.groups.length ? <p className="bk-muted text-[13px]">Nothing matches.</p> : (
            <div className="overflow-x-auto">
              <table className="bk-table min-w-[60rem]">
                <thead><tr><th>{view === 'line' ? 'Line' : 'Customer'}</th><th>Containers</th><th>Bookings</th><th>Open</th><th>Settled</th><th>No charge</th><th>With invoice</th><th>Damage cost</th><th>Still open</th><th>Customer pays</th><th>Our company pays</th></tr></thead>
                <tbody>
                  {[...grouped!.groups, ...(grouped!.groups.length > 1 ? [grouped!.all] : [])].map((g) => (
                    <tr key={g.name} className={g === grouped!.all ? 'bg-surface-2/60 font-semibold' : ''}>
                      <td className="font-semibold">{g === grouped!.all || g.name === 'Not set' ? g.name : <button className="hover:underline" onClick={() => { if (view === 'line') setLine(g.name); else setCust(g.name); setView('status'); setChip('all') }}>{g.name}</button>}</td>
                      <td>{g.containers}</td><td>{g.bookings}</td><td className={g.open ? 'text-amber-700' : 'text-muted'}>{g.open}</td><td>{g.settled}</td><td>{g.noCharge}</td><td>{g.invoiced}</td>
                      <td className="bk-mono">{totalsText(g.total, money)}</td><td className="bk-mono">{totalsText(g.openTotal, money)}</td>
                      <td className="bk-mono">{totalsText(g.customerTotal, money)}</td><td className="bk-mono">{totalsText(g.companyTotal, money)}</td>
                    </tr>))}
                </tbody>
              </table>
            </div>
          )}
          <p className="bk-caption mt-3">Damage cost is what the line or depot bills for the repair, kept per currency. Customer pays and Our company pays follow "Who pays" on each repair; repairs not decided yet are in neither. Click a name to see its repairs.</p>
        </BkCard>
      )}
      {msg && <p className="bk-caption" role="status">{msg}</p>}
    </div>
  )
}
