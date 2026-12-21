// Surrender tracker ordering and lists (2460, 21 Dec). Bundled by tests/kinetic/run.mjs.
import { sortSurrenders, surrenderView } from '../../src/pages/kinetic/klSurrenderRules.ts';
const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const r = (bookingRef, state, eta) => ({ bookingRef, state, eta });
const sorted = sortSurrenders([r('A', 'Done', '2026-12-01'), r('B', 'Waiting for agent', '2026-12-20'), r('C', 'Send to agent', '2026-12-30'), r('D', 'Send to agent', '2026-12-25'), r('E', 'Waits payment', null)]);
eq(sorted.map((x) => x.bookingRef), ['D', 'C', 'E', 'B', 'A'], 'work first, nearest ETA first');
console.log('ok  surrender rows: what needs a hand first, then waits, then done');
eq(['Original out', 'Waits payment', 'Send to agent', 'Waiting for agent', 'DO pending', 'Done'].map(surrenderView), ['originals', 'open', 'open', 'open', 'open', 'done'], 'views');
console.log('ok  surrender lists: open, done, originals out');
