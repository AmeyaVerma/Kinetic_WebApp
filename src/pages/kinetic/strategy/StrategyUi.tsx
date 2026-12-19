import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Card, CardHeader } from '../../../components/ui/Card'
import { AdminOnlyTag } from '../../../components/ui/AdminOnlyTag'
import { useAuthStore } from '../../../store/useAuthStore'
import { loadStrategy, type StrategyLoad } from './klStrategyData'

/** Small shared pieces for the Kinetic strategy screens (19 Dec). Design tokens only, so they read in light and dark. */

const cache = new Map<string, { at: number; load: StrategyLoad }>()
/** The strategy read, kept for 5 minutes per company and role so moving between tabs does not read it again. */
export function useStrategy(admin: boolean, withDnd = true): { data: StrategyLoad | null; reload: () => void } {
  const company = useAuthStore((s) => s.activeCompanyId) ?? ''
  const key = `${company}|${admin ? 'a' : 's'}|${withDnd ? 'd' : ''}`
  const [data, setData] = useState<StrategyLoad | null>(() => cache.get(key)?.load ?? null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    const hit = cache.get(key)
    if (hit && Date.now() - hit.at < 300_000 && tick === 0) { setData(hit.load); return }
    setData(null)
    void loadStrategy({ admin, withDnd }).then((l) => { cache.set(key, { at: Date.now(), load: l }); if (live) setData(l) })
    return () => { live = false }
  }, [key, admin, withDnd, tick])
  const reload = useCallback(() => { cache.delete(key); setTick((t) => t + 1) }, [key])
  return { data, reload }
}

export function Tile({ label, value, sub, admin, to, tone }: { label: string; value: ReactNode; sub?: ReactNode; admin?: boolean; to?: string; tone?: 'warn' | 'good' }) {
  const body = (
    <div className={`h-full rounded-card border border-border bg-surface p-4 shadow-card ${to ? 'lift' : ''}`}>
      <p className="flex items-center gap-1.5 text-fs-caption font-medium uppercase tracking-wide text-text-muted">{label}{admin && <AdminOnlyTag label="Admin" />}</p>
      <p className={`mt-1 font-mono text-[22px] font-semibold ${tone === 'warn' ? 'text-chip-hold-fg' : tone === 'good' ? 'text-chip-delivered-fg' : 'text-text'}`}>{value}</p>
      {sub && <p className="mt-0.5 text-fs-caption text-text-muted">{sub}</p>}
    </div>
  )
  return to ? <Link to={to} className="block">{body}</Link> : body
}

export function Section({ title, admin, action, children, note }: { title: string; admin?: boolean; action?: ReactNode; note?: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} tag={admin ? <AdminOnlyTag /> : undefined} action={action} />
      {note && <p className="-mt-2 px-5 pb-3 text-fs-caption text-text-muted">{note}</p>}
      {children}
    </Card>
  )
}

export function Tbl({ head, rows, right = [], empty = 'Nothing to show yet.' }: { head: string[]; rows: ReactNode[][]; right?: number[]; empty?: string }) {
  if (!rows.length) return <p className="px-5 pb-5 text-fs-body text-text-muted">{empty}</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-fs-body">
        <thead className="bg-surface-head text-fs-caption uppercase tracking-wide text-text-muted">
          <tr>{head.map((h, i) => <th key={h + i} className={`px-4 py-2 font-semibold ${right.includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r, j) => <tr key={j}>{r.map((c, i) => <td key={i} className={`px-4 py-2 text-text ${right.includes(i) ? 'text-right font-mono' : ''}`}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  )
}

/** Horizontal bars for a short list of counts. */
export function Bars({ rows, unit = '' }: { rows: { label: string; n: number }[]; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.n))
  if (!rows.length) return <p className="px-5 pb-5 text-fs-body text-text-muted">Nothing to show yet.</p>
  return (
    <ul className="space-y-1.5 px-5 pb-5">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(120px,220px)_1fr_auto] items-center gap-3 text-fs-body">
          <span className="truncate text-text-2" title={r.label}>{r.label}</span>
          <span className="h-2.5 rounded-chip bg-surface-head"><span className="block h-2.5 rounded-chip bg-accent" style={{ width: `${(r.n / max) * 100}%` }} /></span>
          <span className="font-mono text-text">{r.n}{unit}</span>
        </li>
      ))}
    </ul>
  )
}

export const dash = (v: number | null | undefined, unit = '') => (v == null ? '—' : `${v}${unit}`)
export const signed = (n: number) => (n > 0 ? `+${n}` : String(n))
export const money = (n: number, cur: string) => `${cur === 'INR' ? '₹' : cur === 'USD' ? '$' : cur === 'EUR' ? '€' : `${cur} `}${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n)}`

export function Errors({ list }: { list: string[] }) {
  if (!list.length) return null
  return <p className="rounded-card border border-border bg-surface px-4 py-2 text-fs-caption text-chip-hold-fg">Some parts could not be read: {list.join('; ')}</p>
}
