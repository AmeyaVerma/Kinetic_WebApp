// Import TEU = 0 fix (change 28): the size is read wherever it sits, ISO codes count, and the booking's own size covers untyped containers.
import { teuOfType, teuOfBooking } from '../../src/components/reports/ops/teu.ts'
let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, JSON.stringify(a), '!=', JSON.stringify(b)); bad++ } }
for (const [t, k] of [['20GP', 1], ["20'", 1], ['40HC', 2], ["40'HC", 2], ['HC40', 2], ['1x40 HC', 2], ['45HC', 2], ['22G1', 1], ['42G1', 2], ['45G1', 2], ['45R1', 2], ['L5G1', 2], ['20 FT', 1], ['', 0], [null, 0], ['HC', 0], ['120', 0], ['400', 0]]) eq(teuOfType(t), k, `type ${t}`)
// typed rows only
eq(teuOfBooking({ rows: [{ t: '40HC', n: 2 }, { t: '20GP', n: 1 }], count: '3', size: '', type: '' }), { containers: 3, teu: 5, teu20: 1, teu40: 2, unsized: 0 }, 'typed rows')
// import: no container rows yet, the booking carries "2" and "40" -> 4 TEU (the old tab showed 0)
eq(teuOfBooking({ rows: [], count: '2', size: '40', type: 'HC' }), { containers: 2, teu: 4, teu20: 0, teu40: 2, unsized: 0 }, 'booking size only')
// import: container rows with no size, the booking says 20GP
eq(teuOfBooking({ rows: [{ t: '', n: 3 }], count: '3', size: '', type: '20GP' }), { containers: 3, teu: 3, teu20: 3, teu40: 0, unsized: 0 }, 'untyped rows, booking type')
// ISO codes from the arrival notice
eq(teuOfBooking({ rows: [{ t: '45G1', n: 1 }, { t: '22G1', n: 2 }], count: '', size: '', type: '' }), { containers: 3, teu: 4, teu20: 2, teu40: 1, unsized: 0 }, 'iso codes')
// nothing tells the size: counted as containers, not as TEU
eq(teuOfBooking({ rows: [], count: '2 containers', size: '', type: '' }), { containers: 2, teu: 0, teu20: 0, teu40: 0, unsized: 2 }, 'unsized')
if (bad) process.exit(1)
console.log('report TEU: ok')
