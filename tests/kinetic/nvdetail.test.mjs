// NVOCC booking page rules (17 Dec build, audit rows 010-013). Plain assertions; bundled by nvdetail.run.mjs.
import {
  klNextStep, croState, currentCro, nextCroVersion, croIssueProblem, boxPickerFilter, isoContainerProblem, sizeGroupOf,
  containerRowsProblem, datesOrderProblem, legsProblem, hblNumber, msdsMissing, historyLabel, boxCountOf, boxLine, ddmmyyyy,
} from '../../src/components/kinetic/klBookingRules.ts';

let n = 0, failed = 0;
const t = (name, fn) => { n++; try { fn(); } catch (e) { failed++; console.error(`FAIL ${name}: ${e.message}`); } };
const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (v, m = 'expected truthy') => { if (!v) throw new Error(m); };

const today = '2026-12-17';
const cro = (o = {}) => ({ id: 'c1', croNo: 'K_CRO_1X40', sizeGroup: '40HC', qty: 1, depotId: 'd1', validUntil: '2026-12-20', status: 'Issued', voidedAt: null, version: 1, ...o });

// next step
t('booked export, no CRO, surveyor missing', () => eq(klNextStep({ status: 'Booked', direction: 'Export', hasSurveyor: false, hasEmptyYard: true }).label, 'Add the surveyor, then issue the CRO'));
t('booked export, both missing', () => eq(klNextStep({ status: 'Booked', direction: 'Export' }).label, 'Add the surveyor and empty yard, then issue the CRO'));
t('booked export, ready for CRO', () => eq(klNextStep({ status: 'Booked', direction: 'Export', hasSurveyor: true, hasEmptyYard: true }).label, 'Issue CRO to depot'));
t('CRO expired -> re-issue', () => { const s = klNextStep({ status: 'CRO issued', direction: 'Export', cro: { state: 'Expired', validUntil: '2026-08-10' } }); eq(s.label, 'Re-issue CRO (expired 10/08/2026)'); eq(s.tone, 'warn'); eq(s.tab, 'container'); });
t('CRO live, boxes short', () => eq(klNextStep({ status: 'CRO issued', direction: 'Export', qty: 2, allocated: 0, cro: { state: 'Live', validUntil: null } }).label, 'Allocate boxes (0 of 2)'));
t('CRO live, all allocated', () => eq(klNextStep({ status: 'CRO issued', direction: 'Export', qty: 2, allocated: 2, cro: { state: 'Live', validUntil: null } }).label, 'Wait for empty pick-up'));
t('import booked', () => eq(klNextStep({ status: 'Booked', direction: 'Import' }).label, 'Attach boxes from the manifest'));
// test of the join, 26 Dec: the list asks for the same thing as the booking page and My work
t('gated in, no House BL made', () => eq(klNextStep({ status: 'Gated in', direction: 'Export', hasHbl: false }).label, 'Make the HBL draft'))
t('sailing day passed', () => eq(klNextStep({ status: 'BL approved', direction: 'Export', allocated: 2, sailDue: true }).label, 'Did it sail? Enter the date'))
t('DO is out', () => eq(klNextStep({ status: 'Arrived', direction: 'Import', doOut: true }).label, 'Enter the delivery dates'))
t('the list has not read what the DO waits for', () => eq(klNextStep({ status: 'Arrived', direction: 'Import' }).label, 'Get the DO ready and issue it'))
t('import arrived, gate closed', () => eq(klNextStep({ status: 'Arrived', direction: 'Import', releaseOpen: false }).tab, 'invoicing'));
t('import arrived, gate open', () => eq(klNextStep({ status: 'Arrived', direction: 'Import', releaseOpen: true }).label, 'Issue the DO'));
t('hold wins', () => eq(klNextStep({ status: 'CRO issued', direction: 'Export', onHold: true }).tone, 'stop'));
t('cancelled', () => eq(klNextStep({ status: 'Booked', direction: 'Export', cancelled: true }).label, 'Nothing: the booking is cancelled'));
t('msds missing never blocks', () => eq(klNextStep({ status: 'Booked', direction: 'Export', hasSurveyor: true, hasEmptyYard: true, msdsMissing: true }).label, 'Issue CRO to depot'));

