// RKS 19 Dec: transit time per line goes by planned dates, switching to actual ones per booking where staff filled them in.
import { transitOf, groupTransit, summary } from '../../src/components/reports/ops/transit.ts'
let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, JSON.stringify(a), '!=', JSON.stringify(b)); bad++ } }
const b = (o) => ({ id: o.ref, ref: o.ref, line: 'MSC', lane: 'Genoa → Nhava Sheva', vessel: '', direction: 'Import', handling: 'Active', etd: '', eta: '', onBoard: '', arrived: '', ...o })
const today = '2026-12-19'
const list = [
  b({ ref: 'A', etd: '2026-09-26', eta: '2026-11-23', onBoard: '2026-09-26', arrived: '2026-11-22' }), // both actual: 57
  b({ ref: 'B', etd: '2026-12-14', eta: '2027-01-24', onBoard: '2026-12-12' }), // on board passed: part actual, 43
  b({ ref: 'C', etd: '2027-01-03', eta: '2027-02-05', onBoard: '2027-01-01' }), // on board still to come: planned, 33
  b({ ref: 'D', etd: '2026-12-23', eta: '' }), // no ETA: missing
  b({ ref: 'E', etd: '2026-12-01', eta: '2026-12-20', handling: 'Cancelled' }), // cancelled: left out
  b({ ref: 'F', etd: '2026-12-10', eta: '2026-12-01' }), // arrival before sailing: missing
  b({ ref: 'G', line: 'COSCO', etd: '2026-11-01', eta: '2026-11-20' }), // planned: 19
]
const r = transitOf(list, today)
eq(r.rows.map((x) => [x.ref, x.days, x.used]), [['A', 57, 'Actual'], ['B', 43, 'Part actual'], ['C', 33, 'Planned'], ['G', 19, 'Planned']], 'transit rows')
eq(r.missing.map((x) => x.ref), ['D', 'F'], 'missing')
const p = transitOf(list, today, true)
eq(p.rows.map((x) => [x.ref, x.days, x.used]), [['A', 58, 'Planned'], ['B', 41, 'Planned'], ['C', 33, 'Planned'], ['G', 19, 'Planned']], 'planned only')
const g = groupTransit(r.rows, false)
eq(g.map((x) => [x.line, x.bookings, x.avg, x.fastest, x.slowest, x.actual, x.partActual, x.planned]), [['MSC', 3, 44.3, 33, 57, 1, 1, 1], ['COSCO', 1, 19, 19, 19, 0, 0, 1]], 'by line')
eq(groupTransit(r.rows, true).length, 2, 'by line and lane')
eq(summary(r.rows), { bookings: 4, avg: 38, fastest: 19, slowest: 57, lines: 2, actual: 1, partActual: 1 }, 'summary')
eq(summary([]).avg, null, 'empty summary')
if (bad) process.exit(1)
console.log('report transit time: ok')
