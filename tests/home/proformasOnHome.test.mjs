// kr/149 (A28): two grouped lines on Home for the proformas that wait, by the words of the Invoicing list.
// Run: node tests/home/proformasOnHome.test.mjs
import assert from 'node:assert/strict'
import { countProformas, PF_TO_PAY, proformaLines } from '../../src/lib/myWork.ts'

const n = countProformas(['Not sent for approval', 'Not sent for approval', 'Pending approval', 'Rejected', 'Unpaid', 'Overdue', 'Part paid', 'Paid', null])
assert.deepEqual(n, { unsent: 2, unpaid: 3 }, 'waiting with the approvers, rejected and paid ones are in neither')
const l = proformaLines(n)
assert.deepEqual(l.map((x) => [x.key, x.n]), [['pfunsent', 2], ['pfunpaid', 3]])
assert.equal(new URLSearchParams(l[0].to.split('?')[1]).get('status'), 'Not sent for approval')
assert.equal(new URLSearchParams(l[1].to.split('?')[1]).get('status'), PF_TO_PAY)
assert.deepEqual(proformaLines(null), [], 'not for this login: no line')
console.log('proformas on Home ok')
