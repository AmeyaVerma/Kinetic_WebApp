import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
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
import { amount, bkDate } from './ui'
import { MnrButton, MnrChip, MnrEmpty, MnrFilterBar, MnrLoading, MnrPanel, MnrSearch, MnrSelect, MnrTable, MnrToolbar } from './mnrUi'
import { useUrlParam } from '../../lib/useUrlState'

/**
 * MNR > Repairs report (RKS, Ameya 19 Dec): the Repair status report and the repairs per line and per customer, from rks_mnr_repairs() (SQL 1613).
 * Every repair record (open and closed bookings) and every damaged container on an open booking with no record yet.
 * Filters narrow all three views. Money is the damage cost only, kept per currency (never added across currencies).
 */
type View = 'status' | 'line' | 'customer'
type Chip = ShownStatus | 'all' | 'open'
/** Ameya 19 Dec: soft pastel tints, not vibrant colours, readable in light and dark. */
const TONE: Record<ShownStatus, string> = {
  none: 'bg-rose-50 text-rose-800 dark:bg-rose-300/10 dark:text-rose-200', reported: 'bg-amber-50 text-amber-800 dark:bg-amber-300/10 dark:text-amber-200',
  estimate: 'bg-orange-50 text-orange-800 dark:bg-orange-300/10 dark:text-orange-200', approved: 'bg-sky-50 text-sky-800 dark:bg-sky-300/10 dark:text-sky-200',
  repaired: 'bg-teal-50 text-teal-800 dark:bg-teal-300/10 dark:text-teal-200', invoiced: 'bg-violet-50 text-violet-800 dark:bg-violet-300/10 dark:text-violet-200',
  settled: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-300/10 dark:text-emerald-200', no_charge: 'bg-slate-100 text-slate-700 dark:bg-slate-400/15 dark:text-slate-300',
}
const money = (n: number, cur: string) => amount(n, cur)

