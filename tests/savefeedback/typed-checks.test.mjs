// What a typed value looks like wrong for: GSTIN check character and state, PAN, phone, mail, the day's rate, tariff rates.   node tests/savefeedback/typed-checks.test.mjs
import assert from 'node:assert/strict'
import { build } from 'rolldown'
const { output } = await build({ input: 'src/lib/typedChecks.ts', write: false, output: { format: 'esm' } })
const m = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))
let n = 0; const ok = (name, a, b) => { assert.deepEqual(a, b, name); n++ }
const yes = (name, a) => { assert.ok(a, name); n++ }

// GSTIN: 27AAPFU0939F1ZV is the sample number of the public validators (its last character is worked out from the 14 before it)
ok('the last character', m.gstinCheckChar('27AAPFU0939F1Z'), 'V')
ok('a right GSTIN says nothing', m.gstinNote('27AAPFU0939F1ZV'), null); ok('small letters and spaces', m.gstinNote(' 27aapfu0939f1zv '), null)
yes('a wrong last character', /typing mistake/.test(m.gstinNote('27AAPFU0939F1ZO')))
for (let i = 0; i < 14; i++) { const g = '27AAPFU0939F1ZV', c = /\d/.test(g[i]) ? String((+g[i] + 1) % 10) : g[i] === 'Z' ? 'Y' : 'Q'; if (c !== g[i]) yes(`one slip at place ${i + 1} is seen`, m.gstinNote(g.slice(0, i) + c + g.slice(i + 1))) }
ok('still being typed', m.gstinNote('27AAPFU'), null); ok('empty', m.gstinNote(null), null)
yes('the home state', /Karnataka, not Maharashtra/.test(m.gstinNote(`29AAPFU0939F1Z${m.gstinCheckChar('29AAPFU0939F1Z')}`, '27')))
const guj = `24AAPFU0939F1Z${m.gstinCheckChar('24AAPFU0939F1Z')}`
yes('Gujarat GSTIN, Maharashtra picked', /Gujarat/.test(m.stateNote(guj, 'Maharashtra'))); ok('the same state', m.stateNote(guj, 'gujarat'), null); ok('no state yet', m.stateNote(guj, ''), null); ok('no GSTIN', m.stateNote('', 'Goa'), null)
ok('"&" is "and"', m.stateNote(`01AAPFU0939F1Z${m.gstinCheckChar('01AAPFU0939F1Z')}`, 'Jammu & Kashmir'), null)

ok('PAN', [m.panNote('AAPFU0939F'), m.panNote(''), m.panNote('ZZZ', 'Oman')], [null, null, null]); yes('PAN ZZZ', m.panNote('ZZZ')); yes('PAN ZZZ, India', m.panNote('ZZZ', 'India'))
for (const p of ['+91 98200 12345', '022-2345 6789', '9820012345 / 9820012346', '+971 4 123 4567', '']) ok(`phone ${p}`, m.phoneNote(p), null)
for (const p of ['12', 'abc', '9820012345, 12']) yes(`phone ${p}`, m.phoneNote(p))
for (const a of ['a@b.com', 'a@b.com; c@d.co.in', 'Desk <desk@b.com>, x@y.org;', '']) ok(`mail ${a}`, m.mailNote(a), null)
for (const a of ['notanemail', 'abc', 'a@b', 'a@b.com; wrong', 'a b@c.com']) yes(`mail ${a}`, m.mailNote(a))
ok('not saved for the booking', m.unknownMails('A@b.com; x@y.org', ['a@b.com']), ['x@y.org'])

const last = { rate: 95.59, day: '24/12/2026' }
ok('the usual move of a day', [m.fxJump(last, 95.9), m.fxJump(last, 91.5), m.fxJump(null, 9), m.fxJump(last, NaN), m.fxJump(last, 0)], [null, null, null, null, null])
ok('ten times too small', m.fxJump(last, 9.55), 'This is 90% below the last rate, 95.59 of 24/12/2026.'); yes('too large', /900% above/.test(m.fxJump(last, 955.9)))

ok('3 times is the edge', [m.farOff(700, 2100), m.farOff(700, 2101), m.farOff(700, 7000000), m.farOff(700, 100), m.farOff(700, 300), m.farOff(null, 5), m.farOff(0, 5)], [false, true, true, true, false, false, false])
console.log(`typed checks: ${n} checks passed`)
