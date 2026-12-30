import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { Card } from '../../components/ui/Card'
import { CsvButton } from '../../components/ui/CsvButton'
import { fmtDate } from '../../lib/dates'
import { NotSwitchedOn } from './KlState'
import { klRpc } from './klRelease'
import { oneGroup, sizeWord } from './klBalance'
import { rowKeys } from '../../lib/tabArrows'
import '../../styles/kinetic-forecast.css'

/**
 * Box availability forecast (Kinetic, SQL 2490, Siddharth 21 Dec). Admin only, on the Box balance page.
 * Per port and size: boxes available today, what comes in and goes out day by day, and the balance on day 7 and day 14.
 * Comes in: empties returned, boxes on a vessel or full at the POD (POD ETA + turnaround days), empty moves arriving,
 * leases out ending. Goes out: NVOCC bookings not yet shipped and not fully picked up (POL, ETD), planned empty moves,
 * leases in ending. Items with no date are counted apart so nothing is hidden.
 */
export interface ForecastDay { d: string; in: number; out: number; bal: number }
export interface ForecastRow {
  port: string; size_group: string; available: number; under_repair: number
  in_7: number; out_7: number; bal_7: number; in_14: number; out_14: number; bal_14: number
  lowest: number; short_on: string | null; no_date_in: number; no_date_out: number; days: ForecastDay[]
}

