import assert from 'node:assert/strict'
import { zohoLateWords } from '../../src/lib/zohoLateWords.ts'
import { foldedNow } from '../../src/components/ui/foldCounts.tsx'
import { joinSizes, sizeWord } from '../../src/pages/kinetic/klBalance.ts'
import { usualFirst } from '../../src/lib/masterPickers.ts'
import { LINK_FILTERS, rksFilters } from '../../src/lib/rksMnr.ts'
import { byUrgency } from '../../src/lib/myWork.ts'

// Invoicing: the to-do line says sales or purchase
const inv = { side: 'invoice' }, buy = { side: 'purchase' }
assert.equal(zohoLateWords([inv]), 'sales invoice not in Zoho')
assert.equal(zohoLateWords([inv, inv]), 'sales invoices not in Zoho')
assert.equal(zohoLateWords([buy, buy]), 'billed bookings with no vendor bill in Zoho')
assert.equal(zohoLateWords([inv, buy, buy]), 'not in Zoho: 1 sales invoice, 2 vendor bills')

// The counter card: the person's own choice first, else one line only on a short screen
assert.equal(foldedNow(null, true), true); assert.equal(foldedNow(null, false), false)
assert.equal(foldedNow('0', true), false); assert.equal(foldedNow('1', false), true)

// Kinetic balance: a size and a type are each said once
for (const [g, w] of [['20GP', "20'"], ['40HC', "40' HC"], ['40RF', "40' RF"], ["4040' RF", "40' RF"], ["4040' HC", "40' HC"], ["4040' HCHC", "40' HC"], ["2020'", "20'"], ['Other', 'Other']]) assert.equal(sizeWord(g), w, g)

const r = (port, size_group, available) => ({ port, size_group, available, due_back: 0, booked_out: 0, balance: available })
assert.deepEqual(joinSizes([r('A', '40RF', 2), r('A', "4040' RF", 1), r('A', '20GP', 5), r('B', "4040' RF", 1)]), [r('A', '40RF', 3), r('A', '20GP', 5), r('B', '40RF', 1)])

// Container types: the everyday boxes first, the rest keep their order
assert.deepEqual(['20FR', '40FR', "40' HC", '20GP', '40GP', '20OT'].sort((a, b) => usualFirst(a, b) || a.localeCompare(b)), ['20GP', '40GP', "40' HC", '20FR', '20OT', '40FR'])

// MNR: Home's two parts lead to the containers they count, and are no extra chips otherwise
const bk = (...boxes) => ({ boxes }), box = (left, back = null) => ({ days_left: left, empty_return_on: back })
const inside = LINK_FILTERS.find((f) => f.id === 'inside'), back = LINK_FILTERS.find((f) => f.id === 'emptyback')
assert.deepEqual([bk(box(8)), bk(box(3)), bk(box(-2)), bk(box(8, '2026-12-01')), bk(box(null))].map((b) => inside.test(b, '2026-12-29')), [true, false, false, false, false])
assert.deepEqual([bk(box(8, '2026-12-01'), box(1)), bk(box(1))].map((b) => back.test(b, '2026-12-29')), [true, false])
assert.ok(!rksFilters('Import').some((f) => f.id === 'inside' || f.id === 'emptyback'))

// My work: what is more than a week late stands after today's lines, the oldest of it first
const row = (key, days) => ({ key, days })
assert.deepEqual(byUrgency([row('a', -20), row('b', -2), row('c', 0), row('d', -240), row('e', 3), row('free:x', -40)]).map((r) => r.key), ['free:x', 'b', 'c', 'd', 'a', 'e'])
console.log('small points: passed')
