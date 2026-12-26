// BL pending (change 11, 19 Dec): which NVOCC bookings wait on a BL, and which are red. Bundled by tests/kinetic/run.mjs.
import { klBlPendingOf, klBlPendingRows, klBlPendingCount, klBlTypeOf, klExportActions, klEtaPod, KL_BL_DONE_KEY } from '../../src/pages/kinetic/klBlPendingRules.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };
const today = '2026-12-19';
const base = {
  id: 'b1', ref: 'KLNVO2627000063', direction: 'Export', customer: 'Acme', status: 'Sailed', cancelled: false,
  eta: '2026-12-30', legEta: null, etd: '2026-12-10', hblNo: null, mblNo: null, hblDate: null, mblDate: null, arrivalDate: null, shippedOnBoard: null,
  bls: [], ticks: {}, doHblOk: false, doLineOk: false, doIssued: false, sailedOn: '2026-12-10', arrivedOn: null, boxesDone: false,
};
const hbl = (x = {}) => ({ role: 'House', blNumber: 'KLMTD2627000010', blType: 'Original', status: 'Issued', issuedAt: '2026-12-11T10:00:00+05:30', ...x });
const mbl = (x = {}) => ({ role: 'Master', blNumber: 'MSCU123', blType: 'Seaway', status: 'Issued', issuedAt: '2026-12-12T10:00:00+05:30', ...x });

// types
eq([klBlTypeOf('Original'), klBlTypeOf('Surrender'), klBlTypeOf('RFS'), klBlTypeOf('Seaway'), klBlTypeOf('Draft'), klBlTypeOf(null)], ['OBL', 'Telex', 'Telex', 'Seaway', 'Not set', 'Not set'], 'types');
eq(klExportActions('Seaway'), ['seaway', 'surrendered', 'telex'], 'seaway first'); eq(klExportActions('Not set')[0], 'surrendered', 'default');
ok('BL type words and the action that fits it first');
eq(klEtaPod({ eta: '2026-12-30', legEta: '2026-12-28T00:00:00Z' }), '2026-12-28', 'leg wins'); eq(klEtaPod({ eta: '2026-12-30', legEta: null }), '2026-12-30', 'booking eta');
ok('ETA POD is the last leg ETA, else the booking ETA');

// export: draft HBL never pending; issued HBL pending; MBL from the line too
eq(klBlPendingOf({ ...base, bls: [hbl({ status: 'Draft' })] }, today).length, 0, 'draft');
let r = klBlPendingOf({ ...base, bls: [hbl(), mbl()] }, today);
eq(r.map((x) => [x.kind, x.type, x.status, x.blNos, x.daysPending, x.red]), [
  ['hbl', 'OBL', 'Issued, not surrendered', ['KLMTD2627000010'], 8, false],
  ['mbl', 'Seaway', 'Issued, seaway not released', ['MSCU123'], 7, false],
], 'export rows');
ok('export: an issued HBL and the MBL each wait until surrendered, telexed or seaway released');
eq(klBlPendingOf({ ...base, bls: [hbl(), mbl()], ticks: { [KL_BL_DONE_KEY.hbl]: '2026-12-18' } }, today).map((x) => x.kind), ['mbl'], 'hbl done');
eq(klBlPendingOf({ ...base, bls: [hbl({ status: 'Cancelled' })] }, today).length, 0, 'cancelled bl');
ok('a marked or cancelled BL drops');

// export red: from 3 days before ETA POD
eq(klBlPendingOf({ ...base, eta: '2026-12-23', bls: [hbl()] }, today)[0].red, false, '4 days out');
eq(klBlPendingOf({ ...base, eta: '2026-12-22', bls: [hbl()] }, today)[0].redWhy, 'Arrives in 3 days', '3 days out');
eq(klBlPendingOf({ ...base, eta: '2026-12-15', bls: [hbl()] }, today)[0].redWhy, 'Past ETA POD', 'past');
eq(klBlPendingOf({ ...base, eta: null, bls: [hbl()] }, today)[0].red, false, 'no eta');
ok('export rows go red 3 days before ETA POD');

