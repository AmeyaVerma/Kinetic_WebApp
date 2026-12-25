// Home strip: New bookings and TEU this month go by the booking request date, else the day the booking was made (as Reports).
import assert from 'node:assert/strict'
import { monthFigures } from '../../src/components/ops/monthFigures.ts'
const b = (id, created, teu) => ({ id, created, teu })
const list = [b('a', '2026-12-07T05:00:00Z', 2), b('b', '2026-12-07T05:00:00Z', 1), b('c', '2026-12-10T05:00:00Z', 4), b('d', '2026-12-31T19:00:00Z', 8)]
const req = new Map([['a', '2026-11-20']])
const dec = monthFigures(list, req, '2026-12-23')
assert.deepEqual([dec.now, dec.f.n, dec.f.teu, dec.f.lastN, dec.f.lastTeu, dec.f.lastMonth], [['b', 'c'], 2, 5, 1, 2, 'Nov'])
// 31 Dec 19:00 UTC is 1 Jan in India; January looks back at December of the year before
const jan = monthFigures(list, req, '2027-01-02')
assert.deepEqual([jan.now, jan.f.lastN, jan.f.lastMonth], [['d'], 2, 'Dec'])
console.log('home month figures: all checks passed')