const TH = 'px-3 py-2.5 text-left text-fs-caption font-medium uppercase tracking-wide text-text-muted'
const TD = 'px-3 py-2.5 text-fs-body text-text'
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`)
const balTone = (n: number) => (n < 0 ? 'text-chip-hold-fg' : n === 0 ? 'text-chip-customs-fg' : 'text-chip-delivered-fg')

/** Adds the size rows of one port into one row (day by day too), for the "All sizes" view. */
export function mergeBySize(rows: ForecastRow[], size: string): ForecastRow[] {
  const m = new Map<string, ForecastRow>()
  for (const r of rows.filter((x) => size === 'all' || x.size_group === size)) {
    const o = m.get(r.port)
    if (!o) { m.set(r.port, { ...r, size_group: size, days: (r.days ?? []).map((d) => ({ ...d })) }); continue }
    o.available += r.available; o.under_repair += r.under_repair
    o.in_7 += r.in_7; o.out_7 += r.out_7; o.bal_7 += r.bal_7; o.in_14 += r.in_14; o.out_14 += r.out_14; o.bal_14 += r.bal_14
    o.no_date_in += r.no_date_in; o.no_date_out += r.no_date_out
    for (const d of r.days ?? []) {
      const t = o.days.find((x) => x.d === d.d)
      if (t) { t.in += d.in; t.out += d.out; t.bal += d.bal } else o.days.push({ ...d })
    }
    // a port is short in "All sizes" only where one size is short: a spare 20' does not cover a short 40' reefer
    o.lowest = Math.min(o.lowest, r.lowest)
    o.short_on = [o.short_on, r.short_on].filter(Boolean).sort()[0] ?? null
  }
  return [...m.values()].sort((a, b) => (a.short_on ? 0 : 1) - (b.short_on ? 0 : 1) || (a.short_on ?? '').localeCompare(b.short_on ?? '') || a.bal_14 - b.bal_14 || a.port.localeCompare(b.port))
}

/** One row for one kind of box at a port, however its type was typed; the lowest day and the day it runs short are read again from the days added up. */
export function joinForecast(rows: ForecastRow[]): ForecastRow[] {
  const by = new Map<string, ForecastRow[]>()
  for (const x of rows) { const r = { ...x, size_group: oneGroup(x.size_group), days: x.days ?? [] }, k = `${r.port}|${r.size_group}`; by.set(k, [...(by.get(k) ?? []), r]) }
  return [...by.values()].map((l) => {
    if (l.length === 1) return l[0]
    const o = mergeBySize(l, l[0].size_group)[0], bals = o.days.map((d) => d.bal)
    return bals.length ? { ...o, lowest: Math.min(...bals), short_on: [...o.days].sort((a, b) => a.d.localeCompare(b.d)).find((d) => d.bal < 0)?.d ?? null } : o
  })
}

export function BoxForecast() {
  const [rows, setRows] = useState<ForecastRow[] | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [turn, setTurn] = useState(5)
  const [size, setSize] = useState('all')
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async (t: number) => {
    const r = await klRpc('kl_box_forecast', { p_turnaround: t })
    setMissing(r.missing); setError(r.missing ? null : r.error)
    setRows(joinForecast((r.data as ForecastRow[] | null) ?? []))
  }, [])
  useEffect(() => { void load(turn) }, [load, turn])

  const sizes = useMemo(() => [...new Set((rows ?? []).map((r) => r.size_group))].sort(), [rows])
  const view = useMemo(() => mergeBySize(rows ?? [], size), [rows, size])
  const short7 = view.filter((r) => r.short_on && r.days.findIndex((d) => d.d === r.short_on) <= 7).length
  const short14 = view.filter((r) => r.short_on).length
  const undated = view.reduce((n, r) => n + r.no_date_in + r.no_date_out, 0)

  if (missing) return <NotSwitchedOn what="Box forecast" file="2490_kl_box_forecast.sql" />

  const csv = view.map((r) => ({
    Port: r.port, Size: size === 'all' ? 'All' : sizeWord(size), 'Available now': r.available, 'Under repair': r.under_repair,
    'In, 7 days': r.in_7, 'Out, 7 days': r.out_7, 'Day 7': r.bal_7, 'In, 14 days': r.in_14, 'Out, 14 days': r.out_14, 'Day 14': r.bal_14,
    'Short from': r.short_on ? fmtDate(r.short_on) : '', 'Coming in, no date': r.no_date_in, 'Going out, no date': r.no_date_out,
  }))

  return (
    <div className="space-y-4" data-testid="kl-box-forecast">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="px-5 py-4"><p className="text-fs-caption text-text-muted">Ports short in 7 days</p><p className={`mt-1 font-mono text-2xl font-semibold ${short7 ? 'text-chip-hold-fg' : 'text-text'}`}>{rows ? short7 : '…'}</p></Card>
        <Card className="px-5 py-4"><p className="text-fs-caption text-text-muted">Ports short in 14 days</p><p className={`mt-1 font-mono text-2xl font-semibold ${short14 ? 'text-chip-hold-fg' : 'text-text'}`}>{rows ? short14 : '…'}</p></Card>
        <Card className="px-5 py-4"><p className="text-fs-caption text-text-muted">Boxes with no date</p><p className={`mt-1 font-mono text-2xl font-semibold ${undated ? 'text-chip-customs-fg' : 'text-text'}`}>{rows ? undated : '…'}</p>
          <p className="text-fs-caption text-text-muted">Bookings or voyages with no ETA or ETD</p></Card>
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Box size">
            {['all', ...sizes].map((s) => (
              <button key={s} onClick={() => setSize(s)} aria-pressed={size === s}
                className={`rounded-btn border px-2.5 py-1 text-fs-caption font-medium ${size === s ? 'border-accent bg-accent-tint text-accent' : 'border-border text-text-2 hover:bg-surface-head'}`}>{s === 'all' ? 'All sizes' : sizeWord(s)}</button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-fs-caption text-text-2">Empty back after POD arrival
              <select value={turn} onChange={(e) => setTurn(Number(e.target.value))} className="rounded-input border border-border bg-surface px-2 py-1 text-fs-caption text-text" aria-label="Turnaround days">
                {[0, 3, 5, 7, 10, 14].map((n) => <option key={n} value={n}>{n} days</option>)}
              </select>
            </label>
            <CsvButton filename="box-forecast" rows={csv} />
          </div>
        </div>
        {error && <p className="px-4 pb-3 text-fs-body text-chip-hold-fg">{error}</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead>
              <tr className="border-y border-border bg-surface-head">
                <th className={TH}>Port</th><th className={`${TH} text-right`}>Available now</th>
                <th className={`${TH} text-right`}>In · Out (7 days)</th><th className={`${TH} text-right`}>Day 7</th>
                <th className={`${TH} text-right`}>In · Out (14 days)</th><th className={`${TH} text-right`}>Day 14</th>
                <th className={TH}>Short from</th><th className={TH}>Not counted</th>
              </tr>
            </thead>
            <tbody>
              {rows === null && <tr><td colSpan={8} className="px-5 py-8 text-center text-fs-body text-text-muted">Loading…</td></tr>}
              {view.map((r) => (
                <Fragment key={r.port}>
                  <tr onClick={() => setOpen(open === r.port ? null : r.port)} {...rowKeys(() => setOpen(open === r.port ? null : r.port))} aria-expanded={open === r.port}
                    className={`cursor-pointer border-b border-border last:border-0 hover:bg-accent-tint ${open === r.port ? 'bg-accent-tint' : ''}`}>
                    <td className={TD}><span className="mr-1.5 inline-block w-3 text-text-muted">{open === r.port ? '▾' : '▸'}</span>{r.port}</td>
                    <td className={`${TD} text-right font-mono`}>{r.available}</td>
                    <td className={`${TD} text-right font-mono text-text-2`}>+{r.in_7} · −{r.out_7}</td>
                    <td className={`${TD} text-right font-mono font-semibold ${balTone(r.bal_7)}`}>{r.bal_7}</td>
                    <td className={`${TD} text-right font-mono text-text-2`}>+{r.in_14} · −{r.out_14}</td>
                    <td className={`${TD} text-right font-mono font-semibold ${balTone(r.bal_14)}`}>{r.bal_14}</td>
                    <td className={TD}>{r.short_on ? <span className="font-medium text-chip-hold-fg">{fmtDate(r.short_on)}</span> : <span className="text-text-muted">Enough</span>}</td>
                    <td className={`${TD} text-fs-caption text-text-2`}>
                      {[r.under_repair ? `${r.under_repair} under repair` : '', r.no_date_in ? `${r.no_date_in} coming in, no date` : '', r.no_date_out ? `${r.no_date_out} going out, no date` : ''].filter(Boolean).join(' · ') || <span className="text-text-muted">—</span>}
                    </td>
                  </tr>
                  {open === r.port && <tr className="border-b border-border bg-surface-head/40"><td colSpan={8} className="px-4 py-3"><DayStrip days={r.days} /></td></tr>}
                </Fragment>
              ))}
              {rows !== null && view.length === 0 && <tr><td colSpan={8} className="px-5 py-8 text-center text-fs-body text-text-muted">No boxes or bookings to forecast.</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">
          Day 7 and Day 14 = available now + boxes coming in − boxes going out up to that day. Coming in: empties returned, boxes on a vessel or full at the POD
          (POD ETA + the turnaround above), empty moves arriving, leases out ending. Going out: NVOCC bookings not yet shipped (POL, ETD, boxes not yet picked up),
          planned empty moves, leases in ending. Damaged boxes are not counted as available. Open a port to see it day by day.
        </p>
      </Card>
    </div>
  )
}

/** 15 small day cells (today + 14): the balance at the end of that day, with what came in and went out. */
function DayStrip({ days }: { days: ForecastDay[] }) {
  const max = Math.max(1, ...days.map((d) => Math.abs(d.bal)))
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[840px] grid-cols-[repeat(15,minmax(0,1fr))] gap-1.5">
        {days.map((d, i) => (
          <div key={d.d} title={`${fmtDate(d.d)}: +${d.in} in, −${d.out} out, ${d.bal} at day end`}
            className={`kl-forecast-day flex flex-col items-center rounded-input border px-1 py-1.5 ${d.bal < 0 ? 'border-chip-hold-fg/40 bg-chip-hold-bg' : 'border-border bg-surface'} ${i === 7 || i === 14 ? 'ring-1 ring-accent/50' : ''}`}
            style={{ animationDelay: `${i * 25}ms` }}>
            <span className="text-[10px] uppercase tracking-wide text-text-muted">{i === 0 ? 'Today' : `Day ${i}`}</span>
            <div className="my-1 flex h-10 w-full items-end justify-center">
              <div className={`w-3 rounded-sm ${d.bal < 0 ? 'bg-chip-hold-fg' : 'bg-accent'}`} style={{ height: `${Math.max(6, (Math.abs(d.bal) / max) * 100)}%` }} />
            </div>
            <span className={`font-mono text-fs-caption font-semibold ${balTone(d.bal)}`}>{d.bal}</span>
            <span className="font-mono text-[10px] text-text-muted">{d.in || d.out ? `${d.in ? signed(d.in) : ''}${d.in && d.out ? ' ' : ''}${d.out ? `−${d.out}` : ''}` : '·'}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
