// Kinetic Home counts (audit rows 006 and 007, 17 Dec). Plain assertions, no framework; bundled and run by tests/home/run.mjs.
import {
  HOME_APPROVAL_KEEP, HOME_APPROVAL_OFF, isImportantApproval, isTestLogin, homeApprovals, boxCounts, fleetByPort, boxesOutTooLong,
  freeDaysEndingSoon, nvoccCounts, arrivingCard, hazNoMsds, expiredCros, refList,
} from '../../src/pages/kinetic/klHome.ts';
import { lastMoveGroup, lastMoveState } from '../../src/pages/kinetic/klFleet.ts';

const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
  ok(v) { if (!v) throw new Error('expected truthy'); },
  deepEqual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
};
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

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
  assert.deepEqual(boxesOutTooLong(boxes, dnd), ['B1', 'F1']); ok('boxes out too long: running clocks over free days plus fleet boxes out past free days, each once');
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
  assert.deepEqual(hazNoMsds(rows).map((r) => r.id), ['02']); ok('hazardous bookings without MSDS');
  assert.deepEqual(arrivingCard(0, 5), { value: null, note: 'ETA not set on 5 bookings' });
  assert.deepEqual(arrivingCard(0, 0), { value: 0, note: 'Port ETA within 7 days' });
  assert.deepEqual(arrivingCard(2, 1), { value: 2, note: 'Port ETA within 7 days · ETA not set on 1 booking' });
  ok('arriving card says "ETA not set on N" instead of 0 (K-F59)');
  const cros = [
    { id: 'c1', bookingId: '01', status: 'Issued', validUntil: '2026-12-10', voided: false },
    { id: 'c2', bookingId: '01', status: 'Issued', validUntil: '2026-12-11', voided: false },
    { id: 'c3', bookingId: '02', status: 'Issued', validUntil: '2026-12-01', voided: false },
    { id: 'c4', bookingId: '04', status: 'Issued', validUntil: '2026-12-25', voided: false },
    { id: 'c5', bookingId: '04', status: 'Container picked up', validUntil: '2026-12-01', voided: false },
    { id: 'c6', bookingId: '06', status: 'Issued', validUntil: '2026-12-01', voided: false },
    { id: 'c7', bookingId: '03', status: 'Issued', validUntil: '2026-12-01', voided: true },
  ];
  const open = new Set(rows.filter((r) => !r.cancelled && r.status !== 'Closed').map((r) => r.id));
  assert.deepEqual(expiredCros(cros, new Set(['c3']), open, today), ['01']);
  ok('expired CROs: past valid date, still Issued, nothing picked up, booking open; one line per booking');
}
assert.equal(refList(['a', 'b']), 'a, b');
assert.equal(refList(['a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more'); ok('reference list shortens after three');

console.log(`\nKinetic Home: ${n} checks passed`);