// CRO
t('cro live', () => eq(croState(cro(), [], today), 'Live'));
t('cro expired', () => eq(croState(cro({ validUntil: '2026-08-01' }), [], today), 'Expired'));
t('cro valid till today is live', () => eq(croState(cro({ validUntil: today }), [], today), 'Live'));
t('cro used once a box left', () => eq(croState(cro({ validUntil: '2026-08-01' }), [{ croId: 'c1', pickedAt: '2026-07-30', releasedAt: null, releaseReason: null }], today), 'Used'));
t('swapped box does not count as used', () => eq(croState(cro({ validUntil: '2026-08-01' }), [{ croId: 'c1', pickedAt: '2026-07-30', releasedAt: '2026-07-31', releaseReason: 'swapped' }], today), 'Expired'));
t('cro void', () => eq(croState(cro({ voidedAt: '2026-12-01' }), [], today), 'Void'));
t('current cro = newest open version', () => eq(currentCro([cro({ id: 'a', version: 1, voidedAt: 'x' }), cro({ id: 'b', version: 2 }), cro({ id: 'c', version: 3, voidedAt: 'y' })]).id, 'b'));
t('next CRO version counts the voided ones of the type', () => { const l = [cro({ id: 'a', sizeGroup: '20GP', version: 1, voidedAt: 'x' }), cro({ id: 'b', sizeGroup: '20GP', version: 2, voidedAt: 'x' }), cro({ id: 'c', sizeGroup: '40HC', version: 5 })]; eq(nextCroVersion(l, '20gp'), 3); eq(nextCroVersion([], '20GP'), 1) });
t('cro needs depot, date, qty, surveyor, yard', () => eq(croIssueProblem({ depotId: null, validUntil: null, qty: 0, surveyorId: null, emptyYardId: null, today }), 'Add the depot, the valid-till date, how many boxes, the surveyor and the empty yard before the CRO goes out.'));
t('cro past date refused', () => ok(/passed/.test(croIssueProblem({ depotId: 'd', validUntil: '2026-12-01', qty: 1, surveyorId: 's', emptyYardId: 'y', today }))));
t('cro ok', () => eq(croIssueProblem({ depotId: 'd', validUntil: '2026-12-20', qty: 1, surveyorId: 's', emptyYardId: 'y', today }), null));

// release gate

// box picker
const fleet = [
  { containerNo: 'KLCU4000001', size: '40', type: 'HC', fleetStatus: 'available', depotId: 'd1', bookingId: null },
  { containerNo: 'KLCU4000002', size: '40', type: 'HC', fleetStatus: 'available', depotId: 'd2', bookingId: null },
  { containerNo: 'KLCU2000003', size: '20', type: 'GP', fleetStatus: 'available', depotId: 'd1', bookingId: null },
  { containerNo: 'KLCU4000004', size: '40', type: 'HC', fleetStatus: 'damaged', depotId: 'd1', bookingId: null },
  { containerNo: 'KLCU4000005', size: '40', type: 'HC', fleetStatus: 'available', depotId: 'd1', bookingId: 'b9' },
  { containerNo: 'KLCU4000006', size: '40', type: 'HC', fleetStatus: 'available', depotId: 'd1', bookingId: null },
];
t('picker: free, at depot, same type, not M&R', () => eq(boxPickerFilter(fleet, { depotId: 'd1', sizeGroup: '40HC', inMnr: new Set(['KLCU4000006']) }).map((b) => b.containerNo), ['KLCU4000001']));
t('picker: a box on a live booking is not offered', () => eq(boxPickerFilter(fleet, { depotId: 'd1', sizeGroup: '40HC', allocated: new Set(['KLCU4000001']) }).map((b) => b.containerNo).includes('KLCU4000001'), false));
t('picker: no depot given lists every depot', () => eq(boxPickerFilter(fleet, { depotId: null, sizeGroup: '40HC' }).length, 3));

