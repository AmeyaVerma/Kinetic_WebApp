import { useBackState } from '../../lib/backState'
import { placeWord } from '../../lib/finalPlace'
import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download } from 'lucide-react'
import type { MnrBox } from '../../lib/rksMnr'
import { PEND_STATUSES, STATUS_CHIP, pendColumns, pendMatches, pendencyCounts, pendencyRows, samePlace, type PendRow, type PendStatus } from '../../lib/rksPendency'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { shownNo } from '../../lib/containerSlots'
import { DateInput } from '../ui/DateInput'
import { bkDate } from './ui'
import { MnrButton, MnrChip, MnrEmpty, MnrFilterBar, MnrPanel, MnrSearch, MnrSelect, MnrTable, MnrToolbar } from './mnrUi'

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

/** 22 Dec (Siddharth, the simple view): only the routes going on to an ICD, and the rows do not open the booking. Same rows and rules. */
const ICD_CHIP: Record<PendStatus, string> = { arrive: 'Yet to arrive', podonly: 'At port, not yet at ICD', atfinal: 'At ICD, not out', out: 'Out, empty not back', back: 'Empty returned' }

export function MnrPendencyReport({ boxes, today, companyName, logo, fpodReady, picker, icdOnly = false }: { icdOnly?: boolean; boxes: MnrBox[]; today: string; companyName: string; logo: string | null | undefined; fpodReady: boolean; /** the report pick, shown first in this report's toolbar */ picker?: ReactNode }) {
  const navigate = useNavigate()
  const [asOn, setAsOn] = useState(today)
  const [chip, setChip] = useBackState<Chip>('mnr-pendency-report.chip', 'podonly')
  const [pod, setPod] = useBackState('mnr-pendency-report.pod', ''); const [fpod, setFpod] = useBackState('mnr-pendency-report.fpod', ''); const [cust, setCust] = useBackState('mnr-pendency-report.cust', ''); const [line, setLine] = useBackState('mnr-pendency-report.line', ''); const [q, setQ] = useBackState('mnr-pendency-report.q', '')
  const [msg, setMsg] = useState('')
  const on = asOn || today
  const openRow = (id: string) => navigate(`/mnr-tracking/${id}`, { state: { back: '/mnr-tracking?tab=Pendency' } })

  const all = useMemo(() => pendencyRows(boxes, on).filter((r) => !icdOnly || !r.same), [boxes, on, icdOnly])
  const place = placeWord(all.map((r) => (r.same ? null : r.fpod))) // a final port such as Hazira is not called an ICD
  const chipName = icdOnly && place === 'ICD' ? ICD_CHIP : STATUS_CHIP, report = place === 'ICD' ? 'ICD' : 'ICD and port'
  const noBoxBookings = useMemo(() => new Set(boxes.filter((b) => b.booking_type === 'Import' && !b.container_id && !(icdOnly && samePlace(b.pod, b.fpod, b.pod_port_id, b.fpod_port_id))).map((b) => b.ff_id)).size, [boxes, icdOnly])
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
    const filt = [chip === 'all' ? 'All statuses' : chipName[chip], pod && `POD ${pod}`, fpod && `FPOD ${fpod}`, cust, line, q && `Search ${q}`].filter(Boolean).join(' · ')
    setMsg(await downloadXlsx({ title: icdOnly ? `${report} pendency` : 'MNR pendency', ...sheetBrand(companyName, logo), heading: [icdOnly ? `${report} pendency report` : 'MNR pendency report', `As on ${bkDate(on)}`, filt], noGroups: true,
      cols: cols.map((label) => ({ label, group: 'MNR' })), rows: list }, `${icdOnly ? 'ICD' : 'MNR'}_pendency_${on}.xlsx`))
  }

  const chips: Chip[] = ['podonly', 'arrive', 'atfinal', 'out', 'back', 'all']
  const anyFilter = !!(pod || fpod || cust || line || q)
  return (
    <div className="space-y-5" data-testid="mnr-pendency">
      <MnrToolbar left={picker}
        right={<>
          <label className="flex h-9 items-center gap-2 text-[12.5px] text-text-muted">As on <DateInput aria-label="As on" value={asOn} onChange={(v) => setAsOn(v || today)} className="w-36" /></label>
          <MnrButton onClick={() => void excel()} disabled={!rows.length}><Download size={15} aria-hidden="true" /> Excel</MnrButton>
        </>} />
      {!fpodReady && <p className="bk-note bk-note-warn">The final-place in and out dates (for example ICD TUMB in and out) start once the database update SQL 1612 is run. Until then every container going on to a final place shows as still at its port.</p>}

      <MnrPanel
        top={<div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[14px] font-semibold text-text">Counts as on {bkDate(on)}</h3>
          <span className="text-[12px] text-text-muted">Click a count to list those containers</span>
        </div>}
        footer={<p className="text-[11.5px] leading-relaxed text-text-muted">{chipName.podonly}: the container has a Port in date {icdOnly ? `but no in date at the ${place}.` : "but no in date at the booking's final place (only for bookings whose final place is not the port)."} Yet to arrive: no Port in date yet. A date after the as-on date does not count yet. Imports only.{noBoxBookings ? ` ${noBoxBookings} import booking${noBoxBookings === 1 ? ' has' : 's have'} no containers added and ${noBoxBookings === 1 ? 'is' : 'are'} not counted.` : ''}</p>}>
        {/* 22 Dec, the simple view on a phone: one block per route with its counts to press, not a table that scrolls sideways */}
        {icdOnly && (
          <ul className="divide-y divide-border md:hidden" data-testid="pend-phone-routes">
            {counts.routes.map((c) => (
              <li key={c.route} className="px-4 py-3">
                <p className="flex items-baseline justify-between gap-3 text-[13.5px] font-semibold text-text"><span className="min-w-0">{c.route}</span><span className="shrink-0 text-[12px] font-normal text-text-muted">{c.total} container{c.total === 1 ? '' : 's'}</span></p>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {PEND_STATUSES.filter((s) => c.by[s] > 0).map((s) => (
                    <button key={s} type="button" className={`flex min-h-[34px] items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-left text-[12px] leading-tight ${PASTEL[s].cell} ${TONE[s]}`} onClick={() => { setChip(s); setPod(c.pod); setFpod(c.fpod) }}>
                      <span>{chipName[s]}</span><b className="tabular-nums">{c.by[s]}</b></button>
                  ))}
                </div>
              </li>
            ))}
            {!counts.routes.length && <li><MnrEmpty title="No import containers match" /></li>}
          </ul>
        )}
        <div className={icdOnly ? 'max-md:hidden' : undefined}><MnrTable minWidth="52rem">
          <thead><tr><th>Route (from the bookings)</th><th className="text-right">Containers</th>{PEND_STATUSES.map((s) => <th key={s} className={`text-right ${PASTEL[s].head} ${TONE[s]}`}>{chipName[s]}</th>)}</tr></thead>
          <tbody>
            {counts.routes.map((c) => (
              <tr key={c.route}>
                <td className="font-semibold text-text">{c.route}</td><td className="text-right tabular-nums">{c.total}</td>
                {PEND_STATUSES.map((s) => <td key={s} className={`text-right tabular-nums ${PASTEL[s].cell} ${c.by[s] ? `font-semibold ${TONE[s]}` : 'text-muted'}`}>
                  {c.same && s === 'podonly' ? '–' : <button className="rounded px-1.5 py-0.5 underline-offset-2 hover:bg-black/5 hover:underline dark:hover:bg-white/10" onClick={() => { setChip(s); setPod(c.pod); setFpod(c.fpod) }}>{c.by[s]}</button>}</td>)}
              </tr>
            ))}
            {counts.routes.length > 1 && (
              <tr className="mnr-sub"><td className="text-text">All routes</td><td className="text-right tabular-nums">{counts.total.total}</td>
                {PEND_STATUSES.map((s) => <td key={s} className={`text-right tabular-nums ${PASTEL[s].head} ${TONE[s]}`}><span className="px-1.5">{counts.total.by[s]}</span></td>)}</tr>
            )}
            {!counts.routes.length && <tr><td colSpan={7}><MnrEmpty title="No import containers match" /></td></tr>}
          </tbody>
        </MnrTable></div>
      </MnrPanel>

      <MnrPanel
        top={<>
          <div className={`flex flex-wrap gap-2 ${icdOnly ? 'max-md:-mx-5 max-md:flex-nowrap max-md:overflow-x-auto max-md:px-5 max-md:py-1 max-md:[&>button]:shrink-0' : ''}`} role="group" aria-label="Status">
            {chips.map((c) => <MnrChip key={c} on={chip === c} onClick={() => setChip(c)} label={c === 'all' ? 'All' : chipName[c]} count={c === 'all' ? counts.total.total : counts.total.by[c]}
              tint={c === 'all' ? undefined : PASTEL[c].chip} toneText={c === 'all' ? undefined : TONE[c]} />)}
          </div>
          <div className={icdOnly ? 'max-md:[&>div]:grid max-md:[&>div]:grid-cols-2 max-md:[&_label]:w-full max-md:[&_label]:!h-11 max-md:[&_select]:w-full max-md:[&_label]:!border-0 max-md:[&_label]:!bg-transparent max-md:[&_label]:!pl-0 max-md:[&_label]:gap-2 max-md:[&_label>span]:w-[3.6rem] max-md:[&>div>div]:col-span-2 max-md:[&>div>div]:ml-0' : undefined}><MnrFilterBar clear={anyFilter ? () => { setPod(''); setFpod(''); setCust(''); setLine(''); setQ('') } : undefined}
            search={<MnrSearch className="w-full sm:w-80" placeholder="Booking, container, HBL or MBL no." value={q} onChange={setQ} />}>
            <MnrSelect label="POD" value={pod} onChange={(e) => setPod(e.target.value)}><option value="">All</option>{opts((r) => r.pod).map((v) => <option key={v} value={v}>{v}</option>)}</MnrSelect>
            <MnrSelect label="FPOD" value={fpod} onChange={(e) => setFpod(e.target.value)}><option value="">All</option>{opts((r) => r.fpod).map((v) => <option key={v} value={v}>{v}</option>)}</MnrSelect>
            <MnrSelect label="Customer" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">All</option>{opts((r) => r.customer).map((v) => <option key={v} value={v}>{v}</option>)}</MnrSelect>
            <MnrSelect label="Line" value={line} onChange={(e) => setLine(e.target.value)}><option value="">All</option>{opts((r) => r.line).map((v) => <option key={v} value={v}>{v}</option>)}</MnrSelect>
          </MnrFilterBar></div>
        </>}
        footer={<p className="text-[11.5px] text-text-muted" role="status">{msg ? `${msg} · ` : ''}Showing {rows.length} of {scoped.length} · one row per container, longest waiting first. Days: days since the date that put the container where it is, as on {bkDate(on)}.{icdOnly ? '' : " Open a row to set its dates on the booking's MNR page."}</p>}>
        {!groups.length ? <MnrEmpty title="No containers match" hint={anyFilter || chip !== 'all' ? 'Try another status, or clear the filters and search.' : undefined} /> : groups.map(([route, list], gi) => {
          const cols = pendColumns(list[0].fpod, list[0].same)
          return (
            <section key={route} className={gi ? 'border-t border-border' : ''}>
              <h3 className="flex items-baseline gap-2 px-5 pb-2 pt-4 text-[13px] font-semibold text-text">{route} <span className="text-[12px] font-normal text-text-muted">{list.length} container{list.length === 1 ? '' : 's'}</span></h3>
              {icdOnly && (
                <ul className="space-y-2 px-4 pb-4 md:hidden" data-testid="pend-phone-rows">
                  {list.map((r) => (
                    <li key={r.containerId} className="rounded-lg border border-border px-3 py-2.5">
                      <p className="flex items-baseline justify-between gap-2"><span className="bk-mono text-[13.5px] font-semibold text-text">{shownNo(r.containerNo) ?? 'No number yet'} <span className="text-[12px] font-normal text-text-muted">{r.sizeType}</span></span>
                        {r.days !== null && <span className={`shrink-0 text-[12.5px] font-semibold tabular-nums ${TONE[r.status]}`}>{r.days} day{r.days === 1 ? '' : 's'}</span>}</p>
                      <p className="truncate text-[13px] text-text">{r.customer} <span className="text-text-muted">· {r.line}</span></p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-text-muted"><span className="font-medium text-text">{r.ref}</span><span className={`rounded-full px-2 py-0.5 text-[11.5px] font-medium ${PASTEL[r.status].pill} ${TONE[r.status]}`}>{chipName[r.status]}</span></p>
                      {/* only the dates already set; a date after the as-on day is not counted, as in the table */}
                      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border pt-2 text-[12px]">
                        {[...(r.status === 'arrive' && r.eta ? [{ label: 'ETA', value: r.eta }] : []), ...r.dates.filter((x) => x.value)].map((x) => (
                          <div key={x.label} className="min-w-0"><dt className="truncate text-[11px] text-text-muted">{x.label}</dt><dd className={`tabular-nums ${x.label !== 'ETA' && x.value!.slice(0, 10) > on ? 'text-text-muted' : 'text-text'}`}>{bkDate(x.value!, true)}</dd></div>))}
                      </dl>
                    </li>
                  ))}
                </ul>
              )}
              <div className={icdOnly ? 'max-md:hidden' : undefined}><MnrTable minWidth="66rem">
                <thead><tr><th>Booking no.</th><th>Container</th><th>Customer · line</th><th>Status</th><th className="text-right">Days</th>{cols.map((c) => <th key={c.label}>{c.label}</th>)}</tr></thead>
                <tbody>{list.map((r) => (
                  <tr key={r.containerId} {...(icdOnly ? {} : { className: 'cursor-pointer', tabIndex: 0, 'aria-label': `Open ${r.ref} on MNR`, onClick: () => openRow(r.ffId), onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter') openRow(r.ffId) } })}>
                    <td><span className={`font-semibold ${icdOnly ? 'text-text' : 'text-accent'}`}>{r.ref}</span></td>
                    <td><div className="bk-mono">{shownNo(r.containerNo) ?? 'No number yet'}</div><div className="bk-caption">{r.sizeType}</div></td>
                    <td><div className="font-medium text-text">{r.customer}</div><div className="bk-caption">{r.line}</div></td>
                    <td><span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${PASTEL[r.status].pill} ${TONE[r.status]}`}>{r.statusText}</span>{r.status === 'arrive' && r.eta && <div className="bk-caption mt-0.5">ETA {bkDate(r.eta, true)}</div>}</td>
                    <td className={`text-right tabular-nums ${r.status === 'podonly' && (r.days ?? 0) > 3 ? 'font-semibold text-amber-700 dark:text-amber-300' : ''}`}>{r.days ?? '–'}</td>
                    {r.dates.map((x) => <td key={x.label} className={`bk-mono ${x.value && x.value.slice(0, 10) > on ? 'text-muted' : ''}`} title={x.value && x.value.slice(0, 10) > on ? 'After the as-on date: not counted yet' : undefined}>{x.value ? bkDate(x.value, true) : <span className="text-text-muted">–</span>}</td>)}
                  </tr>))}</tbody>
              </MnrTable></div>
            </section>
          )
        })}
      </MnrPanel>
    </div>
  )
}
