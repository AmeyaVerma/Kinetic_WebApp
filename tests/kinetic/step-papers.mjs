// Documents and Lifecycle in one tab (28 Dec): every paper and every document that can be made stands exactly once. Run: node tests/kinetic/step-papers.mjs
import assert from 'node:assert/strict'
import { documentOrder, placePapers, EXPORT_PAPERS, IMPORT_PAPERS } from '../../src/components/kinetic/klStepPapers.ts'
const EX = ['cro', 'vgm', 'clp', 'sb', 'hbl', 'sob', 'ci', 'nonhaz', 'coo'], IM = ['hbl', 'can', 'freight_cert', 'do', 'offloading', 'ci', 'msds']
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
// 30 Dec: two tabs. Documents has every paper once, what is made here first with the House BL on top; the certificate has its own step
let d = documentOrder('Import', placePapers('Import', imSteps, IM)); assert.deepEqual(d.made.map((p) => p.item ?? p.make), ['hbl', 'can', 'freight_cert', 'do', 'offloading', 'onboard']); assert.deepEqual(d.uploads.map((p) => p.item), ['ci', 'msds'])
d = documentOrder('Export', placePapers('Export', exSteps, EX)); assert.deepEqual(d.made.map((p) => p.item), ['hbl', 'cro', 'sob']); assert.deepEqual(d.uploads.map((p) => p.item).sort(), ['ci', 'clp', 'coo', 'nonhaz', 'sb', 'vgm'])
assert.equal(IMPORT_PAPERS.find((p) => p.item === 'freight_cert').step, 'lc_freight_certificate')
console.log('step papers: ok')
