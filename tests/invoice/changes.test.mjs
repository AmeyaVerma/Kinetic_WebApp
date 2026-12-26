// F123: what changed in a proforma since the round before, as the approvers read it. Also F145 (two people on one booking, container count) and F188 (access sets). No database.
import assert from 'node:assert/strict'
import { invoiceChanges } from '../../src/lib/invoiceChanges.ts'
import { clashes, containerCountNote, saidContainers } from '../../src/lib/bookingClash.ts'
import { frozenSnapshot } from '../../src/lib/frozenSnapshot.ts'
import { RKS_ACCESS_SETS, setDifference } from '../../src/lib/rksAccessSets.ts'

const l = (o = {}) => ({ name: 'OCEAN FREIGHT', narration: null, sac: '996521', qty: 5, uom: 'CONTAINER', rate: 1200, currency: 'USD', ex: 95.5, disc: 0, gst: 5, total: 601650, ...o })
const s = (o = {}) => ({ party: 'SAMPLE TILES', gstin: '27AAAAA0000A1Z5', address: 'A', date: '2026-12-20', due: '2026-12-27', currency: 'INR', pos: 'Maharashtra', tax: 'IGST', subtotal: 573000, tax_total: 28650, total: 601650, notes: null, lines: [l()], ...o })

assert.deepEqual(invoiceChanges(null, s()), [])
assert.deepEqual(invoiceChanges(s(), s()), [])
assert.deepEqual(invoiceChanges(s(), s({ total: '601650.00', lines: [l({ qty: '5.000', narration: '' })] })), [], 'the same figure written another way is no change')
let c = invoiceChanges(s(), s({ total: 607950, lines: [l({ ex: 96.5 })] }))
assert.deepEqual(c, [{ what: 'OCEAN FREIGHT, exchange rate', was: '95.5', now: '96.5' }, { what: 'Total', was: '6,01,650', now: '6,07,950' }])
c = invoiceChanges(s({ lines: [l(), l({ name: 'DO FEES', qty: 1, rate: 2000, currency: 'INR' })] }), s({ date: '2026-12-21', lines: [l({ name: 'TOLL CHARGES', qty: 2, rate: 500, currency: 'INR' }), l()] }))
assert.deepEqual(c, [{ what: 'Invoice date', was: '20/12/2026', now: '21/12/2026' }, { what: 'DO FEES', was: '1 × INR 2,000', now: null }, { what: 'TOLL CHARGES', was: null, now: '2 × INR 500' }], 'a line moved up or down is no change; taken off and added are')
// two lines with one name pair in order
c = invoiceChanges(s({ lines: [l(), l({ rate: 900 })] }), s({ lines: [l(), l({ rate: 950 })] }))
assert.deepEqual(c, [{ what: 'OCEAN FREIGHT, rate', was: 'USD 900', now: 'USD 950' }])

const seen = { destination: 'MUNDRA', pol_etd: '2026-12-20T00:00:00', free_days: 14, un_number: null }
const at = (k) => seen[k]
assert.deepEqual(clashes(['destination', 'pol_etd', 'free_days', 'un_number'], at, { destination: 'MUNDRA', pol_etd: '2026-12-20', free_days: '14', un_number: '' }, { destination: 'NHAVA SHEVA' }), [], 'nobody else changed what I change')
assert.deepEqual(clashes(['pol_etd', 'destination'], at, { pol_etd: '2026-12-22', destination: 'PIPAVAV' }, { pol_etd: '2026-12-25', destination: 'PIPAVAV' }), [{ label: 'ETD', now: '22/12/2026', mine: '25/12/2026' }], 'the same new value from both is no clash')

assert.equal(saidContainers('5'), 5); assert.equal(saidContainers('5 x 20GP'), 5); assert.equal(saidContainers('2x20GP, 3 x 40HC'), 5); assert.equal(saidContainers(''), null)
assert.equal(containerCountNote(5, 5), ''); assert.equal(containerCountNote(null, 3), ''); assert.equal(containerCountNote(5, 0), '')
assert.match(containerCountNote(5, 3), /says 5 containers, but 3 are listed.*Add the missing/); assert.match(containerCountNote(1, 2), /says 1 container, but 2 are.*Remove the extra/)

// no set may hold a buy, profit or rebate key; the MNR set has no rates and no invoices
for (const [n, x] of Object.entries(RKS_ACCESS_SETS)) {
  assert.equal(new Set(x.keys).size, x.keys.length, `${n}: a key twice`)
  assert.ok(x.keys.every((k) => /\.(view|use)$/.test(k) && !/buy|profit|rebate|margin|soa/.test(k)), n)
}
assert.ok(!RKS_ACCESS_SETS.MNR.keys.some((k) => /^acc\.|^fin\.|rates|invoic/.test(k)))
// Reset must not undo what was decided for the containers people (SQL 3334, 3342)
for (const k of ['rb.container.use', 'rb.container.repairs.use', 'rb.lifecycle.container_dates.use', 'bookings.list.view']) assert.ok(RKS_ACCESS_SETS.MNR.keys.includes(k), k)
for (const n of ['MNR', 'Documentation']) assert.ok(!RKS_ACCESS_SETS[n].keys.includes('rb.lifecycle.skip.use'), n)
assert.ok(!Object.values(RKS_ACCESS_SETS).some((x) => x.keys.some((k) => /^master\..*\.remove\.use$/.test(k))))
const d = setDifference('MNR', ['rb.overview.view', 'acc.invoices.view'], new Set(['dsr.sheets.view']))
assert.ok(!d.add.includes('home.page.view') && !d.add.includes('dsr.sheets.view') && d.add.includes('rb.container.view')); assert.deepEqual(d.remove, ['acc.invoices.view'])
// F136: a later copy of an issued invoice says what the first one said; only the customer's PO number and the logo's address are from now
const doc = (o) => ({ company: { legalName: 'RKS', logoUrl: 'new' }, billTo: { address: 'moved' }, details: { number: 'RKS1', customerPo: 'PO9' }, shipment: { origin: 'changed' }, lines: [], ...o })
const kept = doc({ company: { legalName: 'RKS', logoUrl: null }, billTo: { address: 'as issued' }, details: { number: 'RKS1', customerPo: null }, shipment: { origin: 'as issued' } })
const f = frozenSnapshot(doc(), kept)
assert.deepEqual([f.billTo.address, f.shipment.origin, f.details.customerPo, f.company.logoUrl], ['as issued', 'as issued', 'PO9', 'new'])
assert.equal(frozenSnapshot(kept, null), kept); assert.equal(frozenSnapshot(kept, {}), kept)
console.log('invoice changes, booking clash, access sets: ok')
