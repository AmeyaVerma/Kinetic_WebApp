import assert from 'node:assert/strict'
import { MINE, byUrgency, clock, dayText, notToday, refreshText, stateLine } from '../../src/lib/morning'

const rep = { for_day: '2026-12-25', made_at: '2026-12-25T02:28:00Z', checked_at: '2026-12-25T02:28:00Z', status: 'done' }
// the line under the button
assert.equal(stateLine(rep, 30, 3, '2026-12-25'), '25 Dec, 7:58 AM · 30 things, 3 for today')
assert.equal(stateLine(rep, 1, 0, '2026-12-25'), '25 Dec, 7:58 AM · 1 thing')
assert.equal(stateLine(rep, 0, 0, '2026-12-25'), '25 Dec, 7:58 AM · nothing urgent')
assert.equal(stateLine({ ...rep, checked_at: '2026-12-25T06:12:00Z' }, 2, 1, '2026-12-25'), '25 Dec, 11:42 AM · 2 things, 1 for today', 'a refresh shows its own time')
assert.equal(stateLine(rep, 4, 0, '2026-12-26'), 'Friday, 25 Dec, 7:58 AM · 4 things', 'yesterday\'s is clearly dated')
assert.equal(stateLine(null, 0, 0), 'The first one comes at 8:00 AM')
assert.match(stateLine({ ...rep, status: 'failed' }, 0, 0, '2026-12-25'), /could not be made/)
assert.equal(clock('2026-12-25T18:35:00Z'), '12:05 AM')
assert.equal(clock('2026-12-25T06:30:00Z'), '12:00 PM')

// "2nd day" from the second day on
assert.equal(dayText('2026-12-25', '2026-12-25'), '')
assert.deepEqual([24, 23, 22, 21, 15, 14, 13, 5, 4].map((d) => dayText(`2026-12-${String(d).padStart(2, '0')}`, '2026-12-25')), ['2nd day', '3rd day', '4th day', '5th day', '11th day', '12th day', '13th day', '21st day', '22nd day'])

// before 8:00, on a Sunday, and when the job did not run
assert.equal(notToday('2026-12-25', new Date('2026-12-25T02:28:00Z')), '')
assert.match(notToday('2026-12-25', new Date('2026-12-26T01:30:00Z')), /^This is the summary of Friday, 25 Dec\. Today's comes at 8:00 AM\./)
assert.match(notToday('2026-12-26', new Date('2026-12-27T06:00:00Z')), /Saturday, 26 Dec\. There is none on a Sunday\./)
assert.match(notToday('2026-12-25', new Date('2026-12-26T06:00:00Z')), /was not made/)

// after a Refresh
assert.equal(refreshText(new Set(['a', 'b']), new Set(['b', 'a'])), 'Checked again. Nothing has changed.')
assert.equal(refreshText(new Set(['a', 'b', 'c']), new Set(['c', 'd'])), 'Checked again. 2 done or changed, 1 new.')

// urgent first, then the line that has stood longer
const r = (o) => ({ sort: 1100, first_seen: '2026-12-25', ref: 'B', ...o })
assert.deepEqual([r({ ref: 'B' }), r({ ref: 'A' }), r({ ref: 'C', first_seen: '2026-12-20' }), r({ ref: 'D', sort: 1099 })].sort(byUrgency).map((x) => x.ref), ['D', 'C', 'A', 'B'])
// the "This is fine" list shows the morning's own lines and the ones it shares with the weekly check, for both companies
for (const k of ['m_free_end:x:2026-12-25', 'mk_ask:x', 'kl_no_invoice:x', 'free_days:x', 'kl_soa:x:2026-10-01']) assert.ok(MINE.test(k), k)
for (const k of ['kl_weight:x', 'gstin_wrong:x', 'kl_free_dayss']) assert.ok(!MINE.test(k), k)
console.log('morning summary: all passed')
