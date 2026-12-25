import type { ReactNode } from 'react'
import { MetricCard } from '../../ui/MetricCard'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtNum, nBookings } from './opsReportData'
import { motionOn } from '../../../lib/motionKit'
import { reducedMotion } from '../../ui/motion'

/** RKS animation 54: chart bars and lines draw in 500 ms, easing out. Other companies keep recharts' default; reduce motion turns it off. */
export function chartAnim(): { animationDuration?: number; animationEasing?: 'ease-out'; isAnimationActive?: boolean } {
  if (typeof document !== 'undefined' && reducedMotion()) return { isAnimationActive: false }
  return motionOn() ? { animationDuration: 500, animationEasing: 'ease-out' } : {}
}

/**
 * Charts for the operations reports. Colours come only from the --viz-* tokens (light and dark each have their own steps), in a
 * fixed order: Import is always slot 1, Export slot 2. Text uses the text tokens, never a series colour. One axis per chart.
 */
export const VIZ = ['var(--viz-1)', 'var(--viz-2)', 'var(--viz-3)', 'var(--viz-4)', 'var(--viz-5)', 'var(--viz-6)', 'var(--viz-7)', 'var(--viz-8)']
export const IMPORT_COLOR = VIZ[0]
export const EXPORT_COLOR = VIZ[1]

const tick = { fill: 'var(--text-muted)', fontSize: 12 }
const tipStyle = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 6, fontSize: 12, color: 'var(--text)' }
const tipLabel = { color: 'var(--text)', fontWeight: 600 }
const tipItem = { color: 'var(--text-2)' }
const legendFmt = (v: string) => <span style={{ color: 'var(--text-2)', fontSize: 12 }}>{v}</span>

export interface Series { key: string; label: string; color: string }

/** Test fix 20 Dec: the value axis was a fixed 60 px pulled 12 px left, so money axes (₹1,00,00,000) lost their first digits
 *  ("00,000" on Finance > Overview). The axis is now as wide as its longest label, about 7.5 px a character at 12 px. */
function axisWidth(data: object[], series: Series[], stacked: boolean): number {
  let max = 0
  for (const row of data as Record<string, unknown>[]) {
    const vals = series.map((s) => Number(row[s.key]) || 0)
    const v = stacked ? vals.reduce((a, b) => a + Math.max(0, b), 0) : Math.max(0, ...vals)
    if (v > max) max = v
  }
  // the top tick can round up past the largest value, so allow one more digit group
  return Math.max(32, Math.ceil(fmtNum(Math.round(max * 1.25)).length * 7.5) + 10)
}

