import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download } from 'lucide-react'
import type { MnrBox } from '../../lib/rksMnr'
import { PEND_STATUSES, STATUS_CHIP, pendColumns, pendMatches, pendencyCounts, pendencyRows, type PendRow, type PendStatus } from '../../lib/rksPendency'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { shownNo } from '../../lib/containerSlots'
import { DateInput } from '../ui/DateInput'
import { BkCard, bkDate } from './ui'

/**
 * MNR > Pendency (RKS, Ameya 19 Dec): containers that reached the port of discharge but not the final place (Nhava Sheva, not yet at the ICD),
 * with counts for every stage as on a date, filters, and the booking no. on every row. Port names come from each booking. Imports only.
 * Rows are grouped by route so each group has its own date columns: same port -> Port in, Port out, CFS in, CFS out, Empty return;
 * a different final place -> Port in, Port out, "<FPOD> in", "<FPOD> out", Empty return. A row opens the booking's MNR page, where the dates are set.
 */
type Chip = PendStatus | 'all'
const TONE: Record<PendStatus, string> = {
  arrive: 'text-slate-700 dark:text-slate-300', podonly: 'text-amber-800 dark:text-amber-200', atfinal: 'text-sky-800 dark:text-sky-200',
  out: 'text-violet-800 dark:text-violet-200', back: 'text-emerald-800 dark:text-emerald-200',
}
/** Ameya 19 Dec: "a little more colourful but not with vibrant colours, add pastel colours". One soft tint per stage, light and dark. */
const PASTEL: Record<PendStatus, { head: string; cell: string; chip: string; pill: string }> = {
  arrive: { head: 'bg-slate-100 dark:bg-slate-400/15', cell: 'bg-slate-50 dark:bg-slate-400/10', chip: 'border-slate-200 bg-slate-50 dark:border-slate-400/30 dark:bg-slate-400/10', pill: 'bg-slate-100 dark:bg-slate-400/15' },
  podonly: { head: 'bg-amber-100/70 dark:bg-amber-300/15', cell: 'bg-amber-50 dark:bg-amber-300/10', chip: 'border-amber-200 bg-amber-50 dark:border-amber-300/30 dark:bg-amber-300/10', pill: 'bg-amber-100/70 dark:bg-amber-300/15' },
  atfinal: { head: 'bg-sky-100/70 dark:bg-sky-300/15', cell: 'bg-sky-50 dark:bg-sky-300/10', chip: 'border-sky-200 bg-sky-50 dark:border-sky-300/30 dark:bg-sky-300/10', pill: 'bg-sky-100/70 dark:bg-sky-300/15' },
  out: { head: 'bg-violet-100/70 dark:bg-violet-300/15', cell: 'bg-violet-50 dark:bg-violet-300/10', chip: 'border-violet-200 bg-violet-50 dark:border-violet-300/30 dark:bg-violet-300/10', pill: 'bg-violet-100/70 dark:bg-violet-300/15' },
  back: { head: 'bg-emerald-100/70 dark:bg-emerald-300/15', cell: 'bg-emerald-50 dark:bg-emerald-300/10', chip: 'border-emerald-200 bg-emerald-50 dark:border-emerald-300/30 dark:bg-emerald-300/10', pill: 'bg-emerald-100/70 dark:bg-emerald-300/15' },
}

