import { useMemo, useState } from 'react'
import { CsvButton } from '../../../components/ui/CsvButton'
import { useIsAdminView } from '../../../components/ui/AdminOnlyTag'
import { gpBy, istToday, lanes, lastMonths, laneKey, portKey, type SBooking } from './klStrategy'
import { Errors, Section, Tbl, dash, money, signed, useStrategy } from './StrategyUi'

/**
 * Lane view, a Reports tab (19 Dec, Claude's pick on "build whatever you think is okay"). One row per POL → POD lane: boxes in each of
 * the last six months, the trend against the month before, transit days, the box balance at both ends (full boxes in minus out:
 * positive means boxes pile up there), empty moves between the two ports, win rate and price gap from enquiries (Admin), and GP and
 * slot cost per box from the booking rates (Admin). Staff see the volume, transit and balance columns only.
 */
export function LaneView() {
  const admin = useIsAdminView()
  const { data } = useStrategy(admin)
  const [dir, setDir] = useState<'' | 'Export' | 'Import' | 'Cross trade'>('')
  const today = istToday()
  const months = useMemo(() => lastMonths(today, 6), [today])
  const rows = useMemo(() => {
    if (!data) return []
    const b = data.bookings.filter((x) => (dir === 'Cross trade' ? x.crossTrade : !dir || (!x.crossTrade && x.direction === dir)))
    return lanes(b, admin ? data.enquiries : [], months)
  }, [data, dir, months, admin])
  const gp = useMemo(() => {
    if (!data || !admin) return new Map<string, { gp: string; slot: string }>()
    const g = gpBy(data.bookings, data.charges, (b: SBooking) => laneKey(b))
    const m = new Map<string, { gp: string; slot: string }>()
    for (const r of g) {
      const was = m.get(r.key)
      const gpS = r.gpPerBox == null ? '' : money(r.gpPerBox, r.currency), slotS = r.buyPerBox == null ? '' : money(r.buyPerBox, r.currency)
      m.set(r.key, { gp: [was?.gp, gpS].filter(Boolean).join(', '), slot: [was?.slot, slotS].filter(Boolean).join(', ') })
    }
    return m
  }, [data, admin])
  if (!data) return <p className="text-fs-body text-text-muted">Reading lanes…</p>
  // empty boxes moved between the lane's two ports, either way
  const empties = (a: string, b: string) => data.emptyMoves.filter((m) => [portKey(m.from), portKey(m.to)].sort().join('|') === [a, b].sort().join('|')).reduce((t, m) => t + m.boxes, 0) || ''
  const ml = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })
  const head = ['Lane', ...months.map(ml), 'Trend', 'Transit days', 'Balance at POL', 'Balance at POD', 'Empty moves', 'Customers', ...(admin ? ['Win rate', 'Price gap', 'GP per box', 'Slot cost per box'] : [])]
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text'
  return (
    <div className="space-y-4" data-testid="kl-lane-view">
      <Errors list={data.errors} />
      <Section title="Lanes" note="Boxes per month by sailing date. Balance = full boxes arriving at the port minus full boxes leaving it, all months: above 0 the port collects boxes, below 0 it runs short."
        action={<div className="flex gap-2">
          <select aria-label="Direction" className={sel} value={dir} onChange={(e) => setDir(e.target.value as typeof dir)}>
            <option value="">All directions</option><option value="Export">Export</option><option value="Import">Import</option><option value="Cross trade">Cross trade</option>
          </select>
          <CsvButton filename="lanes" label="CSV" rows={rows.map((r) => ({ Lane: r.lane, ...Object.fromEntries(r.months.map((m) => [m.month, m.boxes])), 'Transit days': r.transitAvg ?? '', 'Balance at POL': r.polBalance, 'Balance at POD': r.podBalance, Customers: r.customers, ...(admin ? { 'Win rate %': r.winRate ?? '', 'Price gap %': r.priceGap ?? '' } : {}) }))} />
        </div>}>
        <Tbl head={head} right={head.map((_, i) => i).filter((i) => i > 0)}
          rows={rows.map((r) => [
            r.lane, ...r.months.map((m) => m.boxes || ''),
            <span className={r.lastMonth > r.monthBefore ? 'text-chip-delivered-fg' : r.lastMonth < r.monthBefore ? 'text-chip-hold-fg' : ''}>{signed(r.lastMonth - r.monthBefore)}</span>,
            dash(r.transitAvg), signed(r.polBalance), signed(r.podBalance), empties(r.pol, r.pod), r.customers,
            ...(admin ? [dash(r.winRate, '%'), r.priceGap == null ? '—' : `${r.priceGap > 0 ? '+' : ''}${r.priceGap}%`, gp.get(r.lane)?.gp || '—', gp.get(r.lane)?.slot || '—'] : []),
          ])} />
      </Section>
      <Section title="Box balance by port" note="Where boxes pile up (sell exports from there cheaper) and where they run short.">
        <Tbl head={['Port', 'Full boxes out', 'Full boxes in', 'Balance']} right={[1, 2, 3]}
          rows={portRows(data.bookings).map((p) => [p.port, p.out, p.in, signed(p.in - p.out)])} />
      </Section>
    </div>
  )
}

function portRows(rows: SBooking[]) {
  const m = new Map<string, { port: string; out: number; in: number }>()
  for (const b of rows) {
    for (const [p, k] of [[b.pol, 'out'], [b.pod, 'in']] as const) {
      const key = portKey(p)
      const v = m.get(key) ?? { port: key, out: 0, in: 0 }
      v[k] += b.boxes
      m.set(key, v)
    }
  }
  return [...m.values()].sort((a, b) => Math.abs(b.in - b.out) - Math.abs(a.in - a.out))
}
