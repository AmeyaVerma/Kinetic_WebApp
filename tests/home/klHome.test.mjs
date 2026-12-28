// Kinetic Home counts (audit rows 006 and 007, 17 Dec). Plain assertions, no framework; bundled and run by tests/home/run.mjs.
import {
  HOME_APPROVAL_KEEP, HOME_APPROVAL_OFF, isImportantApproval, isTestLogin, homeApprovals, boxCounts, fleetByPort,
  freeDaysEndingSoon, nvoccCounts, arrivingCard,
  nvoccMyDay,
} from '../../src/pages/kinetic/klHome.ts';
import { lastMoveGroup, lastMoveState } from '../../src/pages/kinetic/klFleet.ts';
import { blStage } from '../../src/pages/kinetic/klRelease.ts';

const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
  ok(v) { if (!v) throw new Error('expected truthy'); },
  deepEqual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
};
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

// BL and manifest: a Surrender, Seaway or Express BL is out once issued, an Original waits to be handed over
{ const at = (blType, status, x = {}, ask = false) => blStage({ status, blType, lifecycle: 'Approved', ...x }, ask);
  assert.deepEqual(['Surrender', 'Seaway', 'Express', 'Original'].map((t) => at(t, 'Issued')), ['released', 'released', 'released', 'approved']);
  assert.deepEqual([at('Surrender', 'Draft'), at('Surrender', 'Issued', {}, true), at('Original', 'Released'), at('Original', 'Draft', { lifecycle: 'Awaiting approval' })], ['approved', 'change', 'released', 'customer']); ok('an issued Surrender BL is not "Ready to release"'); }

// 006b approvals
assert.equal(HOME_APPROVAL_KEEP.filter((k) => HOME_APPROVAL_OFF.includes(k)).length, 0); ok('no kind is on both lists');
assert.ok(isImportantApproval('credit_note') && isImportantApproval('hazardous_cargo') && isImportantApproval('portal_soa_dispute')); ok('money, haz and statement dispute kept');
assert.ok(!isImportantApproval('master_change') && !isImportantApproval('party_document') && !isImportantApproval('booking_field_edit')); ok('master, party document and field edits off');
for (const t of ['TEST ops', 'TEST finance', 'Test1', 'Test2', 'test', 'test_user']) assert.ok(isTestLogin(t));
for (const t of ['Ameya', 'Testa Rossi', 'Tester', 'Chitra', '', null]) assert.ok(!isTestLogin(t));
assert.ok(isTestLogin('Rahul', 'rahul@kinetic-test.example') && isTestLogin('X', 'a@fedrex-test.example') && !isTestLogin('X', 'a@kinetic.in'));
ok('test logins: TEST names, Test1/Test2 and the -test.example addresses; real names kept');
{
  const rows = [
    { entityType: 'master_change', requestedBy: 'TEST ops', status: 'Pending' },
    { entityType: 'hazardous_cargo', requestedBy: 'Ameya', status: 'Pending' },
    { entityType: 'party_document', requestedBy: 'Ameya', status: 'Pending' },
    { entityType: 'credit_note', requestedBy: 'TEST finance', status: 'Pending' },
    { entityType: 'discount', requestedBy: 'Ameya', status: 'Approved' },
  ];
  assert.deepEqual(homeApprovals(rows).map((r) => r.entityType), ['hazardous_cargo']);
  ok('Waiting for your approval: pending, important kind, not a test login (live today: 8 pending -> 1)');
}

