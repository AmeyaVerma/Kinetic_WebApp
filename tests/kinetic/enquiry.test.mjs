// Change 6 at Kinetic (19 Dec 2026): what "Convert to NVOCC booking" fills in the New NVOCC booking form from an enquiry.
const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) },
  deepEqual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) },
}
import { nvFormFromEnquiry } from '../../src/components/kinetic/klEnquiryForm.ts'
let n = 0; const ok = (label) => { n++; console.log('ok ', label) }

const base = {
  direction: 'Export', customer_party_id: 'c1', customer_name: ' Acme Traders ', shipper_party_id: null, shipper_name: null,
  pol_id: 'p1', pol: 'Nhava Sheva', pod_id: 'p2', pod: 'Jebel Ali', fpod_id: null, fpod: null, agent_id: 'a1', agent_name: 'Gulf Agency',
  containers: [{ type: '20GP', n: 2 }, { type: '40HC', n: 1 }, { type: '20GP', n: 3 }, { type: '', n: 4 }, { type: '40HC', n: 0 }],
}
const f = nvFormFromEnquiry(base)
assert.equal(f.direction, 'Export'); ok('direction comes across')
assert.deepEqual(f.customer, { id: 'c1', name: 'Acme Traders' }); ok('customer comes across, trimmed')
assert.deepEqual([f.loading, f.destination], [{ id: 'p1', name: 'Nhava Sheva' }, { id: 'p2', name: 'Jebel Ali' }]); ok('POL and POD come across')
assert.deepEqual(f.fpod, { id: 'p2', name: 'Jebel Ali' }); ok('no FPOD on the enquiry: the POD is the FPOD')
assert.deepEqual(f.boxes, [{ type: '20GP', count: '5' }, { type: '40HC', count: '1' }]); ok('same types added together; blank type and zero lines left out')
assert.deepEqual(f.destAgent, { id: 'a1', name: 'Gulf Agency' }); assert.equal(f.originAgent, undefined); ok('export: the agent is the destination agent')
assert.equal(f.shipper, undefined); ok('no shipper on the enquiry: the form keeps its own empty shipper')

const imp = nvFormFromEnquiry({ ...base, direction: 'Import', fpod_id: 'p3', fpod: 'ICD Tughlakabad', shipper_party_id: 's1', shipper_name: 'Shipper Co' })
assert.deepEqual(imp.originAgent, { id: 'a1', name: 'Gulf Agency' }); assert.equal(imp.destAgent, undefined); ok('import: the agent is the origin agent')
assert.deepEqual(imp.fpod, { id: 'p3', name: 'ICD Tughlakabad' }); ok('FPOD on the enquiry is kept')
assert.deepEqual(imp.shipper, { id: 's1', name: 'Shipper Co' }); ok('shipper comes across')

const none = nvFormFromEnquiry({ ...base, direction: null, containers: [{ type: '40HC', n: 1500 }] })
assert.equal(none.direction, null); assert.equal(none.originAgent, undefined); assert.equal(none.destAgent, undefined); ok('no direction: the agent is left for the person to place')
assert.deepEqual(none.boxes, [{ type: '40HC', count: '999' }]); ok('at most 999 boxes a line (the form limit)')


// F192 (switch enquiry_calls): the quoted rate per type and the agreed free days travel too
const q = { ...base, quoted_currency: 'USD', quoted_rate: null, containers: [{ type: '20GP', n: 2, rate: 500, free: 14 }, { type: '40HC', n: 1, rate: 800.5 }, { type: '20GP', n: 1, rate: 550 }, { type: '40GP', n: 1, free: 10 }] }
assert.equal(nvFormFromEnquiry(q).charges, undefined); assert.equal(nvFormFromEnquiry(q).freeTyped, undefined); ok('switch off: no rate and no free days, as before')
const w = nvFormFromEnquiry(q, { id: 'i1', name: 'OCEAN FREIGHT' })
assert.deepEqual(w.charges, [{ itemId: 'i1', name: 'OCEAN FREIGHT, 3 × 20GP', amount: '1550', currency: 'USD' }, { itemId: 'i1', name: 'OCEAN FREIGHT, 1 × 40HC', amount: '800.5', currency: 'USD' }]); ok('a Sell line per type, rate x boxes')
assert.deepEqual(w.freeTyped, { '20 dry|t': '14', '40 dry|t': '10' }); ok('free days at destination go to the kind of container')
assert.equal(nvFormFromEnquiry({ ...q, containers: [{ type: '40GP', n: 1, free: 10 }, { type: '40HC', n: 1, free: 14 }] }, null).freeTyped, undefined); ok('two numbers for one kind are left for the person')
assert.equal(nvFormFromEnquiry(q, null).charges[0].itemId, ''); ok('no freight item: the line waits for a person to choose it')
assert.equal(nvFormFromEnquiry({ ...q, quoted_currency: 'EUR' }, null).charges, undefined); ok('a rate in EUR is not carried')
assert.equal(nvFormFromEnquiry({ ...q, quoted_rate: 700, containers: [{ type: '20GP', n: 2 }] }, null).charges[0].amount, '1400'); ok('an old enquiry with one rate for all')
console.log(`\n${n} checks passed (Kinetic enquiry to NVOCC booking)`)
