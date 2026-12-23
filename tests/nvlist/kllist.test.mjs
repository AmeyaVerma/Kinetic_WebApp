// Plain assertions, no test framework and no dependencies. Run: node tests/nvlist/run.mjs
const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
  ok(v) { if (!v) throw new Error('expected truthy'); },
  deepEqual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
};
import {
  nvChip, nvStatusLabel, nvInScope, nvArriving, nvFromHome, emptyNvListFilters, nvPasses, nvPickOptions, nvFilterCount, normNvFilters,
  nvSearchHit, nvFreeTill, nvSheetKeeps, nvSheetStatus, addDays,
} from '../../src/pages/kinetic/klNvList.ts';

let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

// plan part 2 (18 Dec): the NVOCC list like the freight list
assert.deepEqual(nvChip('Closed'), { variant: 'booked', muted: true }); ok('Closed is an outlined grey chip');
assert.ok(nvChip('Booked').variant === 'booked' && !nvChip('Booked').muted); ok('Booked stays the filled grey chip');
assert.equal(nvChip('Empty returned').variant, 'delivered'); ok('Empty returned is no longer the Booked colour');
assert.ok(['CRO issued', 'Empty out', 'Gated in', 'BL approved'].every((s) => nvChip(s).variant === 'booked')); ok('before sailing: grey like RKS Booked');
assert.ok(nvChip('Sailed').variant === 'transit' && nvChip('Arrived').variant === 'arrived' && nvChip('Hold').variant === 'hold'); ok('on the water blue, arrived teal, hold red');
assert.equal(nvStatusLabel('Hold'), 'On hold'); ok('Hold reads On hold');
const NOW = Date.parse('2026-12-18T06:00:00Z');
const lr = (o) => ({ direction: 'Export', status: 'Booked', cancelled: false, eta: null, cutoff: null, ...o });
assert.ok(nvInScope(lr({}), 'open', NOW) && nvInScope(lr({ status: 'Empty returned' }), 'open', NOW) && !nvInScope(lr({ status: 'Closed' }), 'open', NOW)); ok('Open runs until the booking is closed, so the list and Home count the same');
assert.ok(nvInScope(lr({ status: 'Empty returned' }), 'toclose', NOW) && !nvInScope(lr({ status: 'Arrived' }), 'toclose', NOW)); ok('to be closed: every empty is back');
assert.ok(nvInScope(lr({ status: 'Sailed', eta: null }), 'noeta', NOW) && !nvInScope(lr({ status: 'Empty returned', eta: null }), 'noeta', NOW) && nvInScope(lr({ mbl: '' }), 'nombl', NOW) && !nvInScope(lr({ mbl: 'M1' }), 'nombl', NOW)); ok('no ETA and no MBL: open bookings whose cargo is not finished');
assert.ok(nvInScope(lr({ status: 'Closed' }), 'closed', NOW) && nvInScope(lr({ cancelled: true }), 'closed', NOW)); ok('Closed scope holds closed and cancelled');
assert.ok(nvInScope(lr({ cutoff: '2026-12-20' }), 'cutoff', NOW) && !nvInScope(lr({ cutoff: '2026-12-30' }), 'cutoff', NOW) && !nvInScope(lr({ direction: 'Import', cutoff: '2026-12-20' }), 'cutoff', NOW)); ok('cut-off in 7 days, exports only');
assert.ok(nvArriving(lr({ status: 'Sailed', eta: '2026-12-20' }), '2026-12-18') && !nvArriving(lr({ status: 'Arrived', eta: '2026-12-20' }), '2026-12-18')); ok('arriving: not yet arrived, ETA in 15 days (same as Home)');
assert.ok(!nvArriving(lr({ status: 'Sailed', eta: '2027-01-03' }), '2026-12-18') && nvArriving(lr({ status: 'Sailed', eta: '2027-01-02' }), '2026-12-18')); ok('arriving: 15 days ahead, not 16');
assert.deepEqual(nvFromHome('arriving'), { view: 'arriving' }); ok('?show=arriving opens the Arriving tab');
assert.deepEqual(nvFromHome('open'), { view: 'all', scope: 'open' }); ok('?show=open opens All open');
assert.deepEqual(nvFromHome(null), {}); ok('no Home link: nothing forced');
const fx = (o) => ({ type: 'Export', etd: '2026-12-20', values: { party: ['Acme'], pol: ['Nhava Sheva'], pod: ['Jebel Ali'], line: ['MSC'], agent: ['GNW', 'Mesco'], boxType: ['20GP', '40HC'], depot: ['Iran Depot'], status: ['Booked'] }, ...o });
const nf = emptyNvListFilters();
assert.ok(nvPasses(fx({}), { ...nf, keys: { ...nf.keys, agent: ['mesco'] } })); ok('agent filter matches either agent');
assert.ok(!nvPasses(fx({}), { ...nf, keys: { ...nf.keys, boxType: ['45HC'] } }) && nvPasses(fx({}), { ...nf, keys: { ...nf.keys, boxType: ['45HC', '20GP'] } })); ok('container type filter: OR within');
assert.ok(!nvPasses(fx({}), { ...nf, type: 'Import' }) && !nvPasses(fx({ etd: null }), { ...nf, etdFrom: '2026-12-01' })); ok('type and ETD range');
assert.deepEqual(nvPickOptions([fx({}), fx({ values: { ...fx({}).values, depot: ['Other'] } })], { ...nf, keys: { ...nf.keys, depot: ['Gone'] } }, 'depot').map((o) => [o.value, o.n]), [['Gone', 0], ['Iran Depot', 1], ['Other', 1]]); ok('depot choices with counts; a ticked one stays');
assert.equal(nvFilterCount({ ...nf, type: 'Export', keys: { ...nf.keys, agent: ['A', 'B'] }, etdTo: '2026-12-31' }), 4); ok('filter count');
assert.deepEqual(normNvFilters({ keys: { agent: ['A'], bogus: ['x'] }, type: 'Bad' }).keys.agent, ['A']); ok('a saved view reads back safely');
assert.ok(nvSearchHit(['TGHU1234567'], 'tghu-123') && nvSearchHit(['KLMTD0001'], 'klmtd 0001') && !nvSearchHit(['X'], 'y') && nvSearchHit([], '  ')); ok('search ignores spaces, dashes and case');
assert.equal(addDays('2026-12-30', 3), '2027-01-02'); ok('add days over a year end');
const box = (o) => ({ containerNo: 'A', clockStart: null, clockEnd: null, firstChargeDate: null, dischargeMark: null, emptyReturnMark: null, ...o });
assert.equal(nvFreeTill([box({ clockStart: '2026-12-10', firstChargeDate: '2026-12-24' })], 14), '2026-12-23'); ok('free days till = day before the first charge day');
assert.equal(nvFreeTill([box({ dischargeMark: '2026-12-10' })], 14), '2026-12-23'); ok('lifecycle discharge counts 14 days, start day counted');
assert.equal(nvFreeTill([box({ clockStart: '2026-12-10', firstChargeDate: '2026-12-24' }), box({ containerNo: 'B', clockStart: '2026-12-08', firstChargeDate: '2026-12-22' })], 14), '2026-12-21'); ok('earliest box wins');
assert.equal(nvFreeTill([box({ clockStart: '2026-12-08', firstChargeDate: '2026-12-22', clockEnd: '2026-12-15' }), box({ containerNo: 'B' })], 14), null); ok('returned boxes and undischarged boxes give no date');
assert.ok(nvSheetKeeps('Arrived', false, [box({ clockStart: '2026-12-10' })])); ok('sheet keeps an import with a box still out');
assert.ok(!nvSheetKeeps('Arrived', false, [box({ clockEnd: '2026-12-15' }), box({ containerNo: 'B', emptyReturnMark: '2026-12-16' })])); ok('sheet drops it once every box is returned empty');
assert.ok(!nvSheetKeeps('Empty returned', false, []) && !nvSheetKeeps('Hold', false, []) && !nvSheetKeeps('Booked', true, [])); ok('empty returned, on hold and cancelled stay off the sheet');
assert.ok(nvSheetStatus('BL released') === 'Sailed' && nvSheetStatus('Booked') === 'Booked' && nvSheetStatus('Delivered') === 'Delivered'); ok('customer status words');

console.log(`\n${n} checks passed`);
