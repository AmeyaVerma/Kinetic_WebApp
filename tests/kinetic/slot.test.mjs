// Slot cost per NVOCC booking (21 Dec, SQL 2510): box counts, totals and the real margin. Bundled by tests/kinetic/run.mjs.
import { slotBoxType, slotBoxCounts, slotTotals, isSlotLine, realMargin } from '../../src/pages/kinetic/klSlotRules.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

eq(['20GP', '20 HD', '20', '40REF', '40 hc', '40RF', "20'", ''].map(slotBoxType), ['20GP', '20GP', '20GP', '40RF', '40HC', '40RF', '20GP', 'BOX'], 'box types');
ok('box types read the way the booking types them');

eq(slotBoxCounts({ containerType: '20GP', containerQty: 3, containerDetails: [] }), [{ boxType: '20GP', boxes: 3 }], 'type x qty');
eq(slotBoxCounts({ containerType: '20GP', containerQty: 9, containerDetails: [{ containerType: '20GP', containerNo: 'A' }, { containerType: '40RF', containerNo: 'B' }, { containerType: '', containerNo: '' }] }),
  [{ boxType: '20GP', boxes: 1 }, { boxType: '40RF', boxes: 1 }], 'rows win and blank rows are skipped');
eq(slotBoxCounts({ containerType: '20GP', containerQty: 0 }), [], 'no boxes');
ok('boxes come from the container rows, else type x quantity');

eq(slotTotals([{ boxes: 3, rate: 150.5, currency: 'usd' }, { boxes: 1, rate: 300, currency: 'USD' }, { boxes: 2, rate: 5000, currency: 'INR' }]), { USD: 751.5, INR: 10000 }, 'totals');
ok('slot totals per currency');

eq([isSlotLine('Slot cost 20GP - X'), isSlotLine('slot cost 40RF'), isSlotLine('Ocean slot'), isSlotLine(null)], [true, true, false, false], 'slot lines');
const usdEq = (v, c) => (c === 'INR' ? v / 84 : v);
const lines = [
  { type: 'sell', amount: 1200, currency: 'USD', name: 'Ocean freight' },
  { type: 'buy', amount: 450, currency: 'USD', name: 'Slot cost 20GP - X' },
  { type: 'buy', amount: 8400, currency: 'INR', name: 'THC' },
];
const r = realMargin(lines, usdEq, 3);
eq([r.sell, r.slot, r.otherBuy, r.margin, r.slotSaved, r.perBox, Math.round(r.pct)], [1200, 450, 100, 650, true, 650 / 3, 54], 'real margin');
const r2 = realMargin(lines.filter((l) => !isSlotLine(l.name)), usdEq, 0);
eq([r2.slotSaved, r2.margin, r2.perBox], [false, 1100, null], 'no slot yet');
ok('real margin = sell - slot - other buy, per box and % of sell; no slot is flagged');

console.log(`slot: ${n} groups passed`);
