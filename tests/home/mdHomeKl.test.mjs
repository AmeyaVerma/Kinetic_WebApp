// E4: the month's margin on the Kinetic MD Home, and the late containers (made-up bookings)
import assert from 'node:assert/strict'
import { mdMargin } from '../../src/lib/mdHomeKl.ts'
import { lateBoxes } from '../../src/lib/klFigures.ts'
const ship = (id, etd, stage = 'ongoing') => ({ id, etd, stage }), p = (ff, profit, missing = []) => ({ ff, profit, missing })
const r = (ships, profit) => ({ ships, data: { profit } })
assert.deepEqual(mdMargin(r([ship('a', '2026-12-03'), ship('b', '2026-12-10'), ship('c', '2026-11-30'), ship('d', '2026-12-28', 'pipeline')], [p('a', 1000), p('b', 500, ['Slot cost']), p('c', 9), p('d', 7)]), '2026-12'), { inr: 1000, n: 1, of: 2, apart: 0 })
assert.deepEqual(mdMargin(r([ship('a', '2026-12-03')], null), '2026-12'), { inr: 0, n: 0, of: 1, apart: 0 }) // costs not in, never 0 as a margin
// empty moves of the month without a booking are taken off, once complete; other months are not
assert.deepEqual(mdMargin({ ships: [ship('a', '2026-12-03')], data: { profit: [p('a', 1000)], profit_month: [{ what: 'E1', month: '2026-12-01', inr: -300, open: false }, { what: 'E2', month: '2026-12-01', inr: -50, open: true }, { what: 'E3', month: '2026-11-01', inr: -7, open: false }] } }, '2026-12'), { inr: 700, n: 1, of: 1, apart: -300 })
assert.deepEqual([...lateBoxes([{ no: 'SAMU1', back: false, left: -3 }, { no: 'SAMU1', back: false, left: -1 }, { no: 'SAMU2', back: true, left: -9 }, { no: 'SAMU3', back: false, left: 0 }, { no: null, back: false, left: -1 }, { no: 'SAMU4', back: false, left: null }])], [['SAMU1', 3]])
console.log('mdHomeKl ok')
