// Strategy data numbers (19 Dec 2026). Plain assertions, no framework. Bundled by tests/kinetic/run.mjs.
import {
  customerRhythm, givenPerMonth, shareOfWallet, funnel, freeDaysUsed, freeUseSummary, tradeImbalance, lanes, lastMonths, movers,
  agentCard, fleetByPortBoard, strategyAlerts, gpBy, daysToPay, confirmLagHours, priorPeriod, portKey, concentration, noMoveFor,
} from '../../src/pages/kinetic/strategy/klStrategy.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };
const B = (o) => ({ id: o.id, ref: o.id, direction: 'Export', crossTrade: false, bookingDate: null, partyId: null, partyName: 'Acme', pol: 'NHAVA SHEVA', pod: 'SOHAR', etd: null, eta: null,
  canvassAgentId: null, originAgentId: null, podAgentId: null, businessType: null, nominatedById: null, requestSentAt: null, confirmedAt: null, copySentAt: null, createdAt: null,
  boxes: 1, teu: 1, freeDaysDest: null, line: null, boxNos: [], ...o });

// rhythm and drift
const r = customerRhythm([B({ id: 'a', bookingDate: '2026-09-01' }), B({ id: 'b', bookingDate: '2026-09-11' }), B({ id: 'c', bookingDate: '2026-09-21' })], '2026-10-21');
eq(r[0].usualGap, 10, 'usual gap'); eq(r[0].sinceLast, 30, 'since last'); eq(r[0].drifting, true, 'drift'); ok('a customer past 1.5 times their usual gap is drifting');
eq(customerRhythm([B({ id: 'a', bookingDate: '2026-10-20' })], '2026-10-21')[0].drifting, false, 'one booking'); ok('one booking never drifts');

// share of wallet
eq(givenPerMonth([B({ id: 'a', bookingDate: '2026-12-01', boxes: 6 })], '2026-12-19'), 6, 'given'); eq(shareOfWallet(6, 20), 30, 'sow'); eq(shareOfWallet(6, null), null, 'no cap');
ok('boxes a month and share of wallet');

// funnel
const f = funnel([{ status: 'Won', quoteVersion: 2 }, { status: 'Lost', lossReason: 'rate', quoted: 110, wanted: 100, lostTo: 'X Line' }, { status: 'Open' }].map((e) => ({ id: '', date: '2026-12-01', receivedAt: null, customerId: null, customer: 'Acme', pol: 'A', pod: 'B', agentId: null, agent: '', boxes: 1, lossReason: null, lostTo: null, quoted: null, wanted: null, source: null, quoteVersion: 1, bookingId: null, ...e })), 3);
eq([f.won, f.lost, f.open, f.winRate, f.priceGap, f.requotes], [1, 1, 1, 50, 10, 2], 'funnel'); eq(f.lostTo, [{ name: 'X Line', n: 1 }], 'lost to'); ok('win rate, price gap, re-quotes and lost to');

// free days used
const bk = B({ id: 'k', freeDaysDest: 14 });
const used = freeDaysUsed([bk], [{ bookingId: 'k', key: 'discharge', containerNo: 'X1', day: '2026-06-01' }, { bookingId: 'k', key: 'empty_return', containerNo: 'X1', day: '2026-06-20' }, { bookingId: 'k', key: 'discharge', containerNo: 'X2', day: '2026-06-01' }, { bookingId: 'k', key: 'empty_return', containerNo: 'X2', day: '2026-06-10' }]);
eq(used.map((u) => [u.used, u.onTime]), [[20, false], [10, true]], 'free use'); eq(freeUseSummary(used).onTimePct, 50, 'on time'); ok('free days used counts discharge day to return day');

// imbalance and lanes
const rows = [B({ id: '1', boxes: 5 }), B({ id: '2', pol: 'SOHAR', pod: 'MUNDRA PORT SEZ', boxes: 2, etd: '2026-12-03', eta: '2026-12-06', direction: 'Import' })];
const ti = tradeImbalance(rows);
eq(ti.find((x) => x.port === 'SOHAR').balance, 3, 'sohar collects'); eq(portKey('MUNDRA PORT SEZ'), 'MUNDRA', 'sez'); ok('box balance per port (in minus out)');
eq(lastMonths('2026-12-19', 3), ['2026-10', '2026-11', '2026-12'], 'months'); eq(lastMonths('2026-02-01', 3), ['2025-12', '2026-01', '2026-02'], 'year turn'); ok('last months across a year');
const ln = lanes(rows, [], lastMonths('2026-12-19', 2));
eq(ln.find((l) => l.lane === 'SOHAR → MUNDRA').transitAvg, 3, 'transit'); ok('lane transit');

