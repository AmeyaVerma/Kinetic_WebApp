// Plain assertions, no test framework and no dependencies. Run: tsc -p . && node /tmp/kl-dist/kinetic-domain.test.js
const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
  ok(v) { if (!v) throw new Error('expected truthy'); },
  deepEqual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
};
import {
  fyCode, docNo, DOC_NO_RE, croRef, iso6346Valid, displayContainerNo, sizeGroup, equipmentClass, fleetGroup,
  allowedEvents, boxClock, dndAmount, slabBaseDays, DEFAULT_TARIFFS, stripMoney, approvalTab, KL_PRESETS, KL_ROLE_MATRIX, KL_PRESET_NAMES,
} from '../../src/lib/klDomain.ts';
import { blockOf, isMoneyType } from '../../src/lib/approvalBlocks.ts';
import { suggest, sizeWord } from '../../src/pages/kinetic/klBalance.ts';
import { volumeBy, stageCounts, monthKey } from '../../src/pages/kinetic/reports/klReports.ts';
import { stepCounts, dueBadge, todayList, pastFreeDays, shortPorts, fmtMoney } from '../../src/pages/kinetic/klHome.ts';

let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

assert.equal(fyCode(new Date('2026-12-10')), '2627'); ok('FY code Dec 2026 = 2627');
assert.equal(fyCode(new Date('2027-03-31')), '2627'); ok('FY code 31 Mar 2027 = 2627');
assert.equal(fyCode(new Date('2027-04-01')), '2728'); ok('FY code 1 Apr 2027 = 2728');
assert.equal(docNo('KLNVO', '2627', 214), 'KLNVO2627000214'); ok('booking number format');
assert.ok(DOC_NO_RE.test('KLINV2627000004')); ok('number regex');
assert.equal(croRef('KLNVO2627000001', 2, '20'), 'KLNVO2627000001_CRO_2X20'); ok('CRO reference');

assert.ok(iso6346Valid('CSQU3054383')); ok('ISO 6346 valid number');
assert.ok(iso6346Valid('csqu 305438 3')); ok('ISO 6346 ignores spaces and case');
assert.ok(!iso6346Valid('CSQU3054384')); ok('ISO 6346 wrong check digit refused');
for (const bad of ['ECMU1663477', 'FORU2021165', 'SCLU7809927', 'XXXU1516961']) assert.ok(!iso6346Valid(bad));
ok('the 4 live numbers that fail the check digit fail here too');
assert.equal(displayContainerNo('KLNU2001361'), 'KLNU 200136 1'); ok('display form');

assert.equal(sizeGroup('20 FT', 'HD'), '20GP'); ok('20 FT HD -> 20GP');
assert.equal(sizeGroup('40 FT', 'REF'), '40RF'); ok('40 FT REF -> 40RF');
assert.equal(equipmentClass('REF'), 'special'); assert.equal(equipmentClass('HD'), 'standard'); ok('equipment class');
assert.equal(fleetGroup('full_out'), 'Out with customer'); assert.equal(fleetGroup('discharged'), 'Laden at port'); ok('fleet groups');

assert.deepEqual(allowedEvents('available', false).map(t => t.event), ['gate_out_depot']); ok('staff on an available box: pickup only');
assert.ok(allowedEvents('available', true).some(t => t.event === 'off_hire')); ok('Admin may off-hire an available box');
assert.deepEqual(allowedEvents('hold', true).map(t => t.event), ['release_hold', 'total_loss']); ok('held box: release or total loss');
assert.deepEqual(allowedEvents('off_hire', false), []); ok('off-hire is final for staff');
assert.deepEqual(allowedEvents('total_loss', true), []); ok('total loss is final for everyone');

