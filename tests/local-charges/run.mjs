// Local charges on the screen side: typed amounts, the Excel file against the rates, the total row, the message.   node tests/local-charges/run.mjs
import assert from 'node:assert/strict'
import { build } from 'rolldown'
const { output } = await build({ input: 'src/lib/localCharges.ts', write: false, output: { format: 'esm' }, plugins: [{ name: 'fake', resolveId: (s) => (s.endsWith('/supabaseClient') ? '\0sb' : null), load: (i) => (i === '\0sb' ? 'export const supabase = {}' : null) }] })
const m = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
let n = 0; const ok = (name, a, b) => { assert.deepEqual(a, b, name); n++ }

for (const [t, want] of [['9,500', 9500], ['1,02,500.50', 102500.5], [' ₹ 450 ', 450], ['', ''], ['0', 0], ['-5', null], ['9.5.0', null], ['abc', null], ['9500/-', null], ['12.345', 12.35]]) ok(`typed "${t}"`, m.readAmount(t), want)

const row = (name, per, amounts, amount, x = {}) => ({ charge_id: name, name, item_id: null, sac: null, gst: 18, per, currency: 'INR', amount, amounts, own: false, own_types: [], own_from: null, own_to: null, std_amount: null, std_currency: 'INR', std_amounts: {}, ...x })
const sheet = { port: { id: 'p1', name: 'Jawaharlal Nehru (Nhava Sheva)', code: 'INNSA' }, dir: 'Export', date: '2026-12-26', types: [{ id: 'a', name: '20GP' }, { id: 'b', name: '40HC' }], stamp: 's1',
  rows: [row('Terminal handling (THC)', 'container', { a: 9500, b: 14200 }, null), row('BL fee', 'bl', {}, 3500), row('Seal charge', 'container', { a: 450, b: 450 }, null), row('MUC', 'container', { a: 950, b: 950 }, null), row('Container washing', 'container', { a: 600, b: 900 }, null), row('Survey', 'container', { a: 750, b: 750 }, null)] }
// the figures of the mockup: 15,750 and 20,750
ok('one 20GP, one BL', m.oneBox(sheet.rows, 'a'), { INR: 15750 }); ok('one 40HC, one BL', m.oneBox(sheet.rows, 'b'), { INR: 20750 })
ok('two currencies are not added up', m.curList(m.oneBox([...sheet.rows, row('Extra', 'container', { a: 10 }, null, { currency: 'USD' })], 'a')), '15,750 + USD 10')
ok('port name', m.portName('Jawaharlal Nehru (Nhava Sheva)'), 'Nhava Sheva')

// a change for another day keeps what stands on that day in the boxes nobody touched (health check, 26 Dec)
const typed = (amounts, x = {}) => ({ per: 'container', currency: 'INR', gst: '18', sac: '', amount: '', amounts, ...x }), opened = typed({ a: '10000', b: '12000' })
ok('nothing typed over', m.sameTyped(typed({ a: '10,000', b: '12000' }), opened), true); ok('one box typed over', m.sameTyped(typed({ a: '10000', b: '12500' }), opened), false)
ok('the untouched box takes that day', m.onThatDay(typed({ a: '10000', b: '12500' }), opened, row('T', 'container', { a: 15000, b: 12000 }, null), false).amounts, { a: '15000', b: '12500' })
ok('another currency on that day', m.onThatDay(typed({ a: '10000', b: '12500' }), opened, row('T', 'container', { a: 15000 }, null, { currency: 'USD' }), false), null)

