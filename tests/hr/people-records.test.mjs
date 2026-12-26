// A4: a record made on the People list (name, role and phone only) must not break the HR page, its leave balances or its counts.   node tests/hr/people-records.test.mjs
import assert from 'node:assert/strict'
import { build } from 'rolldown'
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from((await build({ input: file, write: false, output: { format: 'esm', codeSplitting: false } })).output[0].code).toString('base64'))
const { wholeEmployee, balanceFor, worksHere } = await load('src/lib/hr.ts')
const { docsExpiring, headcount } = await load('src/lib/kpi.ts')
const short = wholeEmployee({ id: 'emp-1', name: 'Sample', status: 'Active' }), left = wholeEmployee({ id: 'emp-2', name: 'Sample two', status: 'Inactive' })
assert.deepEqual(['Casual', 'Sick', 'Earned'].map((t) => balanceFor(short, t)), [12, 12, 15])
assert.deepEqual(docsExpiring([short, left]), [])
assert.deepEqual(headcount([short, left]).map((e) => e.id), ['emp-1'])
assert.equal(worksHere(left), false)
// what is saved stays as it is
const full = { id: 'e3', name: 'Sample three', status: 'Probation', leave: { casual: { entitled: 12, used: 5, carriedForward: 0 }, sick: { entitled: 12, used: 0, carriedForward: 0 }, earned: { entitled: 15, used: 1, carriedForward: 4 } }, documents: [{ id: 'd', type: 'PAN', expiry: '2020-01-01', verified: true }] }
const w = wholeEmployee(full)
assert.deepEqual(w.leave, full.leave); assert.deepEqual(w.documents, full.documents); assert.equal(balanceFor(w, 'Earned'), 18); assert.equal(docsExpiring([w]).length, 1)
console.log('ok people records: 9 checks')
