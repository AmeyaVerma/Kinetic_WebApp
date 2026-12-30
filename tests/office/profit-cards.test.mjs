// The four profit cards (kr/123): what is counted, what is said when something is missing, and the calculation behind each figure.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
const src = fs.readFileSync(new URL('../../src/lib/profitCards.ts', import.meta.url), 'utf8')
const { cardLine, figuresOf, fyWord, monthsWord, periodOf, sheetOf, stepsOf } = await import('data:text/javascript,' + encodeURIComponent(stripTypeScriptTypes(src)))
const b = (o) => ({ id: o.ref, ref: 'A', nv: false, customer: 'TEST', lane: 'X → Y', n: 1, m: '2026-10', sell: null, buy: null, terms: 'Collect', billed: false, sales: 0, bills: 0, freight: 0, gross: null, complete: false, missing: [], ...o })
const d = (o = {}) => ({ from: '2026-04-01', to: '2027-03-01', today: '2026-12-30', usd: 90, fy: 2026, loose: [], expenses: [], no_office: [], no_salary: [], one_paid: [], zoho_loose: { n: 0, inr: 0 }, tax: null, ...o,
  bookings: o.bookings ?? [b({ ref: 'A', sell: 1000, buy: 700, billed: true, sales: 5000, bills: 3000, gross: 2000, complete: true }), b({ ref: 'B', sell: 500, buy: 600, billed: true, sales: 900, freight: 400, gross: 500, complete: true }), b({ ref: 'C', sell: 100, billed: true, sales: 9999, missing: ['Line freight invoice'], gross: 9999 }), b({ ref: 'D' })] })
const rent = { m: '2026-10', name: 'Rent', inr: 1500, k: 'office' }

test('periods are months, a year is April to March', () => {
  assert.deepEqual(periodOf('month', '2027-01-05'), { from: '2027-01-01', to: '2027-01-01' }); assert.deepEqual(periodOf('last', '2027-01-05'), { from: '2026-12-01', to: '2026-12-01' })
  assert.deepEqual(periodOf('fy', '2027-03-31'), { from: '2026-04-01', to: '2027-03-01' }); assert.deepEqual(periodOf('fy', '2027-04-01'), { from: '2027-04-01', to: '2028-03-01' }); assert.deepEqual(periodOf('lastfy', '2026-12-30'), { from: '2025-04-01', to: '2026-03-01' })
  assert.equal(fyWord(2026), '2026-27'); assert.equal(fyWord(2099), '2099-00')
  assert.equal(monthsWord(['2026-10', '2026-04', '2026-05']), 'Apr to May 2026, Oct 2026'); assert.equal(monthsWord(['2026-12', '2027-01']), 'Dec 2026 to Jan 2027')
})
test('ocean freight: only bookings with sell and buy; gross: only with every invoice in', () => {
  const f = figuresOf(d())
  assert.deepEqual([f.ocean.sell, f.ocean.buy, f.ocean.profit, f.ocean.open.length], [1500, 1300, 200, 2])
  assert.deepEqual([f.gross.sales, f.gross.purchase, f.gross.profit, f.gross.open.length, f.gross.none.length], [5900, 3400, 2500, 1, 1])
})
test('a cost on no booking is in the gross, one without a rate is not', () => {
  const f = figuresOf(d({ loose: [{ name: 'Empty moves', m: '2026-10', sales: 0, bills: 300, gross: -300, complete: true, missing: [] }, { name: 'Repairs', m: '2026-10', sales: 0, bills: 0, gross: 0, complete: false, missing: ['Exchange rate'] }] }))
  assert.equal(f.gross.profit, 2200); assert.equal(f.gross.looseOpen.length, 1)
})
test('no expense entered: the net profit is not known, never the gross again', () => {
  const f = figuresOf(d({ tax: { rate: 25, by: null, at: '' } }))
  assert.equal(f.net.profit, null); assert.equal(f.pat.profit, null); assert.equal(cardLine('net', f).value, null); assert.match(cardLine('net', f).sub, /No expense or salary/)
})
test('net and tax, no tax on a loss, nothing after tax without a rate', () => {
  const tax = { rate: 25, by: 'TEST', at: '2026-12-30' }
  let f = figuresOf(d({ expenses: [rent], tax })); assert.deepEqual([f.net.profit, f.pat.tax, f.pat.profit], [1000, 250, 750])
  f = figuresOf(d({ expenses: [{ ...rent, inr: 4000 }], tax })); assert.deepEqual([f.net.profit, f.pat.tax, f.pat.profit], [-1500, 0, -1500])
  f = figuresOf(d({ expenses: [rent] })); assert.equal(f.pat.profit, null); assert.equal(cardLine('pat', f).sub, 'Tax rate is not set')
})
test('an empty period says so', () => { const f = figuresOf(d({ bookings: [] })); for (const k of ['ocean', 'gross', 'net', 'pat']) assert.equal(cardLine(k, f).value, null) })
test('what is not entered is named, and one person\'s salary is never given away', () => {
  const g = figuresOf(d({ expenses: [rent], no_office: ['2026-11'], no_salary: ['2026-10', '2026-11'], one_paid: ['2026-11'] })).net.gaps
  assert.equal(g.length, 3); assert.match(g[1], /Oct 2026\.$/)
})
test('every calculation adds up, and the sheets carry the same figures', () => {
  const data = d({ expenses: [rent], tax: { rate: 25, by: null, at: '' } }), f = figuresOf(data)
  for (const k of ['ocean', 'gross', 'net', 'pat']) {
    let run = 0
    for (const s of stepsOf(k, f)) { if (s.kind === 'total') assert.equal(run, s.value, `${k}: ${s.label}`); else run += s.kind === 'less' ? -s.value : s.value }
    const sh = sheetOf(k, data, f, 'April 2026 to March 2027')
    assert.equal(sh.rows.length, sh.rowKinds.length); for (const r of sh.rows) assert.equal(r.length, sh.cols.length)
  }
  assert.deepEqual(sheetOf('gross', data, f, '').rows[2].slice(4, 7), ['5900', '3400', '2500'])
  assert.equal(sheetOf('gross', data, f, '').rows.at(-1)[6], '', 'no profit on a booking that is not counted')
})
