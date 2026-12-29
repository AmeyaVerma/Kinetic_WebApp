// What a date box takes when it is typed (src/components/ui/format.ts).   node tests/ui/date-input.test.mjs
import assert from 'node:assert/strict'
import { build } from 'rolldown'
const { output } = await build({ input: 'src/components/ui/format.ts', write: false, output: { format: 'esm' } })
const { inputDateProblem, parseInputDate } = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
for (const t of ['05/01/2027', '5/1/27', '05-01-2027', '5 Jan 2027', '2027-01-05']) for (const bare of [true, false]) assert.equal(parseInputDate(t, bare), '2027-01-05', t)
// without slashes: day first, eight digits, a real day
assert.equal(parseInputDate('05012027', true), '2027-01-05'); assert.equal(parseInputDate(' 29022028 ', true), '2028-02-29')
for (const t of ['31022026', '32132026', '20270105', '050127', '5 1 27', 'tomorrow', '']) assert.equal(parseInputDate(t, true), null, t)
// the other way round is checked too: no month 13, no 30 February
for (const t of ['2026-13-45', '2026-02-30', '2026-00-10', '0000-00-00']) for (const bare of [true, false]) assert.equal(parseInputDate(t, bare), null, t)
// Fedrex: as before
assert.equal(parseInputDate('05012027'), null)
// kr/062: what the box refuses, in words
assert.match(inputDateProblem(null), /Not a date/)
assert.equal(inputDateProblem('2027-01-05', { max: '2026-12-29' }), 'Not after 29/12/2026'); assert.equal(inputDateProblem('2026-12-01', { min: '2026-12-02' }), 'Not before 02/12/2026')
assert.equal(inputDateProblem('2026-12-29', { min: '2026-12-29', max: '2026-12-29' }), '')
assert.equal(inputDateProblem('2162-12-28'), 'Check the year: 2162'); assert.equal(inputDateProblem('2162-12-28', { now: '2162-12-28' }), '', 'a date that stands there already is not questioned')
assert.equal(inputDateProblem('1955-03-02'), '', 'a birthday')

// which buttons a refused date holds
const lib = await build({ input: 'src/lib/badDate.ts', write: false, external: ['react'], output: { format: 'esm' } })
const { savesByLook } = await import('data:text/javascript;base64,' + Buffer.from(lib.output[0].code.replace(/^import .*react.*$/m, 'const useSyncExternalStore = null')).toString('base64'))
const b = (text, o = {}) => savesByLook({ text, main: true, submit: false, choice: false, inForm: true, ...o })
for (const t of ['Paid', 'Record payment', 'Create', 'Confirm booking', 'Next', '✓ Done']) assert.equal(b(t), true, t)
for (const t of ['Cancel', 'Close', 'Back']) assert.equal(b(t), false, t)
assert.equal(b('Import', { choice: true }), false, 'a choice drawn like a main button'); assert.equal(b('Save draft', { main: false }), true, 'Save is a save in any colour'); assert.equal(b('Whatever', { main: false, submit: true }), true)
// on a page: a date in a list's filter does not hold the buttons that only open something
for (const t of ['New booking', 'Open bookings', '+ Add', 'Download', 'Upload now', 'Upload a new one', 'Pending 4', 'Record payment']) assert.equal(b(t, { inForm: false }), false, t)
for (const t of ['Save', 'Send Proforma for approval', 'Create Tax Invoice', 'Mark done', 'Upload', 'Upload anyway']) assert.equal(b(t, { inForm: false }), true, t)
console.log('date box: passed')
