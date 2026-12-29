// Enquiries (audit F192): the quoted rates land in the booking's Sell, the day's calls, and a won enquiry with no booking.
import assert from 'node:assert/strict'
import { bookingDraftFrom, callsDue, ratesOf, wonNoBooking } from '../../src/lib/enquiries'
const e = (o = {}) => ({ id: 'e', enquiry_no: 'ENQ-0001', direction: 'Import', customer_party_id: null, customer_name: 'Sample', containers: [{ type: '20GP', n: 2, rate: 1200 }, { type: '40HC', n: 1, rate: 1900 }, { type: '20GP', n: 1, rate: 1300 }], quoted_rate: 1200, quoted_currency: 'USD', status: 'Open', booking_id: null, ...o })
assert.deepEqual(ratesOf(e()), [{ type: '20GP', rate: 1200 }, { type: '40HC', rate: 1900 }])
assert.deepEqual(ratesOf(e({ containers: [{ type: '20GP', n: 2 }], quoted_rate: 900 })), [{ type: '20GP', rate: 900 }]) // an older enquiry with one rate
assert.deepEqual(ratesOf(e({ containers: [{ type: '20GP', n: 2 }], quoted_rate: null })), [])
const d = bookingDraftFrom(e())
assert.deepEqual(d.rates.map((r) => [r.type, r.sell, r.buy]), [['20GP', '1200', ''], ['40HC', '1900', '']]); assert.equal(d.cons.length, 4)
const inr = bookingDraftFrom(e({ quoted_currency: 'INR' })) // never a rupee figure in a dollar box, and no figure in a note staff can read
assert.deepEqual(inr.rates, []); assert.match(inr.notes, /Quoted in INR/); assert.ok(!/\d{4}\./.test(inr.notes.replace('ENQ-0001.', '')))
const said = bookingDraftFrom(e({ comments: 'TEST only for us' })) // kr/072: an Admin's own comment is in nothing that staff can read, the saved draft included
assert.ok(!JSON.stringify(said).includes('only for us')); assert.match(said.notes, /ENQ-0001/)
const list = [e({ id: 'a', next_call_on: '2026-12-25' }), e({ id: 'b', next_call_on: '2026-12-20' }), e({ id: 'c', next_call_on: '2026-12-26' }), e({ id: 'd' }), e({ id: 'x', next_call_on: '2026-12-01', status: 'Won' })]
assert.deepEqual(callsDue(list, '2026-12-25').map((x) => x.id), ['b', 'a'])
assert.ok(wonNoBooking(e({ status: 'Won' })) && !wonNoBooking(e({ status: 'Won', booking_id: 'k' })) && !wonNoBooking(e()))
console.log('enquiries: ok')