/** A titled panel that holds one chart or table. */
export function Panel({ title, note, right, children, className = '' }: { title: ReactNode; note?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-card border border-border bg-surface ${className}`}>
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
        <h3 className="text-[13px] font-semibold text-text">{title}</h3>
        {right && <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>}
      </header>
      <div className="p-3">{children}</div>
      {note && <p className="border-t border-border px-4 py-2 text-[11px] text-text-muted">{note}</p>}
    </section>
  )
}

/** Bars per category (usually months). Two or more series sit side by side, or stack when `stacked`. */
export function Bars({ data, x, series, height = 260, stacked = false }: { data: object[]; x: string; series: Series[]; height?: number; stacked?: boolean }) {
  if (!data.length) return <p className="px-2 py-10 text-center text-[12px] text-text-muted">Nothing to chart for this choice.</p>
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
          <XAxis dataKey={x} tick={tick} tickLine={false} axisLine={{ stroke: 'var(--border)' }} interval="equidistantPreserveStart" minTickGap={6} />
          <YAxis tick={tick} tickLine={false} axisLine={false} allowDecimals={false} width={axisWidth(data, series, stacked)} tickFormatter={(v: number) => fmtNum(v)} />
          <Tooltip cursor={{ fill: 'var(--surface-head)' }} contentStyle={tipStyle} labelStyle={tipLabel} itemStyle={tipItem} formatter={(v) => fmtNum(Number(v))} />
          {series.length > 1 && <Legend iconType="square" iconSize={10} formatter={legendFmt} />}
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} stackId={stacked ? 'a' : undefined}
              radius={stacked ? (i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]) : [4, 4, 0, 0]} maxBarSize={36}
              stroke={stacked ? 'var(--surface)' : undefined} strokeWidth={stacked ? 1 : 0} {...chartAnim()} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Trend lines over months. */
export function Trend({ data, x, series, height = 240 }: { data: object[]; x: string; series: Series[]; height?: number }) {
  if (!data.length) return <p className="px-2 py-10 text-center text-[12px] text-text-muted">Nothing to chart for this choice.</p>
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
          <XAxis dataKey={x} tick={tick} tickLine={false} axisLine={{ stroke: 'var(--border)' }} interval="equidistantPreserveStart" minTickGap={6} />
          <YAxis tick={tick} tickLine={false} axisLine={false} allowDecimals={false} width={axisWidth(data, series, false)} tickFormatter={(v: number) => fmtNum(v)} />
          <Tooltip cursor={{ stroke: 'var(--border)' }} contentStyle={tipStyle} labelStyle={tipLabel} itemStyle={tipItem} formatter={(v) => fmtNum(Number(v))} />
          {series.length > 1 && <Legend iconType="plainline" iconSize={14} formatter={legendFmt} />}
          {series.map((s) => (
            <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={{ r: 3, strokeWidth: 2, fill: 'var(--surface)' }} activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }} {...chartAnim()} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

/** A ranked list with a thin bar per line: the quickest read for "top N". The value text stays in text colours. */
export function RankBars({ items, color = VIZ[0], unit = 'TEU', limit = 10, onPick }: { items: { label: string; value: number; sub?: string }[]; color?: string; unit?: string; limit?: number; onPick?: (label: string) => void }) {
  const top = items.slice(0, limit)
  const max = Math.max(1, ...top.map((i) => i.value))
  if (!top.length) return <p className="px-2 py-8 text-center text-[12px] text-text-muted">Nothing to show for this choice.</p>
  return (
    <ol className="space-y-2">
      {top.map((it, i) => (
        <li key={it.label} className="keep-grid grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-2 text-[12px]">
          <span className="text-right font-mono text-[11px] text-text-muted">{i + 1}</span>
          <div className="min-w-0">
            {onPick
              ? <button type="button" onClick={() => onPick(it.label)} className="block max-w-full truncate text-left text-text hover:underline" title={it.label}>{it.label}</button>
              : <span className="block max-w-full truncate text-text" title={it.label}>{it.label}</span>}
            <div className="mt-1 h-2 rounded bg-surface-head"><div className="m-scale-x h-2 rounded" style={{ width: `${Math.max(2, (it.value / max) * 100)}%`, background: color, animationDelay: `${i * 30}ms` }} /></div>
          </div>
          <span className="whitespace-nowrap text-right font-mono text-text">{fmtNum(it.value)} <span className="text-[10px] text-text-muted">{unit}</span>{it.sub && <span className="block text-[10px] text-text-muted">{it.sub}</span>}</span>
        </li>
      ))}
    </ol>
  )
}

/** A headline number tile. Card review (20 Dec): drawn by MetricCard, the one card style; onClick opens the bookings it counts. */
export function Tile({ label, value, sub, color = VIZ[0], onClick }: { label: string; value: string | number; sub?: ReactNode; color?: string; onClick?: () => void }) {
  return <MetricCard label={label} value={typeof value === 'number' ? fmtNum(value) : value} sub={sub} color={color} onOpen={onClick} title={onClick ? 'Open these bookings' : undefined} />
}

/** Cards for the top customers: rank, name, TEU, bookings and the import/export split as a small two-colour bar. */
export function TopCards({ items, onPick, totalTeu }: { items: { label: string; teu: number; bookings: number; importTeu: number; exportTeu: number }[]; onPick?: (label: string) => void; totalTeu?: number }) {
  if (!items.length) return null
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {items.map((c, i) => {
        const total = Math.max(1, c.importTeu + c.exportTeu)
        return (
          <button key={c.label} type="button" onClick={() => onPick?.(c.label)} className="rounded-card border border-border bg-surface p-3 text-left hover:bg-surface-head" title={c.label}>
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white" style={{ background: VIZ[i % VIZ.length] }}>{i + 1}</span>
              <span className="truncate text-[12px] font-semibold text-text">{c.label}</span>
            </div>
            <div className="mt-2 font-mono text-[20px] font-semibold text-text">{fmtNum(c.teu)} <span className="text-[11px] font-normal text-text-muted">TEU</span></div>
            <div className="text-[11px] text-text-2">{nBookings(c.bookings)}{totalTeu ? ` · ${Math.round((c.teu / totalTeu) * 1000) / 10}% of TEU` : ''}</div>
            <div className="mt-2 flex h-1.5 gap-[2px] overflow-hidden rounded">
              {c.importTeu > 0 && <div style={{ width: `${(c.importTeu / total) * 100}%`, background: IMPORT_COLOR }} title={`Import ${fmtNum(c.importTeu)} TEU`} />}
              {c.exportTeu > 0 && <div style={{ width: `${(c.exportTeu / total) * 100}%`, background: EXPORT_COLOR }} title={`Export ${fmtNum(c.exportTeu)} TEU`} />}
            </div>
          </button>
        )
      })}
    </div>
  )
}
