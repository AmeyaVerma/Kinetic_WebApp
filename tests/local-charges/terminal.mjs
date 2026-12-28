// Terminal tariff on the screen side: amounts, what is typed in the edit form.   node tests/local-charges/terminal.mjs
import assert from 'node:assert/strict'
import { build } from 'rolldown'
const load = async (input) => { const { output } = await build({ input, write: false, output: { format: 'esm' }, plugins: [{ name: 'fake', resolveId: (s) => (s.endsWith('/supabaseClient') ? '\0sb' : null), load: (i) => (i === '\0sb' ? 'export const supabase = {}' : null) }] }); return import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64')) }
const m = await load('src/lib/terminalTariff.ts'), lc = await load('src/lib/localCharges.ts')
assert.deepEqual([['INR', 7000.25], ['USD', 120.50], ['USD', 0.0042], ['INR', 150], ['USD', null]].map(([c, v]) => m.ttMoney(c, v)), ['₹7,000.25', '$120.50', '$0.0042', '₹150', ''])
assert.deepEqual([m.ttDay('USD', 0), m.ttDay('USD', 10.25), m.ttDay('USD', null)], ['Free', '$10.25', ''])
const t = { charges: [{ name: 'Toll', part: 'charge', cur: 'INR', a20: 500.5, a40: 1001 }, { name: 'Berth hire', part: 'charge', cur: 'USD', a20: 0.0042, a40: null, one: 'one rate' }, { name: 'Lock bins', part: 'charge', cur: 'USD', a20: 110.5, a40: null }, { name: 'Seal', part: 'thc', cur: 'INR', a20: 0, a40: 0 }],
  storage: [{ title: 'Import', cur: 'USD', days: [{ d: 'First 3 days', a20: 0, a40: 0 }, { d: 'Above', a20: 10.25, a40: 20.5 }] }] }
// opened and saved untouched = the same tariff
let d = m.draftOf(t); assert.deepEqual(m.readDraft(d.rows, d.blocks), t)
d.rows[0].a20 = '1,02,500.50'; d.blocks[0].days[1].a20 = 'free'; let r = m.readDraft(d.rows, d.blocks); assert.deepEqual([r.charges[0].a20, r.storage[0].days[1].a20], [102500.5, 0])
d.rows[0].a20 = '10a'; assert.match(m.readDraft(d.rows, d.blocks).bad, /^Toll: "10a" is not an amount/)
d = m.draftOf(t); d.rows.push({ key: 'x', name: '', part: 'charge', cur: 'INR', a20: '', a40: '' }); assert.equal(m.readDraft(d.rows, d.blocks).charges.length, 4) // an empty new row is left out
d.rows.at(-1).a20 = '5'; assert.match(m.readDraft(d.rows, d.blocks).bad, /no name/)
d = m.draftOf(t); d.blocks[0].days[0].d = ''; assert.match(m.readDraft(d.rows, d.blocks).bad, /no days/)
// a charge that only applies sometimes is not in the sum of a normal booking
const row = (name, per, amounts, amount, currency) => ({ name, per, amounts, amount, currency })
assert.deepEqual(lc.oneBox([row('DO fee', 'bl', {}, 500, 'AED'), row('PRC', 'container', { a: 800 }, null, 'AED'), row('Bonded movement (only when it applies)', 'container', { a: 900 }, null, 'USD')], 'a'), { AED: 1300 })
console.log('terminal tariff ok')