// P02 mockup: discharged 07 Dec, 7 free days, today 10 Dec -> 4 used, 3 left, first charge 14 Dec at USD 30
const c = boxClock('2026-12-07', '2026-12-10', 7);
assert.deepEqual([c.daysUsed, c.freeLeft, c.chargeableDays, c.firstChargeDate], [4, 3, 0, '2026-12-14']); ok('P02 numbers match the clock');
assert.equal(dndAmount(DEFAULT_TARIFFS.standard, '20', '2026-11-28', '2026-11-28', '2026-12-09'), 150); ok('12 days, 7 free, 20 ft standard = USD 150 (same as SQL test)');
assert.equal(dndAmount(DEFAULT_TARIFFS.standard, '40', '2026-11-01', '2026-11-01', '2026-11-22'), 7 * 60 + 7 * 80 + 120); ok('40 ft, 15 chargeable days: slabs 1, 2 and one day of slab 3');
assert.equal(dndAmount(DEFAULT_TARIFFS.special, '20', '2026-11-01', '2026-11-01', '2026-11-05'), 0); ok('special: 5 free days cost nothing');
// Decision 2 (11 Dec): import slabs count from discharge on the 7 standard free days
assert.equal(slabBaseDays('Import', 7, 14), 7); assert.equal(slabBaseDays('Export', 7, 14), 14); ok('slab base: import = standard free days, export = box free days');
assert.equal(dndAmount(DEFAULT_TARIFFS.standard, '20', '2026-11-01', '2026-11-01', '2026-11-11', 7, 'Import'), 4 * 30); ok('import, 7 free days: days 8 to 11 at the 1st week rate');
assert.equal(dndAmount(DEFAULT_TARIFFS.standard, '20', '2026-11-01', '2026-11-01', '2026-11-20', 14, 'Import'), 6 * 40); ok('import, 14 free days: days 15 to 20 at the 2nd week rate');
assert.equal(dndAmount(DEFAULT_TARIFFS.standard, '20', '2026-11-01', '2026-11-01', '2026-11-20', 14, 'Export'), 6 * 30); ok('export, 14 free days: slabs start after the free days');
assert.equal(docNo('KLMTD', '2627', 19), 'KLMTD2627000019'); ok('HBL number in its own KLMTD series');

assert.ok(KL_PRESETS.Accts.includes('kl.amounts.view') && !KL_PRESETS.Ops.includes('kl.amounts.view')); ok('amounts tick: Accounts preset yes, Ops no');
assert.ok(!Object.values(KL_PRESETS).flat().some((k) => /^(soa\.|agents\.agreement|rb\.rates|fin\.|rep\.gp)/.test(k))); ok('no preset ticks a money key');
assert.deepEqual(stripMoney({ booking_ref: 'X', sell: 1, invoice_total: 2 }, { seesProfit: false, seesAmounts: false }), { booking_ref: 'X' }); ok('stripMoney for Ops');
assert.deepEqual(stripMoney({ booking_ref: 'X', sell: 1, invoice_total: 2 }, { seesProfit: false, seesAmounts: true }), { booking_ref: 'X', invoice_total: 2 }); ok('stripMoney for Accounts');
assert.equal(approvalTab('portal_waiver'), 'Money'); assert.equal(approvalTab('portal_gate_event'), 'Portal'); ok('approval tabs');

assert.equal(blockOf('portal_gate_event'), 'portal'); assert.equal(blockOf('portal_do_request'), 'portal'); ok('K21: portal requests sit in the Portal block');
assert.equal(blockOf('portal_waiver'), 'money'); assert.ok(isMoneyType('portal_soa_dispute') && !isMoneyType('portal_soa_confirm')); ok('K21: portal waiver and statement dispute are money, never bulk-approved');

{
  const rows = [
    { port: 'Nhava Sheva', size_group: '20GP', available: 82, due_back: 38, booked_out: 64, balance: 56 },
    { port: 'Mundra', size_group: '20GP', available: 12, due_back: 4, booked_out: 22, balance: -6 },
    { port: 'Hamad', size_group: '20GP', available: 7, due_back: 2, booked_out: 4, balance: 5 },
    { port: 'Mersin', size_group: '40HC', available: 0, due_back: 0, booked_out: 3, balance: -3 },
  ];
  const t = suggest(rows);
  assert.deepEqual(t.get('Mundra'), ["Receive 6 × 20' from Nhava Sheva"]); assert.deepEqual(t.get('Nhava Sheva'), ["Send 6 × 20' to Mundra"]);
  assert.equal(t.get('Hamad'), undefined); ok('K11: a short port takes boxes from the port with the most to spare');
  assert.deepEqual(t.get('Mersin'), ["Short 3 × 40' HC: lease in or ask an agent"]); assert.equal(sizeWord('40HC'), "40' HC"); ok('K11: no spare box of that size says so');
}

