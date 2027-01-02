// The reefer locals sheet: which bookings show it, what applies to every booking, amounts as typed, and the list under "Are you sure?"
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const load = (f, map = {}) => { let js = ts.transpileModule(readFileSync(new URL(`../../src/lib/${f}`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  for (const [k, v] of Object.entries(map)) js = js.replaceAll(`'${k}'`, `'${v}'`); return 'data:text/javascript;base64,' + Buffer.from(js).toString('base64') }
const none = 'data:text/javascript,export const supabase = null; export const portShown = (x) => x; export const farOff = () => false; export const LARGE_FIRST_RATE = 5e5'
const { reeferBoxes, everyBooking, sumWords, typedAmount, sheetDiff, withChanges } = await import(load('reeferLocals.ts', { './localWords': load('localWords.ts', {}), './supabaseClient': none, './localCharges': load('localCharges.ts', { './supabaseClient': none, './portDisplay': none, './typedChecks': none }) }))
const p = 'NHAVA SHEVA'
for (const type of ['40RF', '40RH', '40REF', '40 ft reefer', '40 ft HC reefer', "40'RF"]) assert.equal(reeferBoxes({ pol: p, type, count: 3 }), 3, type)
for (const type of ['20RF', '40HC', '40GP', '40FR', '40OT', '20 ft reefer', '40 ft dry', '']) assert.equal(reeferBoxes({ pol: p, type, count: 3 }), 0, type)
assert.equal(reeferBoxes({ pol: 'Jawaharlal Nehru (Nhava Sheva)', size: '40', type: 'RF', count: '2' }), 2)
assert.equal(reeferBoxes({ pol: p, type: '40RF', count: 1, importing: true }), 0); assert.equal(reeferBoxes({ pol: 'MUNDRA', type: '40RF', count: 1 }), 0)
assert.equal(reeferBoxes({ pol: p, type: '40HC', types: [{ t: '40RF', n: 2 }, { t: '40HC', n: 5 }] }), 2)
const rows = [{ key: 'thc', name: 'THC', amount: 48500, currency: 'INR', per: 'container', main: true }, { key: 'a', name: 'BL 1-5', amount: 5500, currency: 'INR', per: 'bl', main: true, from: 1, to: 5 }, { key: 'b', name: 'BL 6+', amount: 8000, currency: 'INR', per: 'bl', main: true, from: 6 },
  { key: 's', name: 'Seal', amount: 10, currency: 'USD', per: 'container', main: true }, { key: 'x', name: 'Switch', amount: 200, currency: 'USD', per: 'bl' }, { key: 'pl', name: 'Plug-in', amount: null, currency: 'INR', per: '' }]
assert.deepEqual(everyBooking(rows, 5), { INR: 5 * 48500 + 5500, USD: 50 }); assert.deepEqual(everyBooking(rows, 6), { INR: 6 * 48500 + 8000, USD: 60 })
assert.equal(sumWords(everyBooking(rows, 1)), '₹54,000 + $10')
assert.deepEqual(['', '48,500', '₹10.50', '12.345', '-4', 'abc'].map(typedAmount), [null, 48500, 10.5, undefined, undefined, undefined])
const mine = withChanges(rows, { thc: { amount: 45000, currency: 'INR' }, gone: { amount: 1, currency: 'INR' } })
assert.equal(mine.length, 6); assert.deepEqual(sheetDiff(rows, mine), [{ name: 'THC', was: '₹48,500 per container', now: '₹45,000 per container' }])
assert.deepEqual(sheetDiff(rows, rows), []); assert.equal(sheetDiff(rows, rows.slice(1))[0].now, 'taken out'); assert.equal(sheetDiff(rows, [...rows, { key: 'n', name: 'New', amount: null, currency: 'INR', per: '' }])[0].now, 'At actuals')
console.log('reefer locals: all passed')