export function MnrRepairReports({ today, companyName, logo, picker }: { today: string; companyName: string; logo: string | null | undefined; /** the report pick, shown first in this report's toolbar */ picker?: ReactNode }) {
  const navigate = useNavigate()
  const [rows, setRows] = useState<RepairRow[] | null>(null)
  const [err, setErr] = useState('')
  // Ameya (19 Dec): the report shown stays in the address (?rview=), so a reload keeps it
  const [view, setView] = useUrlParam<View>('rview', 'status', (v) => v === 'line' || v === 'customer')
  const [chip, setChip] = useBackState<Chip>('mnr-repair-reports.chip', 'open')
  const [line, setLine] = useBackState('mnr-repair-reports.line', ''); const [cust, setCust] = useBackState('mnr-repair-reports.cust', ''); const [book, setBook] = useBackState<'' | 'open' | 'closed'>('mnr-repair-reports.book', ''); const [q, setQ] = useBackState('mnr-repair-reports.q', '')
  const [dateBy, setDateBy] = useBackState<'return' | 'invoice'>('mnr-repair-reports.dateBy', 'return'); const [from, setFrom] = useBackState('mnr-repair-reports.from', ''); const [to, setTo] = useBackState('mnr-repair-reports.to', '')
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
  if (rows === null) return <div className="space-y-5"><MnrToolbar left={picker} /><MnrPanel><MnrLoading /></MnrPanel></div>
  const chips: Chip[] = ['open', ...SHOWN_ORDER, 'all']
  const anyFilter = !!(line || cust || book || from || to || q)
  const search = <MnrSearch className="w-full sm:w-72" placeholder="Booking, container or invoice no." value={q} onChange={setQ} />
  const filterBar = (
    <MnrFilterBar clear={anyFilter ? () => { setLine(''); setCust(''); setBook(''); setFrom(''); setTo(''); setQ('') } : undefined}>
      <MnrSelect label="Line" value={line} onChange={(e) => setLine(e.target.value)}><option value="">All</option>{opts((r) => r.line_name).map((v) => <option key={v} value={v}>{v}</option>)}</MnrSelect>
      <MnrSelect label="Customer" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">All</option>{opts((r) => r.customer).map((v) => <option key={v} value={v}>{v}</option>)}</MnrSelect>
      <MnrSelect label="Bookings" value={book} onChange={(e) => setBook(e.target.value as '' | 'open' | 'closed')}><option value="">Open and closed</option><option value="open">Open</option><option value="closed">Closed</option></MnrSelect>
      <div className="flex items-center gap-2 text-[12.5px] text-text-muted">
        <MnrSelect label="Dates by" aria-label="Date to filter by" value={dateBy} onChange={(e) => setDateBy(e.target.value as 'return' | 'invoice')}><option value="return">Empty return</option><option value="invoice">Invoice date</option></MnrSelect>
        <DateInput aria-label="From" value={from} onChange={setFrom} className="w-36" /><span>to</span><DateInput aria-label="To" value={to} onChange={setTo} className="w-36" />
      </div>
    </MnrFilterBar>
  )
  const head = (title: string, note?: string) => (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-[14px] font-semibold text-text">{title}</h3>{note && <p className="mt-0.5 text-[12px] text-text-muted">{note}</p>}</div>
      {search}
    </div>
  )
  return (
    <div className="space-y-5" data-testid="mnr-repair-reports">
      {/* Ameya 19 Dec: no tab strips inside a section; the three views are a pick */}
      <MnrToolbar
        left={<>{picker}<MnrSelect label="View" strong value={view} onChange={(e) => setView(e.target.value as View)}>
          <option value="status">Repair status</option><option value="line">Repairs per line</option><option value="customer">Repairs per customer</option>
        </MnrSelect></>}
        right={<MnrButton onClick={() => void excel()} disabled={view === 'status' ? !list.length : !scoped.length}><Download size={15} aria-hidden="true" /> Excel</MnrButton>} />

      {view === 'status' ? (
        <MnrPanel
          top={<>
            {head('Repair status', `${scoped.length} container${scoped.length === 1 ? '' : 's'}, ${nOpen} open`)}
            {filterBar}
            <div className="flex flex-wrap gap-2" role="group" aria-label="Status">
              {chips.map((c) => <MnrChip key={c} on={chip === c} onClick={() => setChip(c)} label={c === 'all' ? 'All' : c === 'open' ? 'Still open' : SHOWN_LABEL[c]}
                count={c === 'all' ? scoped.length : c === 'open' ? nOpen : counts[c]} tint={c === 'all' || c === 'open' ? undefined : `border-transparent ${TONE[c]}`} />)}
            </div>
          </>}
          footer={<p className="text-[11.5px] leading-relaxed text-text-muted" role="status">{msg ? `${msg} · ` : ''}One row per container, longest open first. Days open: from the empty return (or the first save) to today, until it is Settled or No charge. A damaged container on an open booking shows even before anything is entered. Open a row to change the repair on the booking's MNR page.</p>}>
          {!list.length ? <MnrEmpty title="No repairs match" hint={anyFilter || chip !== 'all' ? 'Try another status, or clear the filters and search.' : undefined} /> : (
            <MnrTable minWidth="68rem">
              <thead><tr><th>Booking no.</th><th>Container</th><th>Customer · line</th><th>Status</th><th className="text-right">Days open</th><th>Who pays</th><th className="text-right">Damage cost</th><th>Invoice</th><th>Repaired on</th><th className="text-right">Photos</th></tr></thead>
              <tbody>{list.map((r) => {
                const s = shownStatus(r); const n = costNum(r.damage_cost)
                const open = () => { if (!r.closed) navigate(`/mnr-tracking/${r.ff_id}`, { state: { back: '/mnr-tracking?tab=Repairs' } }); else navigate(`/freight/${r.ff_id}`) }
                return (
                  <tr key={r.container_id} className="cursor-pointer" tabIndex={0} aria-label={`Open ${r.ref}`} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open() }}>
                    <td><div className="font-semibold text-accent">{r.ref}</div>{r.closed && <div className="bk-caption">Booking closed</div>}</td>
                    <td><div><span className="bk-mono">{shownNo(r.container_no) ?? 'No number yet'}</span> <span className="bk-caption">{r.size_type}</span></div>{r.empty_return_on && <div className="bk-caption">Empty back {bkDate(r.empty_return_on, true)}</div>}</td>
                    <td><div className="font-medium text-text">{r.customer}</div><div className="bk-caption">{r.line_name}</div></td>
                    <td><span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${TONE[s]}`}>{SHOWN_LABEL[s]}</span></td>
                    <td className={`text-right tabular-nums ${(openDays(r, today) ?? 0) > 15 ? 'font-semibold text-amber-700 dark:text-amber-300' : ''}`}>{openDays(r, today) ?? '–'}</td>
                    <td>{r.repair_id ? chargeText(r.charge_to) : <span className="text-text-muted">–</span>}</td>
                    <td className="text-right bk-mono">{n === null ? <span className="text-text-muted">–</span> : amount(n, r.currency)}</td>
                    <td>{r.invoice_no || r.invoice_file ? <><div className="bk-mono">{r.invoice_no || 'Copy added'}</div>{r.invoice_date && <div className="bk-caption">{bkDate(r.invoice_date, true)}</div>}</> : <span className="text-text-muted">–</span>}</td>
                    <td className="bk-mono">{r.repaired_on ? bkDate(r.repaired_on, true) : <span className="text-text-muted">–</span>}</td>
                    <td className="text-right tabular-nums">{(r.photos ?? []).length || <span className="text-text-muted">–</span>}</td>
                  </tr>)
              })}</tbody>
            </MnrTable>
          )}
        </MnrPanel>
      ) : (
        <MnrPanel
          top={<>
            {head(view === 'line' ? 'Repairs per line' : 'Repairs per customer')}
            {filterBar}
          </>}
          footer={<p className="text-[11.5px] leading-relaxed text-text-muted" role="status">{msg ? `${msg} · ` : ''}Damage cost is what the line or depot bills for the repair, kept per currency. Customer pays and Our company pays follow "Who pays" on each repair; repairs not decided yet are in neither. Click a name to see its repairs.</p>}>
          {!grouped!.groups.length ? <MnrEmpty title="No repairs match" hint={anyFilter ? 'Clear the filters and search to see every repair.' : undefined} /> : (
            <MnrTable minWidth="64rem">
              <thead><tr><th>{view === 'line' ? 'Line' : 'Customer'}</th><th className="text-right">Containers</th><th className="text-right">Bookings</th><th className="text-right">Open</th><th className="text-right">Settled</th><th className="text-right">No charge</th><th className="text-right">With invoice</th><th className="text-right">Damage cost</th><th className="text-right">Still open</th><th className="text-right">Customer pays</th><th className="text-right">Our company pays</th></tr></thead>
              <tbody>
                {[...grouped!.groups, ...(grouped!.groups.length > 1 ? [grouped!.all] : [])].map((g) => (
                  <tr key={g.name} className={g === grouped!.all ? 'mnr-sub' : ''}>
                    <td className="font-semibold text-text">{g === grouped!.all || g.name === 'Not set' ? g.name : <button className="text-accent hover:underline" onClick={() => { if (view === 'line') setLine(g.name); else setCust(g.name); setView('status'); setChip('all') }}>{g.name}</button>}</td>
                    <td className="text-right tabular-nums">{g.containers}</td><td className="text-right tabular-nums">{g.bookings}</td><td className={`text-right tabular-nums ${g.open ? 'text-amber-700 dark:text-amber-300' : 'text-muted'}`}>{g.open}</td><td className="text-right tabular-nums">{g.settled}</td><td className="text-right tabular-nums">{g.noCharge}</td><td className="text-right tabular-nums">{g.invoiced}</td>
                    <td className="text-right bk-mono">{totalsText(g.total, money)}</td><td className="text-right bk-mono">{totalsText(g.openTotal, money)}</td>
                    <td className="text-right bk-mono">{totalsText(g.customerTotal, money)}</td><td className="text-right bk-mono">{totalsText(g.companyTotal, money)}</td>
                  </tr>))}
              </tbody>
            </MnrTable>
          )}
        </MnrPanel>
      )}
    </div>
  )
}