// P11 K01 Home
{
  const st = (ref, step, due) => ({ bookingId: ref, bookingRef: ref, direction: 'Export', customer: null, status: '', step, stepLabel: step, dueOn: due, detail: null });
  const steps = [st('B3', 'vgm', '2026-12-14'), st('B1', 'cro', '2026-12-10'), st('B2', 'cro', null), st('B4', 'hold', null)];
  const c = stepCounts(steps);
  assert.equal(c[0].key, 'cro'); assert.equal(c[0].n, 2); assert.equal(c.find((x) => x.key === 'hold').n, 1); ok('K01: bookings by step count each step, in work order');
  assert.deepEqual(todayList(steps, '2026-12-12').map((s) => s.bookingRef), ['B1', 'B3', 'B2']); ok('K01: your list puts the oldest date first, leaves holds out');
  assert.equal(dueBadge('2026-12-10', '2026-12-12').text, '2 days late'); assert.equal(dueBadge('2026-12-12', '2026-12-12').tone, 'warn');
  assert.equal(dueBadge('2026-12-13', '2026-12-12').text, 'Tomorrow'); ok('K01: due badges');
  const p = pastFreeDays([{ containerNo: 'A', customer: null, direction: 'Import', daysUsed: 9, freeDays: 7, clockEnd: null },
    { containerNo: 'B', customer: null, direction: 'Export', daysUsed: 12, freeDays: 7, clockEnd: '2026-12-01' },
    { containerNo: 'C', customer: null, direction: 'Export', daysUsed: 5, freeDays: 7, clockEnd: null }]);
  assert.deepEqual(p.map((x) => [x.containerNo, x.over]), [['A', 2]]); assert.ok(!('amount' in p[0])); ok('K01: boxes past free days are days only, running boxes only');
  assert.deepEqual(shortPorts([{ port: 'Mundra', available: 12, outOrLoaded: 0, mnr: 0, need: 18 }, { port: 'Hamad', available: 7, outOrLoaded: 0, mnr: 0, need: 4 }]), [{ port: 'Mundra', short: 6 }]);
  assert.equal(fmtMoney('INR', 14260000), '₹ 1,42,60,000'); ok('K01: short ports and Indian grouping for rupees');
}

// P11 K20: the role matrix matches the presets
{
  const eq = KL_ROLE_MATRIX.find((r) => r.area.startsWith('Equipment'));
  for (const p of eq.presets) assert.ok(KL_PRESETS[p].includes('kl.equipment.use'), p);
  const amt = KL_ROLE_MATRIX.find((r) => r.area.startsWith('D&D'));
  for (const p of KL_PRESET_NAMES) assert.equal(amt.presets.includes(p), KL_PRESETS[p].includes('kl.amounts.view'), p);
  for (const a of ['Profit', 'Rates: sell, buy, rebate', 'SOA and agent settlement', 'Agency agreements and commission']) assert.equal(KL_ROLE_MATRIX.find((r) => r.area === a).presets.length, 0, a);
  ok('K20: matrix rows agree with the presets; money rows are Admin only');
}

// P11 NVOCC reports
{
  const rows = [
    { date: '2026-11-03', direction: 'Export', lane: 'Mundra to Jebel Ali', customer: 'Acme', agent: 'Gulf Agency', boxes: 2 },
    { date: '05/12/2026', direction: 'Export', lane: 'Mundra to Jebel Ali', customer: 'Acme', agent: '', boxes: 3 },
    { date: '2026-12-09', direction: 'Import', lane: 'Hamad to Nhava Sheva', customer: 'Bolt', agent: 'Gulf Agency', boxes: 1 },
  ];
  assert.equal(monthKey('05/12/2026'), '2026-12');
  assert.deepEqual(volumeBy(rows, 'month').map((r) => [r.name, r.bookings, r.boxes]), [['Nov 2026', 1, 2], ['Dec 2026', 2, 4]]);
  assert.deepEqual(volumeBy(rows, 'lane')[0], { name: 'Mundra to Jebel Ali', bookings: 2, boxes: 5 });
  assert.deepEqual(volumeBy(rows, 'agent').map((r) => r.name), ['Gulf Agency', 'No agent']);
  assert.deepEqual(stageCounts(['closed', 'in_repair', 'estimate_received', 'in_repair']).map((x) => x.stage), ['estimate_received', 'in_repair', 'closed']);
  ok('Reports: NVOCC volume by month, lane and agent; M&R stages in work order');
}

console.log(`\n${n} checks passed`);