const ports = [{ id: 'p1', name: 'Jawaharlal Nehru (Nhava Sheva)', code: 'INNSA' }, { id: 'p2', name: 'Mundra', code: 'INMUN' }]
const types = [{ id: 'a', name: '20GP' }, { id: 'b', name: '40HC' }, { id: 'c', name: '40RF' }]
const other = { ...sheet, port: { id: 'p2', name: 'Mundra', code: 'INMUN' }, dir: 'Import', rows: [], types: [], stamp: 's2' }
const book = m.toBook([sheet, other], ports, types)
ok('columns out', book[0].columns, ['Port', 'Direction', 'Charge', 'Per', 'Currency', 'Per BL or shipment', '20GP', '40HC']); ok('rows out', book[0].rows.length, 6)
let r = m.readBook(book, ports, types, [sheet, other], ['INR', 'USD'], [], false)
ok('the same file back changes nothing', [r.changes.length, r.problems.length, r.same], [0, 0, 11])
const cells = (...c) => ({ level: 0, cells: c })
book[0].rows = [
  cells('Nhava Sheva', 'export', 'Terminal handling (THC)', 'Container', 'INR', '', '9,900', ''), // one change, the empty 40HC stays
  cells('INMUN', 'Import', 'THC Mundra', 'Container', 'USD', '', '100', ''), // new
  cells('Nhava Sheva', 'Export', 'BL fee', 'BL', '', '3500', '', ''), // same
  cells('Sohar', 'Export', 'BL fee', 'BL', '', '10', '', ''), cells('Mundra', 'both', 'X', '', '', '', '1', ''), cells('Mundra', 'Import', 'Y', '', 'AED', '', '1', ''), cells('Mundra', 'Import', 'Z', '', '', '', 'abc', ''), cells('INMUN', 'Import', 'THC  Mundra', '', '', '', '5', ''), cells('', '', '', '', '', '', '', '')]
r = m.readBook(book, ports, types, [sheet, other], ['INR', 'USD'], [], false)
ok('changes', r.changes.map((c) => `${c.port} ${c.dir} ${c.charge} ${c.what} ${c.was}>${c.now}${c.isNew ? ' new' : ''}`), ['Nhava Sheva Export Terminal handling (THC) 20GP 9,500>9,900', 'Mundra Import THC Mundra 20GP >USD 100 new'])
ok('left out, each with its row', r.problems.map((p) => p.slice(0, 5)), ['Row 5', 'Row 6', 'Row 7', 'Row 8', 'Row 9'])
const saves = r.saves('2027-01-01')
ok('the empty 40HC keeps its rate', saves[0].rows[0].amounts, { a: 9900, b: 14200 }); ok('stamps go along', saves.map((s) => [s.port_id, s.direction, s.stamp, s.valid_from]), [['p1', 'Export', 's1', '2027-01-01'], ['p2', 'Import', 's2', '2027-01-01']])
r = m.readBook(book, ports, types, [sheet, other], ['INR', 'USD'], [], true)
ok('RKS: a charge that is not an Invoice item is left out', r.problems.some((p) => p.includes('not in the Invoice items list')), true)
ok('a file without the columns', m.readBook([{ name: 'x', columns: ['A'], rows: [] }], ports, types, [], [], [], false).problems.length, 1)
// review: a new currency with an empty type is not guessed; two currencies in one row; until when a sheet stands
const b2 = m.toBook([sheet, other], ports, types); b2[0].rows = [cells('Nhava Sheva', 'Export', 'Terminal handling (THC)', 'Container', 'USD', '', '110', ''), cells('Nhava Sheva', 'Export', 'Seal charge', 'Container', 'USD', '', '5', '6')]
r = m.readBook(b2, ports, types, [sheet, other], ['INR', 'USD'], [], false)
ok('currency changed, 40HC empty: left out', [r.problems.length, r.problems[0]?.includes('40HC is empty'), r.changes.map((c) => c.now)], [1, true, ['USD 5', 'USD 6']])
ok('own INR beside standard USD', [m.oneBox([row('THC', 'container', { a: 8800, b: 160 }, null, { type_cur: { a: 'INR', b: 'USD' } })], 'b')], [{ USD: 160 }])
ok('valid until', [m.validUntil([{ ...sheet, until: '2027-01-31', rows: [row('x', 'bl', {}, 1, { own_to: '2027-03-31' })] }]), m.validUntil([sheet])], ['2027-01-31', null])
const t = m.sendText('Kinetic Line', 'Sample Exports', [sheet], '2027-03-31', (d) => d)
ok('message', [t.body.includes('Nhava Sheva, export'), t.body.includes('Valid until 2027-03-31'), t.body.includes('GST extra')], [true, true, true])
console.log(`local charges: ${n} checks passed`)

await import('./terminal.mjs')
