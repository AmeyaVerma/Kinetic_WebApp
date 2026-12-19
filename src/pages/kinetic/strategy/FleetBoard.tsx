import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { CsvButton } from '../../../components/ui/CsvButton'
import { useIsAdminView } from '../../../components/ui/AdminOnlyTag'
import { Earnings } from '../reports/NvoccReports'
import { fleetByPortBoard, istToday, noMoveFor, portKey, tradeImbalance, avg, pct } from './klStrategy'
import { Errors, Section, Tbl, Tile, dash, signed, useStrategy } from './StrategyUi'

/**
 * Fleet board, the Board view of the Fleet page (19 Dec, Claude's pick). Per port: boxes by state, idle boxes today, average turn
 * time, the box balance (full in minus full out), boxes with no move for 30 days or more and the grade mix. Admin also sees earnings
 * per box per month (the 18 Dec report) and M&R jobs per box with how many were recovered. Days and counts only for staff.
 */
const SHOWN = ['Available', 'Out with customer', 'Laden at port', 'On water', 'M&R', 'On hold', 'Leased out']
export function FleetBoard() {
  const admin = useIsAdminView()
  const { data } = useStrategy(admin)
  const today = istToday()
  const rows = useMemo(() => (data ? fleetByPortBoard(data.boxes, data.idleNow, data.turns, tradeImbalance(data.bookings), today, data.idleLimit.days) : []), [data, today])
  const still = useMemo(() => (data ? data.boxes.filter((b) => b.group !== 'Out of fleet' && noMoveFor(b, today) >= 30).sort((a, b) => noMoveFor(b, today) - noMoveFor(a, today)) : []), [data, today])
  if (!data) return <p className="text-fs-body text-text-muted">Reading the fleet…</p>
  const inFleet = data.boxes.filter((b) => b.group !== 'Out of fleet')
  const onBooking = inFleet.filter((b) => b.onBooking || ['Out with customer', 'Laden at port', 'On water'].includes(b.group)).length
  const idleLong = data.idleNow.filter((i) => i.days >= data.idleLimit.days).length
  const grades = [...new Set(inFleet.map((b) => b.grade || 'Not graded'))].sort()
  const recovered = data.mnr.filter((m) => m.recovered).length

  return (
    <div className="space-y-4" data-testid="kl-fleet-board">
      <Errors list={data.errors} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Tile label="Boxes in the fleet" value={inFleet.length} />
        <Tile label="Working today" value={dash(pct(onBooking, inFleet.length), '%')} sub={`${onBooking} out with customers, at port or on the water`} />
        <Tile label="Idle boxes" value={idleLong} sub={`empty ${data.idleLimit.days} days or more`} tone={idleLong ? 'warn' : undefined} />
        <Tile label="Box turn time" value={dash(avg(data.turns.map((t) => t.days)), ' days')} sub={`${data.turns.length} turns recorded`} />
        <Tile label="No move 30+ days" value={still.length} tone={still.length ? 'warn' : 'good'} />
        <Tile label="M&R jobs" value={data.mnr.length} sub={data.mnr.length ? `${recovered} recovered from the customer` : 'none opened yet'} />
      </div>

      <Section title="Boxes per port" note={`State today, idle = empty ${data.idleLimit.days} days or more, turn = empty out to empty back, balance = full boxes in minus out on bookings.`}
        action={<CsvButton filename="fleet-board" label="CSV" rows={rows.map((r) => ({ Port: r.port, Boxes: r.total, ...Object.fromEntries(SHOWN.map((g) => [g, r.byGroup[g] ?? 0])), 'Idle now': r.idleNow, [`Idle ${data.idleLimit.days}+ days`]: r.idleLong, 'Turn days': r.turnAvg ?? '', Balance: r.balance, 'No move 30+': r.noMove30, ...Object.fromEntries(grades.map((g) => [`Grade ${g}`, r.grades[g] ?? 0])) }))} />}>
        <Tbl head={['Port', 'Boxes', ...SHOWN, 'Idle now', `Idle ${data.idleLimit.days}+`, 'Turn days', 'Balance', 'No move 30+', ...grades.map((g) => (g.length === 1 ? `Grade ${g}` : g))]}
          right={Array.from({ length: 30 }, (_, i) => i + 1)}
          rows={rows.map((r) => [r.port, r.total, ...SHOWN.map((g) => r.byGroup[g] || ''), r.idleNow || '', r.idleLong || '', dash(r.turnAvg), signed(r.balance), r.noMove30 || '', ...grades.map((g) => r.grades[g] || '')])} />
      </Section>

      <Section title={`Boxes with no move for 30 days or more (${still.length})`} note="Last move as recorded on the box. Boxes on the water are left out.">
        <Tbl head={['Box', 'Port', 'Depot', 'State', 'Last move', 'Days']} right={[5]}
          rows={still.slice(0, 200).map((b) => [<Link className="text-accent hover:underline" to={`/fleet/${b.containerNo}`}>{b.containerNo}</Link>, portKey(b.port), b.depot ?? '', b.group, b.lastMoveDay ?? '', noMoveFor(b, today)])} />
      </Section>

      {admin && <Earnings />}
    </div>
  )
}
