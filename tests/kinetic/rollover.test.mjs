// Roll-over (change 7, 19 Dec): the form check, the one-line wording and the report grouping. Bundled by tests/kinetic/run.mjs.
import { rollProblem, vesselChange, daysWord, rollupBy, ROLL_REASONS } from '../../src/pages/kinetic/klRolloverRules.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

const f = { newVessel: 'MSC BELLA', reason: 'No space', reasonGroup: 'Line/Agent', atKind: 'POL', atPort: 'Nhava Sheva', newEtd: '2026-12-22', newEta: '2027-01-10' };
eq(rollProblem(f), null, 'good form');
eq(rollProblem({ ...f, newVessel: ' ' }), 'Pick the new vessel.', 'no vessel');
eq(rollProblem({ ...f, reason: '' }), 'Pick the reason.', 'no reason');
eq(rollProblem({ ...f, atKind: 'Transhipment', atPort: '' }), 'Type the transhipment port.', 'no ts port');
eq(rollProblem({ ...f, newEta: '2026-12-20' }), 'The new ETA at POD is before the new ETD.', 'eta before etd');
ok('roll-over form check');

eq(ROLL_REASONS.Customer, ['Cargo not ready', 'Documents late', 'Customs hold'], 'customer reasons');
eq(ROLL_REASONS['Line/Agent'], ['No space', 'Overbooking', 'Port omission', 'No equipment'], 'line reasons');
ok('reasons are the approved list');

eq(vesselChange({ oldVessel: 'MSC ANNA', oldVoyage: '214W', newVessel: 'MSC BELLA', newVoyage: '220W' }), 'MSC ANNA 214W to MSC BELLA 220W', 'change');
eq(vesselChange({ oldVessel: null, oldVoyage: null, newVessel: 'X', newVoyage: null }), 'No vessel to X', 'no old');
eq([daysWord(7), daysWord(1), daysWord(0), daysWord(-2), daysWord(null)], ['+7 days', '+1 day', 'Same day', '2 days earlier', ''], 'days');
ok('one-line wording');

const r = (x) => ({ reasonGroup: 'Line/Agent', reason: 'No space', daysAdded: 7, agentId: 'a1', shippingLine: 'MSC', ...x });
const rows = [r({}), r({ daysAdded: 3 }), r({ reasonGroup: 'Customer', reason: 'Documents late', daysAdded: null }), r({ shippingLine: 'CMA', agentId: 'a2', daysAdded: 1 })];
const byLine = rollupBy(rows, (x) => x.shippingLine);
eq(byLine.map((g) => [g.name, g.count, g.customer, g.lineAgent, g.days, g.avgDays]), [['MSC', 3, 1, 2, 10, 5], ['CMA', 1, 0, 1, 1, 1]], 'by line');
eq(rollupBy([r({ shippingLine: '' })], (x) => x.shippingLine)[0].name, 'Not set', 'blank key');
ok('report grouping: counts, customer vs line or agent, days added and average (unknown days left out)');

console.log(`roll-over: ${n} checks passed`);