export function MnrPendencyReport({ boxes, today, companyName, logo, fpodReady }: { boxes: MnrBox[]; today: string; companyName: string; logo: string | null | undefined; fpodReady: boolean }) {
  const navigate = useNavigate()
  const [asOn, setAsOn] = useState(today)
  const [chip, setChip] = useState<Chip>('podonly')
  const [pod, setPod] = useState(''); const [fpod, setFpod] = useState(''); const [cust, setCust] = useState(''); const [line, setLine] = useState(''); const [q, setQ] = useState('')
  const [msg, setMsg] = useState('')
  const on = asOn || today

  const all = useMemo(() => pendencyRows(boxes, on), [boxes, on])
  const noBoxBookings = useMemo(() => new Set(boxes.filter((b) => b.booking_type === 'Import' && !b.container_id).map((b) => b.ff_id)).size, [boxes])
  // the drop-downs and search narrow everything (counts too); the status chip narrows only the list
  const scoped = useMemo(() => all.filter((r) => (!pod || r.pod === pod) && (!fpod || r.fpod === fpod) && (!cust || r.customer === cust) && (!line || r.line === line) && pendMatches(r, q)),
    [all, pod, fpod, cust, line, q])
  const counts = useMemo(() => pendencyCounts(scoped), [scoped])
  const rows = useMemo(() => scoped.filter((r) => chip === 'all' || r.status === chip), [scoped, chip])
  const groups = useMemo(() => { const m = new Map<string, PendRow[]>(); for (const r of rows) m.set(r.route, [...(m.get(r.route) ?? []), r]); return [...m] }, [rows])
  const opts = (f: (r: PendRow) => string) => [...new Set(all.map(f).filter(Boolean))].sort()

  const excel = async () => {
    // one sheet; every route's own date columns: CFS in/out for bookings whose final place is the port, "<FPOD> in/out" for each final place
    const fpods = [...new Set(rows.filter((r) => !r.same).map((r) => r.fpod))].sort()
    const anySame = rows.some((r) => r.same)
    const mid = [...(anySame ? ['CFS in', 'CFS out'] : []), ...fpods.flatMap((f) => [`${f} in`, `${f} out`])]
    const cols = ['Booking', 'Customer', 'Line', 'Container', 'Type', 'POD', 'FPOD', 'Status', 'Days', 'ETA', 'Port in', 'Port out', ...mid, 'Empty return']
    const d = (v: string | null) => (v ? bkDate(v, true) : '')
    const list = rows.map((r) => {
      const [pin, pout, a, b, empty] = r.dates.map((x) => d(x.value))
      const midVals = mid.map((label) => (label === `${r.same ? 'CFS' : r.fpod} in` ? a : label === `${r.same ? 'CFS' : r.fpod} out` ? b : ''))
      return [r.ref, r.customer, r.line, shownNo(r.containerNo) ?? '', r.sizeType ?? '', r.pod, r.same ? r.pod : r.fpod, r.statusText, r.days === null ? '' : String(r.days), d(r.eta), pin, pout, ...midVals, empty]
    })
    const filt = [chip === 'all' ? 'All statuses' : STATUS_CHIP[chip], pod && `POD ${pod}`, fpod && `FPOD ${fpod}`, cust, line, q && `Search ${q}`].filter(Boolean).join(' · ')
    setMsg(await downloadXlsx({ title: 'MNR pendency', ...sheetBrand(companyName, logo), heading: ['MNR pendency report', `As on ${bkDate(on)}`, filt], noGroups: true,
      cols: cols.map((label) => ({ label, group: 'MNR' })), rows: list }, `MNR_pendency_${on}.xlsx`))
  }

  const chips: Chip[] = ['podonly', 'arrive', 'atfinal', 'out', 'back', 'all']
  return (
    <div className="space-y-4" data-testid="mnr-pendency">
      {!fpodReady && <p className="bk-note bk-note-warn">The final-place in and out dates (for example ICD TUMB in and out) start once the database update SQL 1612 is run. Until then every container going on to a final place shows as still at its port.</p>}
      <BkCard title={`Counts as on ${bkDate(on)}`} action={
        <label className="flex items-center gap-2 text-[13px]">As on <DateInput aria-label="As on" value={asOn} onChange={(v) => setAsOn(v || today)} className="w-36" /></label>}>
        <div className="overflow-x-auto">
          <table className="bk-table min-w-[48rem]">
            <thead><tr><th>Route (from the bookings)</th><th>Containers</th>{PEND_STATUSES.map((s) => <th key={s} className={`${PASTEL[s].head} ${TONE[s]}`}>{STATUS_CHIP[s]}</th>)}</tr></thead>
            <tbody>
              {counts.routes.map((c) => (
                <tr key={c.route}>
                  <td className="font-semibold">{c.route}</td><td>{c.total}</td>
                  {PEND_STATUSES.map((s) => <td key={s} className={`${PASTEL[s].cell} ${c.by[s] ? `font-semibold ${TONE[s]}` : 'text-muted'}`}>
                    {c.same && s === 'podonly' ? '–' : <button className="underline-offset-2 hover:underline" onClick={() => { setChip(s); setPod(c.pod); setFpod(c.fpod) }}>{c.by[s]}</button>}</td>)}
                </tr>
              ))}
              {counts.routes.length > 1 && (
                <tr className="bg-surface-2/60"><td className="font-semibold">All routes</td><td className="font-semibold">{counts.total.total}</td>
                  {PEND_STATUSES.map((s) => <td key={s} className={`font-semibold ${PASTEL[s].head} ${TONE[s]}`}>{counts.total.by[s]}</td>)}</tr>
              )}
              {!counts.routes.length && <tr><td colSpan={7} className="text-muted">No import containers match.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="bk-caption mt-2">At port, not yet at final place: the container has a Port in date but no in date at the booking's final place (only for bookings whose final place is not the port). Yet to arrive: no Port in date yet. A date after the as-on date does not count yet. Imports only.{noBoxBookings ? ` ${noBoxBookings} import booking${noBoxBookings === 1 ? ' has' : 's have'} no containers added and ${noBoxBookings === 1 ? 'is' : 'are'} not counted.` : ''}</p>
      </BkCard>

      <BkCard>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {chips.map((c) => <button key={c} onClick={() => setChip(c)} className={`rounded-full border px-3 py-1 text-[13px] ${c === 'all' ? (chip === c ? 'border-brand bg-brand/10 font-semibold text-brand' : 'border-line') : `${PASTEL[c].chip} ${TONE[c]} ${chip === c ? 'font-semibold shadow-sm ring-2 ring-black/10 dark:ring-white/25' : ''}`}`}>
              {c === 'all' ? 'All' : STATUS_CHIP[c]} <span className="ml-1 text-muted">{c === 'all' ? counts.total.total : counts.total.by[c]}</span></button>)}
          </div>
          <button className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm" onClick={() => void excel()} disabled={!rows.length}><Download size={14} /> Excel</button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
          <select aria-label="POD" className="bk-input !w-auto" value={pod} onChange={(e) => setPod(e.target.value)}><option value="">POD: All</option>{opts((r) => r.pod).map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select aria-label="FPOD" className="bk-input !w-auto" value={fpod} onChange={(e) => setFpod(e.target.value)}><option value="">FPOD: All</option>{opts((r) => r.fpod).map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select aria-label="Customer" className="bk-input !w-auto" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">Customer: All</option>{opts((r) => r.customer).map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <select aria-label="Line" className="bk-input !w-auto" value={line} onChange={(e) => setLine(e.target.value)}><option value="">Line: All</option>{opts((r) => r.line).map((v) => <option key={v} value={v}>{v}</option>)}</select>
          <input aria-label="Search" className="bk-input !w-72" placeholder="Booking, container, HBL or MBL no." value={q} onChange={(e) => setQ(e.target.value)} />
          {(pod || fpod || cust || line || q) && <button className="bk-link text-[13px]" onClick={() => { setPod(''); setFpod(''); setCust(''); setLine(''); setQ('') }}>Clear</button>}
        </div>
        {!groups.length ? <p className="bk-muted mt-4 text-[13px]">Nothing matches.</p> : groups.map(([route, list]) => {
          const cols = pendColumns(list[0].fpod, list[0].same)
          return (
            <section key={route} className="mt-4">
              <h3 className="text-sm font-semibold text-heading">{route} <span className="font-normal text-muted">· {list.length} container{list.length === 1 ? '' : 's'}</span></h3>
              <div className="mt-1 overflow-x-auto">
                <table className="bk-table min-w-[64rem]">
                  <thead><tr><th>Booking no.</th><th>Container</th><th>Customer · line</th><th>Status</th><th>Days</th>{cols.map((c) => <th key={c.label}>{c.label}</th>)}</tr></thead>
                  <tbody>{list.map((r) => (
                    <tr key={r.containerId} className="cursor-pointer hover:bg-surface-2/60" tabIndex={0} aria-label={`Open ${r.ref} on MNR`}
                      onClick={() => navigate(`/mnr-tracking/${r.ffId}`, { state: { back: '/mnr-tracking?tab=Pendency' } })} onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/mnr-tracking/${r.ffId}`, { state: { back: '/mnr-tracking?tab=Pendency' } }) }}>
                      <td className="font-semibold text-brand">{r.ref}</td>
                      <td><span className="bk-mono">{shownNo(r.containerNo) ?? 'No number yet'}</span> <span className="bk-caption">{r.sizeType}</span></td>
                      <td><div>{r.customer}</div><div className="bk-caption">{r.line}</div></td>
                      <td><span className={`inline-block rounded-full px-2 py-0.5 ${PASTEL[r.status].pill} ${TONE[r.status]}`}>{r.statusText}</span>{r.status === 'arrive' && r.eta && <div className="bk-caption">ETA {bkDate(r.eta, true)}</div>}</td>
                      <td className={r.status === 'podonly' && (r.days ?? 0) > 3 ? 'font-semibold text-amber-700' : ''}>{r.days ?? '–'}</td>
                      {r.dates.map((x) => <td key={x.label} className={`bk-mono ${x.value && x.value.slice(0, 10) > on ? 'text-muted' : ''}`} title={x.value && x.value.slice(0, 10) > on ? 'After the as-on date: not counted yet' : undefined}>{x.value ? bkDate(x.value, true) : '–'}</td>)}
                    </tr>))}</tbody>
                </table>
              </div>
            </section>
          )
        })}
        {msg && <p className="bk-caption mt-2" role="status">{msg}</p>}
        <p className="bk-caption mt-3">One row per container, longest waiting first. Days: days since the date that put the container where it is, as on {bkDate(on)}. Open a row to set its dates on the booking's MNR page. Showing {rows.length} of {scoped.length}.</p>
      </BkCard>
    </div>
  )
}
