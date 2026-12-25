// Back stays inside the page (Siddharth, 24 Dec): a tab is one step, and "Back to the list" links pass over the steps made inside a page.
import assert from 'node:assert/strict'
import { tabMove } from '../../src/lib/historyStep.ts'
import { _resetForTest, stepsBackTo, trackEntry } from '../../src/lib/backState.ts'
assert.equal(tabMove('', 'tab=invoicing', undefined), 'push')                       // the first tab: a step
assert.equal(tabMove('?tab=invoicing', 'tab=documents', ''), 'replace')             // the next ones reuse it
assert.equal(tabMove('?tab=documents', '', ''), 'back')                             // the tab it started from
assert.equal(tabMove('?tab=documents', 'tab=documents', ''), 'stay')
assert.equal(tabMove('?tab=invoicing&invoice=1', 'tab=documents', undefined), 'push') // from an invoice opened by a link: Back returns to it
_resetForTest()
const at = (i, p) => trackEntry(`k${i}`, 'PUSH', p, i, null)
at(0, '/home'); at(1, '/freight'); at(2, '/freight/9'); at(3, '/freight/9'); at(4, '/freight/9')
assert.equal(stepsBackTo('/freight'), 3); assert.equal(stepsBackTo('/home'), null)
_resetForTest(); at(0, '/home'); at(1, '/freight/9'); at(2, '/freight/9')
assert.equal(stepsBackTo('/freight'), null) // came from Home: the list opens fresh
console.log('history steps: all checks passed')
