// Documents and Lifecycle in one tab (28 Dec): every paper and every document that can be made stands exactly once. Run: node tests/kinetic/step-papers.mjs
import assert from 'node:assert/strict'
import { placePapers, EXPORT_PAPERS, IMPORT_PAPERS } from '../../src/components/kinetic/klStepPapers.ts'
const EX = ['cro', 'vgm', 'clp', 'sb', 'hbl', 'sob', 'ci', 'nonhaz', 'coo'], IM = ['hbl', 'can', 'do', 'offloading', 'ci', 'msds']
const all = (r) => [...[...r.at.values()].flat(), ...r.loose]
const once = (r, items, makes) => {
  assert.deepEqual(all(r).map((p) => p.item).filter(Boolean).sort(), [...items].sort())
  assert.deepEqual(all(r).map((p) => p.make).filter(Boolean).sort(), [...makes].sort())
}
const exSteps = EXPORT_PAPERS.map((p) => p.step), imSteps = IMPORT_PAPERS.map((p) => p.step)
let r = placePapers('Export', exSteps, EX); once(r, EX, ['cro', 'onboard']); assert.deepEqual(r.loose.map((p) => p.item), ['ci', 'nonhaz', 'coo'])
r = placePapers('Import', imSteps, IM); once(r, IM, ['onboard', 'can', 'do', 'offloading']); assert.deepEqual(r.loose.map((p) => p.item), ['ci', 'msds'])
r = placePapers('Import', [], IM); once(r, IM, ['onboard', 'can', 'do', 'offloading']); assert.equal(r.at.size, 0) // no step for it: under Papers and money, never lost
r = placePapers('Export', exSteps, EX.filter((x) => x !== 'sb')); assert.equal(r.at.has('lc_sb_leo'), false) // cross trade
console.log('step papers: ok')
