// The touch animations (kr/133): the rules that decide when one plays, and that they stay out of the way.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fieldTakesContainerNo, isFillWord, isNeeded, isSealField, justFull, normaliseNo, putRight, totalsDiffer } from '../../src/lib/touchRules.ts'
const read = (f) => readFileSync(f, 'utf8')

test('a container number is judged only when it is whole, and not in a search box', () => {
  assert.equal(normaliseNo('abcu 123456-7'), 'ABCU1234567')
  assert.ok(fieldTakesContainerNo('text', 'Container no.', 'ABCU1234567'))
  assert.ok(!fieldTakesContainerNo('text', 'Container no.', 'ABCU12345'))
  assert.ok(!fieldTakesContainerNo('search', '', 'ABCU1234567'))
  assert.ok(!fieldTakesContainerNo('text', 'Search bookings', 'ABCU1234567'))
})
test('a seal, not a count of seals or a remark on one', () => {
  assert.ok(isSealField('Seal no.')); assert.ok(isSealField('Custom seal, ABCU1234567'))
  for (const t of ['Seals sent', 'Seal damage', 'Why the seal differs', 'Box']) assert.ok(!isSealField(t), t)
})
test('what flies to the total is the difference', () => {
  assert.equal(totalsDiffer('₹1,00,000.00', '₹1,45,000.00'), '+45,000')
  assert.equal(totalsDiffer('500', '250.5'), '−249.5')
  assert.equal(totalsDiffer('500', '500.00'), null)
  assert.equal(totalsDiffer('', '500'), null)
})
test('nothing plays on opening: the first known state is only remembered', () => {
  assert.deepEqual(putRight(null, []), []); assert.deepEqual(putRight(['vessel', 'pol'], ['pol']), ['vessel']); assert.deepEqual(putRight(['vessel'], null), [])
  assert.ok(!justFull(null, { done: 4, of: 4 })); assert.ok(justFull({ done: 3, of: 4 }, { done: 4, of: 4 }))
  assert.ok(!justFull({ done: 4, of: 4 }, { done: 4, of: 4 })); assert.ok(!justFull({ done: 0, of: 0 }, { done: 0, of: 0 }))
})
test('only a press that fills the form', () => { assert.ok(isFillWord('Use these details')); assert.ok(!isFillWord('Save')) })
test('Reduce motion and paper: off, and a delete is a plain Yes', () => {
  assert.match(read('src/styles/touches.css'), /prefers-reduced-motion: reduce/); assert.match(read('src/styles/touches.css'), /reduce-motion/); assert.match(read('src/styles/touches.css'), /@media print/)
  const d = read('src/components/ui/DeleteButton.tsx')
  assert.match(d, /if \(!hold\) return <button[^>]*onClick=\{onYes\}/); assert.match(d, /e\.detail === 0\) onYes\(\)/)
})
test('the drop is for a save that went through', () => assert.match(read('src/lib/saveFeedback.ts'), /outcome\.kind === 'saved'\) \{ onSaved\(el\)/))
test('Kinetic and Fedrex get the drop, not the RKS words', () => assert.match(read('src/lib/saveFeedback.ts'), /if \(!enabled\(\)\) return/))
test('a grey Next calls the box that is still needed', () => {
  assert.ok(isNeeded('POL', ['customer', 'POL'])); assert.ok(!isNeeded('POD', ['a POD that is not the POL'])); assert.ok(!isNeeded('', ['']))
  for (const f of ['nvocc/NewBookingWizard', 'rks-booking/NewBooking']) assert.match(read(`src/components/${f}.tsx`), /stepNeeded\.length \? callMissing\(e\.currentTarget, stepNeeded\) : go\(step \+ 1\)/)
})