// 007a boxes from the last move, the Fleet page's rule
{
  const live = (oldStatus, hireStatus = null, fleetStatus = null) => ({ fleetStatus, oldStatus, hireStatus });
  assert.equal(lastMoveState(live('AVAILABLE')), 'available');
  assert.equal(lastMoveGroup(live('Gate In Empty')), 'M&R');
  assert.equal(lastMoveGroup(live('Pickup by Shipper')), 'Out with customer');
  assert.equal(lastMoveGroup(live('Gate In Full')), 'Laden at port');
  assert.equal(lastMoveGroup(live('Loaded Full')), 'On water');
  assert.equal(lastMoveGroup(live('Loaded Full', null, 'available')), 'Available');
  assert.equal(lastMoveGroup(live(null)), 'Unknown');
  ok('blank fleet status falls back to the box\'s last saved move; a set fleet status wins');
}
const box = (containerNo, group, fleetStatus, port, extra = {}) => ({ containerNo, group, fleetStatus, port, freeDays: 14, daysInState: 1, ...extra });
{
  const boxes = [
    box('A1', 'Available', 'available', 'Mundra'),
    box('A2', 'Available', 'available', 'MUNDRA '),
    box('B1', 'Out with customer', 'empty_out', 'Jebel Ali', { daysInState: 20 }),
    box('B2', 'On water', 'on_vessel', 'Jebel Ali'),
    box('C1', 'M&R', 'empty_returned', 'Mundra'),
    box('C2', 'M&R', 'damaged', null),
    box('D1', 'Out of fleet', 'off_hire', 'Mundra'),
    box('E1', 'Unknown', null, 'Sohar'),
  ];
  const c = boxCounts(boxes);
  assert.deepEqual([c.total, c.available, c.outWithCustomer, c.onWater, c.mnr, c.awaitingSurvey, c.damaged, c.unknown], [7, 2, 1, 1, 2, 1, 1, 1]);
  ok('box counts: off-hire left out of the total, M&R split into survey due and damaged');
  const ports = fleetByPort(boxes, [{ port: 'Jebel ali', need: 3 }, { port: '—', need: 5 }, { port: 'Mundra', need: 0 }]);
  assert.deepEqual(ports.map((p) => [p.port, p.available, p.outOrLoaded, p.mnr, p.need]), [['MUNDRA', 2, 0, 1, 0], ['JEBEL ALI', 0, 2, 0, 3], ['SOHAR', 0, 0, 0, 0]]);
  ok('fleet by port: same box states, port names matched whatever the case, need joined by port');
  const dnd = [
    { containerNo: 'B1', clockEnd: null, freeLeft: 0, over: 6 },
    { containerNo: 'F1', clockEnd: null, freeLeft: 0, over: 2 },
    { containerNo: 'F2', clockEnd: '2026-12-01', freeLeft: 0, over: 9 },
    { containerNo: 'G1', clockEnd: null, freeLeft: 2, over: 0 },
    { containerNo: 'G2', clockEnd: null, freeLeft: 5, over: 0 },
    { containerNo: 'G3', clockEnd: null, freeLeft: 0, over: 0 },
  ];
  assert.deepEqual(freeDaysEndingSoon(dnd), ['G1', 'G3']); ok('free days ending soon: within 3 days, not yet over, clock still running');
}

// 006a/006c NVOCC bookings
{
  const today = '2026-12-17';
  const b = (id, status, eta, extra = {}) => ({ id, ref: `KLNVO2627${id}`, direction: 'Export', status, etd: null, eta, created: '2026-12-02', cancelled: false, haz: false, hasMsds: false, ...extra });
  const rows = [
    b('01', 'Booked', null), b('02', 'CRO issued', null, { haz: true }), b('03', 'Sailed', '2026-12-20', { haz: true, hasMsds: true }),
    b('04', 'Booked', '2026-12-30'), b('05', 'Arrived', '2026-12-18'), b('06', 'Booked', null, { cancelled: true }),
    b('07', 'Closed', '2026-12-19', { created: '2026-11-02' }),
  ];
  const c = nvoccCounts(rows, today);
  assert.deepEqual(c, { open: 5, madeThisMonth: 5, onWater: 1, arriving: 1, etaMissing: 2 });
  ok('NVOCC counts: cancelled and closed out of open; arriving within 7 days; ETA missing counted only before arrival');
  assert.deepEqual(arrivingCard(0, 5), { value: null, note: 'ETA not set on 5 bookings' });
  assert.deepEqual(arrivingCard(0, 0), { value: 0, note: 'Port ETA within 7 days' });
  assert.deepEqual(arrivingCard(2, 1), { value: 2, note: 'Port ETA within 7 days · ETA not set on 1 booking' });
  ok('arriving card says "ETA not set on N" instead of 0 (K-F59)');
}

{
  const steps = [
    { bookingId: '1', bookingRef: 'KLNVO1', direction: 'Export', customer: 'Acme', status: 'Booked', step: 'cro', stepLabel: 'Send CRO', dueOn: '2026-12-16', detail: null },
    { bookingId: '2', bookingRef: 'KLNVO2', direction: 'Export', customer: null, status: 'Booked', step: 'vgm', stepLabel: 'Get VGM', dueOn: '2026-12-18', detail: 'SI cut-off' },
    { bookingId: '3', bookingRef: 'KLNVO3', direction: 'Import', customer: 'Bee', status: 'Sailed', step: 'arrival', stepLabel: 'Arrival notice', dueOn: '2026-12-21', detail: null },
    { bookingId: '4', bookingRef: 'KLNVO4', direction: 'Export', customer: 'Cee', status: 'Booked', step: 'cro', stepLabel: 'Send CRO', dueOn: null, detail: null },
    { bookingId: '5', bookingRef: 'KLNVO5', direction: 'Export', customer: 'Dee', status: 'On hold', step: 'hold', stepLabel: 'On hold', dueOn: null, detail: null },
  ];
  const rows = nvoccMyDay(steps, '2026-12-18');
  assert.deepEqual(rows.map((r) => [r.band, r.when]), [['overdue', 'Late'], ['today', 'Today'], ['later', 'Next'], ['later', 'Open']]);
  assert.equal(rows[0].detail, '2 days late · Acme'); assert.equal(rows[2].detail, 'In 3 days · Bee');
  assert.equal(rows[1].link, '/nvocc/KLNVO2'); assert.equal(rows[1].title, 'Get VGM · KLNVO2');
  ok('My day: NVOCC steps join as late, today, next and open, on-hold bookings left out');
}

console.log(`\nKinetic Home: ${n} checks passed`);
