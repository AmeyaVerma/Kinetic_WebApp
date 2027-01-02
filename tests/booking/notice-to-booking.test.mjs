// siddharth, 30 Dec: what is typed on the arrival notice goes to the booking; an old notice never overwrites a newer booking.
import test from 'node:test'
import assert from 'node:assert/strict'
import { noticeChanges } from '../../src/lib/noticeToBooking.ts'
const base = { eta_pod: '05/01/2027', etd_pol: '20/12/2026', igm: 'To be advised', igm_item: 'To be advised', free_days_n: '7', cfs: 'TEST CFS', empty_yard: 'As per DO', hbl_no: 'H1', hbl_terms: 'Collect', containers: [{ no: 'TESU1234567', size: '20GP', seal: 'S1', description: 'MARBLE', packages: '10', gross: '1,000.000', net: '' }] }
const edit = (p) => ({ ...base, ...p })
test('nothing typed, nothing changes', () => assert.deepEqual(noticeChanges(base, base, base), { booking: {}, dates: {}, boxes: [], says: [] }))
test('an older notice opened again changes nothing', () => { const old = edit({ eta_pod: '01/01/2027', free_days_n: '5' }); assert.deepEqual(noticeChanges(old, old, base).says, []) })
test('typed values go to their place', () => {
  const c = noticeChanges(edit({ eta_pod: '07/01/2027', free_days_n: '14', igm: '1234567 / 02/01/2027', igm_item: '12', hbl_terms: 'prepaid' }), base, base)
  assert.deepEqual(c.dates, { pod_eta: '2027-01-07' }); assert.deepEqual(c.booking, { igm_no: '1234567', igm_date: '2027-01-02', igm_item_no: '12', hbl_freight_terms: 'Prepaid', free_days: 14 })
})
test('blank, filler, no date and no number are left alone', () => assert.deepEqual(noticeChanges(edit({ eta_pod: '', cfs: 'To be advised', free_days_n: 'x', igm: 'ABC' }), base, base).says, []))
test('containers by number', () => {
  const c = noticeChanges(edit({ containers: [{ ...base.containers[0], seal: 'S2', gross: '1,200.5' }, { no: 'NEWU0000001', size: '', seal: 'X', description: '', packages: '', gross: '', net: '' }] }), base, base)
  assert.deepEqual(c.boxes, [{ no: 'TESU1234567', set: { seal_no: 'S2', gross_weight_kg: 1200.5 } }])
  assert.deepEqual(noticeChanges(edit({ containers: [{ ...base.containers[0], gross: '1000' }] }), base, base).boxes, [])
})
test('a CFS typed on the notice goes to the booking only for Nhava Sheva', () => {
  const to = (fpod) => { const b = { ...base, pod: 'Nhava Sheva', place_of_delivery: fpod }; return noticeChanges({ ...b, cfs: 'TEST CFS 2' }, b, b).booking }
  assert.deepEqual(to('Nhava Sheva'), { cfs_name: 'TEST CFS 2' }); assert.deepEqual(to('ICD TUMB'), {}); assert.deepEqual(to('Hazira'), {})
})