// old bookings with no bls rows: HBL number plus the release tick or HBL date
eq(klBlPendingOf({ ...base, hblNo: 'KLMTD1', hblDate: '2026-12-11' }, today).map((x) => [x.kind, x.type, x.since]), [['hbl', 'Not set', '2026-12-11']], 'legacy hbl');
eq(klBlPendingOf({ ...base, hblNo: 'KLMTD1' }, today).length, 0, 'number only');
eq(klBlPendingOf({ ...base, mblNo: 'MSCU9', ticks: { lc_mbl_received: '2026-12-12' } }, today).map((x) => x.kind), ['mbl'], 'mbl tick');
ok('bookings loaded from the old software count from their HBL date or Lifecycle tick');

// never: cancelled, closed, boxes all delivered or back
for (const [label, x] of [['cancelled', { cancelled: true }], ['closed status', { status: 'Closed' }], ['every empty back', { status: 'Empty returned' }], ['close tick', { ticks: { lc_close: '2026-12-18' } }], ['boxes done', { boxesDone: true }]]) {
  eq(klBlPendingOf({ ...base, bls: [hbl()], ...x }, today).length, 0, label);
}
ok('cancelled, closed and finished bookings never show');

// import
const imp = { ...base, id: 'b2', ref: 'KLNVO2627000064', direction: 'Import', customer: 'Consignee', eta: '2026-12-25', etd: '2026-12-01', sailedOn: '2026-12-01' };
r = klBlPendingOf({ ...imp, bls: [hbl(), mbl({ blType: 'Original' })] }, today);
eq(r.map((x) => [x.kind, x.type, x.status, x.red, x.actions]), [
  ['obl', 'OBL', 'OBL not handed in', false, ['obl_received']],
  ['line_mbl', 'OBL', 'Line MBL not released', false, ['line_released']],
], 'import rows');
ok('import: OBL not handed in and line MBL not released');
eq(klBlPendingOf({ ...imp, bls: [hbl()], arrivedOn: '2026-12-18' }, today)[0].redWhy, 'Vessel arrived', 'arrived mark');
eq(klBlPendingOf({ ...imp, bls: [hbl()], eta: '2026-12-19' }, today)[0].red, true, 'eta today');
eq(klBlPendingOf({ ...imp, bls: [hbl()], arrivedOn: '2026-12-18' }, today)[1].red, false, 'line mbl not red');
ok('import OBL goes red on arrival');
eq(klBlPendingOf({ ...imp, bls: [hbl({ blType: 'Seaway' })] }, today).map((x) => x.kind), ['line_mbl'], 'seaway hbl');
eq(klBlPendingOf({ ...imp, bls: [hbl()], doHblOk: true, doLineOk: true }, today).length, 0, 'do desk ticks');
eq(klBlPendingOf({ ...imp, bls: [hbl()], doIssued: true }, today).length, 0, 'do issued');
eq(klBlPendingOf({ ...imp, bls: [hbl()], ticks: { lc_obl_received: '2026-12-19', lc_mbl_line_released: '2026-12-19' } }, today).length, 0, 'marked');
eq(klBlPendingOf({ ...imp, etd: '2026-12-28', sailedOn: null, bls: [] }, today).length, 0, 'not sailed, no BL');
ok('import: seaway HBL needs no OBL; the DO desk ticks, an issued DO and the Lifecycle ticks clear it');

// order and counts
const rows = klBlPendingRows([{ ...base, eta: '2027-01-10', bls: [hbl()] }, { ...imp, bls: [hbl()], arrivedOn: '2026-12-18' }], today);
eq(rows.map((x) => `${x.ref}:${x.kind}`), ['KLNVO2627000064:obl', 'KLNVO2627000064:line_mbl', 'KLNVO2627000063:hbl'], 'order');
eq(klBlPendingCount(rows), { n: 3, red: 1, export: 1, import: 2 }, 'count');
ok('red first, then the soonest ETA POD; Home counts rows and red rows');
console.log(`kinetic BL pending: ${n} passed`);