// movers
const mv = movers([B({ id: 'n', bookingDate: '2026-12-05', boxes: 4 }), B({ id: 'o', bookingDate: '2026-11-05', boxes: 1 })], { from: '2026-12-01', to: '2026-12-31' }, (b) => ({ key: b.partyName, label: b.partyName }));
eq(mv.up[0].change, 3, 'mover'); eq(priorPeriod({ from: '2026-12-01', to: '2026-12-31' }), { from: '2026-10-31', to: '2026-11-30' }, 'prior'); ok('movers compare with the same length before');

// agent card, lag and fleet
const a = agentCard('ag', [B({ id: 'x', canvassAgentId: 'ag', podAgentId: 'ag', requestSentAt: '2026-12-01T10:00:00Z', confirmedAt: '2026-12-01T16:00:00Z' })],
  [{ bookingId: 'x', key: 'discharge', containerNo: 'X', day: '2026-12-01', enteredAt: '2026-12-04T10:00:00Z', by: 'Ravi' }, { bookingId: 'x', key: 'gate_out', containerNo: 'X', day: '2026-11-01', enteredAt: '2026-12-18T10:00:00Z', by: 'Inventory master file (19 Dec)' }],
  [{ containerNo: 'X', outOn: '2026-11-01', backOn: '2026-11-21', days: 20, port: 'SOHAR' }], ['Sohar']);
eq([a.canvassedExport, a.podBookings, a.reportLagAvg, a.turnAvg, a.confirmLag], [1, 1, 3, 20, 6], 'agent'); ok('agent card: canvassed, reporting lag (typed dates only), turn at their ports, confirmation hours');
eq(confirmLagHours(B({ id: 'z', requestSentAt: '2026-12-02T00:00:00Z', confirmedAt: '2026-12-01T00:00:00Z' })), null, 'negative'); ok('a confirmation before the request is not counted');
const boxes = [{ containerNo: 'A', port: 'SOHAR', depot: null, group: 'Available', grade: 'B', lastMoveDay: '2026-10-01', onBooking: false }, { containerNo: 'B', port: 'SOHAR', depot: null, group: 'On water', grade: 'A', lastMoveDay: '2026-10-01', onBooking: true }];
const fb = fleetByPortBoard(boxes, [{ containerNo: 'A', port: 'SOHAR', days: 20 }], [], [], '2026-12-19', 15);
eq([fb[0].total, fb[0].idleLong, fb[0].noMove30, fb[0].grades.B], [2, 1, 1, 1], 'fleet'); eq(noMoveFor(boxes[1], '2026-12-19'), 0, 'on water'); ok('fleet board per port; boxes on the water are not "no move"');
const al = strategyAlerts({ rhythm: r, rows: [], enq: [], capacity: new Map(), fleet: fb, boxes, idleLimit: { boxes: 1, days: 15 }, today: '2026-12-19', agentName: () => 'Agent' });
eq(al.map((x) => x.kind), ['drift', 'idle_port', 'no_move'], 'alerts'); ok('alerts: drift, idle port over the limit, no move 30 days');

// money and concentration
const g = gpBy([B({ id: 'm', boxes: 2 })], [{ bookingId: 'm', type: 'sell', amount: 1000, currency: 'usd' }, { bookingId: 'm', type: 'buy', amount: 600, currency: 'USD' }], () => 'all');
eq([g[0].gp, g[0].gpPerBox, g[0].buyPerBox, g[0].boxes], [400, 200, 300, 2], 'gp'); ok('GP and slot cost per box per currency');
eq(daysToPay([{ invoiceDate: '2026-11-01', paidAt: '2026-11-11T05:00:00Z' }, { invoiceDate: '2026-11-01', paidAt: null }]), { paid: 1, avg: 10, worst: 10 }, 'pay'); ok('days to pay');
eq(concentration([B({ id: '1', partyName: 'A', boxes: 3 }), B({ id: '2', partyName: 'B', boxes: 1 })]), { top1: 75, top5: 100 }, 'conc'); ok('customer concentration');

console.log(`strategy: ${n} checks passed`);
