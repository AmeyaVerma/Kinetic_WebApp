// 19 Dec (Ameya: "make sure the system learns this so we dont have to show it again and again"): a BL read before a place was shown for
// its layout is read again with it; a place already used, tried, or a field shown by hand on that file, is not. Run: node tests/booking/bl-learn.test.mjs
import { unusedHints } from '../../src/lib/blTeach.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
const key = 'MEDITERRANEANSHIPPINGCOMPANY'
const read = (x = {}) => ({ containers: [], _layout_key: key, ...x })
const h = (id, field, at = '2026-12-19T12:00:00Z', k = key) => ({ id, layout_key: k, field, created_at: at })
const at = '2026-12-19T10:00:00Z'

eq(unusedHints(read(), at, [h('a', 'voyage')]), ['a'], 'read before the place was shown: read again')
eq(unusedHints(read(), at, [h('a', 'voyage', at, 'SOMEOTHERCARRIERLINESLTD')]), [], 'another layout: nothing')
eq(unusedHints(read({ _taught: [{ field: 'voyage', text: 'AS649R', hint: 'a' }] }), '2026-12-19T13:00:00Z', [h('a', 'voyage')]), [], 'already used')
eq(unusedHints(read({ _taught: [{ field: 'voyage', text: 'AS649R', hint: 'a' }] }), at, [h('a', 'voyage')]), ['a'], 'shown again since the read')
eq(unusedHints(read({ _taught: [{ field: 'voyage', text: 'AS649R' }] }), at, [h('a', 'voyage')]), [], 'shown by hand on this file: left as shown')
eq(unusedHints(read({ _hints_seen: ['a'] }), '2026-12-19T13:00:00Z', [h('a', 'voyage')]), [], 'tried and nothing printed there: not again')
eq(unusedHints(read({ _scanned: true }), at, [h('a', 'voyage')]), [], 'no text at all: nothing')
if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('bl-learn ok')
