// node tests/ui/search-actions.test.mjs : what the top search offers to do (src/lib/searchActions.ts)
import assert from 'node:assert/strict'
import { build } from 'rolldown'
const { output } = await build({ input: 'src/lib/searchActions.ts', write: false, output: { format: 'esm' } })
const { parseAsk, matchActions, newBookingFor, newInvoiceOn } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))

assert.deepEqual(parseAsk('new booking for Asian  Paints'), { kind: 'booking', rest: 'Asian Paints' })
assert.deepEqual(parseAsk('New NVOCC booking kapoor'), { kind: 'booking', rest: 'kapoor' })
assert.deepEqual(parseAsk('raise invoice on KNL-123'), { kind: 'invoice', rest: 'KNL-123' })
for (const plain of ['new booking', 'new booking for', 'new booking for ', 'new', 'newage exports', 'MSCU1234567', 'invoice kapoor', '']) assert.equal(parseAsk(plain), null, plain)

const all = [
  { id: 'b', title: 'New booking', subtitle: '', to: '/freight?new=1', also: 'create add' },
  { id: 'd', title: 'Open Documents', subtitle: '', to: '/documents', also: 'bl' },
  { id: 'f', title: 'Open Fleet', subtitle: '', to: '/fleet', also: 'containers' },
  { id: 'dsr', title: 'Open DSR', subtitle: '', to: '/freight?view=dsr', also: 'daily status report' },
]
const ids = (q) => matchActions(q, all).map((a) => a.id)
assert.deepEqual(ids('dsr'), ['dsr']); assert.deepEqual(ids('fleet'), ['f']); assert.deepEqual(ids('open the fleet'), ['f'])
assert.deepEqual(ids('new booking'), ['b']); assert.deepEqual(ids('containers'), ['f'])
assert.deepEqual(ids('d'), []); assert.deepEqual(ids('open'), []); assert.deepEqual(ids('leet'), [])
assert.equal(newBookingFor('/nvocc', 'a b'), '/nvocc?new=1&party=a%20b'); assert.equal(newInvoiceOn('/freight/1'), '/freight/1?tab=invoicing&new=sales')
console.log('search actions: ok')