// container numbers and rows
t('iso ok', () => eq(isoContainerProblem('CSQU3054383'), null));
t('iso bad digit', () => ok(/check digit/.test(isoContainerProblem('CSQU3054384'))));
t('iso bad shape', () => ok(/four letters/.test(isoContainerProblem('ABC123'))));
t('size groups', () => { eq(sizeGroupOf(null, '40HC'), '40HC'); eq(sizeGroupOf(null, '20 ft dry'), '20GP'); eq(sizeGroupOf(null, '40 ft OT'), '40OT'); eq(sizeGroupOf('44', ''), ''); eq(sizeGroupOf('40', 'HC'), '40HC'); });
t('rows: type mismatch', () => ok(/does not match/.test(containerRowsProblem([{ containerNo: '', containerType: '20 ft dry' }], { containerType: '40HC', count: 1 }))));
t('rows: count mismatch', () => ok(/for 2 boxes but 1 row is listed/.test(containerRowsProblem([{ containerNo: '' }], { containerType: '40HC', count: 2 }))));
t('legs: arrival before sailing', () => ok(/before the sailing/.test(legsProblem([{ vesselName: 'A', etdOrigin: '2026-08-10', etaDestination: '2026-08-05' }]))));
t('legs: second leg sails early', () => ok(/before the leg before/.test(legsProblem([{ etdOrigin: '2026-08-01', etaDestination: '2026-08-10' }, { etdOrigin: '2026-08-08', etaDestination: '2026-08-20' }]))));
t('legs: fine', () => eq(legsProblem([{ etdOrigin: '2026-08-01', etaDestination: '2026-08-10' }, { etdOrigin: '2026-08-11', etaDestination: '2026-08-20' }]), null));
t('rows: no rows yet is fine', () => eq(containerRowsProblem([], { containerType: '40HC', count: 2 }), null));
t('rows: pickup without number', () => ok(/box number before/.test(containerRowsProblem([{ containerNo: '', pickupDate: '2026-08-10' }], { containerType: '40HC', count: 1 }))));
t('rows: bad number', () => ok(/check digit/.test(containerRowsProblem([{ containerNo: 'CSQU3054384' }], { containerType: '40HC', count: 1 }))));
t('rows: fine', () => eq(containerRowsProblem([{ containerNo: 'CSQU3054383', containerType: '40HC', pickupDate: '2026-08-01', gateIn: '2026-08-03' }], { containerType: '40HC', count: 1 }), null));
t('dates out of order', () => ok(/arrival date \(10\/08\/2026\) is before the sailing date/.test(datesOrderProblem({ onBoard: '2026-08-12', arrival: '2026-08-10' }))));
t('dates in order', () => eq(datesOrderProblem({ pickup: '2026-08-01', gateIn: '2026-08-02', onBoard: '2026-08-05', arrival: '2026-08-20' }), null));

// HBL, haz, free days, labels, boxes
t('hbl from BL record first', () => eq(hblNumber([{ role: 'House', status: 'Draft', blNumber: 'KLMTD2627000015' }], 'KLHBL250026'), 'KLMTD2627000015'));
t('hbl falls back to booking', () => eq(hblNumber([{ role: 'House', status: 'Cancelled', blNumber: 'X' }, { role: 'Master', status: 'Issued', blNumber: 'M' }], 'KLHBL250026'), 'KLHBL250026'));
t('msds missing', () => { eq(msdsMissing('Haz', null), true); eq(msdsMissing('Haz', 'x/msds.pdf'), false); eq(msdsMissing('Non-Haz', null), false); });
t('history labels plain', () => { eq(historyLabel('booking_party_id'), 'Booking party'); eq(historyLabel('etd'), 'ETD'); eq(historyLabel('some_other_id'), 'Some other'); });
t('box count source', () => { eq(boxCountOf('2', 1), 2); eq(boxCountOf(null, 1), 1); eq(boxCountOf('', 0), 0); });
t('box line', () => { eq(boxLine(2, '40HC', '44'), '2 x 40HC'); eq(boxLine(1, '20 ft OT', '3'), '1 x 20OT'); });
t('ddmmyyyy', () => { eq(ddmmyyyy('2025-05-13T08:33:00+05:30'), '13/05/2025'); eq(ddmmyyyy(null), ''); });

console.log(`nvdetail: ${n - failed} of ${n} passed`);
if (failed) process.exit(1);
