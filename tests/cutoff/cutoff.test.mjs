// Export gate-in cut-off (Ameya 20 Dec 2026): warn from 2 days before and after the cut-off while a container is not gated in.
import assert from 'node:assert/strict'
import { checkCutoff, cutoffDay, cutoffToSave, cutoffWarning, cutoffAt, cutoffTime } from '../../src/lib/rksCutoff.ts'

const fmt = (d) => d
assert.equal(cutoffToSave('2026-12-21'), '2026-12-21T23:59:00+05:30')
assert.equal(cutoffToSave(''), null)
assert.equal(cutoffDay('2026-12-21T18:29:00+00:00'), '2026-12-21') // saved end of day IST reads back as the same day
assert.equal(checkCutoff(null, [null], '2026-12-20').state, 'none')
assert.equal(checkCutoff('2026-12-25T23:59:00+05:30', [null], '2026-12-20').state, 'ok')
const soon = checkCutoff('2026-12-21T23:59:00+05:30', ['2026-12-19', null], '2026-12-20')
assert.equal(soon.state, 'soon')
assert.equal(cutoffWarning(soon, fmt), 'The gate-in cut-off is tomorrow (2026-12-21) and 1 of 2 containers are not gated in.')
const passed = checkCutoff('2026-12-18T23:59:00+05:30', [], '2026-12-20')
assert.equal(passed.state, 'passed')
assert.equal(cutoffWarning(passed, fmt), 'The gate-in cut-off was 2026-12-18 and no containers are added yet.')
assert.equal(checkCutoff('2026-12-18T23:59:00+05:30', ['2026-12-17'], '2026-12-20').state, 'done')
assert.equal(cutoffWarning(checkCutoff('2026-12-20T23:59:00+05:30', [null], '2026-12-20'), fmt), 'The gate-in cut-off is today (2026-12-20) and 1 of 1 container is not gated in.')
// SI and VGM cut-offs carry the line's hour (audit F75); without one the day counts to its end
assert.equal(cutoffAt('2026-12-28', '16:30'), '2026-12-28T16:30:00+05:30')
assert.equal(cutoffAt('2026-12-28', ''), '2026-12-28T23:59:00+05:30'); assert.equal(cutoffAt('2026-12-28', '25:00'), '2026-12-28T23:59:00+05:30'); assert.equal(cutoffAt('', '10:00'), null)
assert.equal(cutoffTime('2026-12-28T11:00:00Z'), '16:30'); assert.equal(cutoffTime('2026-12-28T23:59:00+05:30'), ''); assert.equal(cutoffTime(null), ''); assert.equal(cutoffTime('2026-12-28T00:15:00+05:30'), '00:15')
console.log('cutoff: all checks pass')
