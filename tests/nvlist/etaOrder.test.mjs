// kr/139 (Siddharth, 31 Dec): every list with a POD ETA opens by POD ETA.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { byEta, etaAsc, keptSort } from '../../src/lib/etaOrder.ts'
import { SIMPLE_SORTS } from '../../src/lib/simpleBookings.ts'

const days = [null, '2026-12-20', '2027-01-09', '2026-12-31', '', '2026-12-29T18:30:00Z', '2027-01-02']
assert.deepEqual(byEta(days, (d) => d, '2026-12-31'), ['2026-12-31', '2027-01-02', '2027-01-09', '2026-12-29T18:30:00Z', '2026-12-20', null, ''], 'today and later soonest first, then arrived latest first, then none')
assert.deepEqual([...days].sort(etaAsc).slice(0, 2), ['2026-12-20', '2026-12-29T18:30:00Z'])
const same = [{ n: 1, e: '2027-01-02' }, { n: 2, e: '2027-01-02' }]
assert.deepEqual(byEta(same, (r) => r.e, '2026-12-31').map((r) => r.n), [1, 2], 'the same day keeps its order')
assert.equal(keptSort({ sort: 'newest' }), undefined); assert.equal(keptSort({ sort: 'newest', picked: true }), 'newest'); assert.equal(keptSort({ sort: 'oldest' }), 'oldest')
assert.equal(SIMPLE_SORTS[0][0], 'eta')
const has = (f, ...w) => { const s = readFileSync(`src/${f}`, 'utf8'); for (const x of w) assert.ok(s.includes(x), `${f}: ${x}`) }
has('components/ops/OpsBookings.tsx', ": 'eta'))", 'picked: true'); has('pages/NvoccPage.tsx', "?? 'eta'", 'picked: true')
has('components/ops/SimpleBookings.tsx', "'simple-bookings.sort', 'eta'"); has('components/kinetic/SimpleNvBookings.tsx', "'simple-nv.sort', 'eta'")
for (const f of ['components/ops/OpsDsr.tsx', 'components/kinetic/KlNvoccDsr.tsx', 'components/ops/OpsCustomerSheet.tsx', 'components/kinetic/KlNvoccSheet.tsx', 'pages/cfs/CfsDsrPage.tsx', 'pages/cfs/CfsVesselsPage.tsx']) has(f, 'compareEta(')
for (const f of ['pages/cfs/CfsJobOrdersPage.tsx', 'pages/rks/portal/RksPortal.tsx', 'pages/kinetic/portal/agent/AgentBookings.tsx']) has(f, 'byEta(')
for (const f of ['components/ops/OpsBlPending.tsx', 'components/kinetic/KlBlPending.tsx', 'pages/rks/DeliveryOrdersPage.tsx', 'pages/MnrTrackingPage.tsx']) has(f, 'etaAsc(')
console.log('eta order: ok')
