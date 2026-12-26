// 26 Dec: two faults found by clicking through Settings signed in.
//  1. The "Saved" tick replaced the inside of a button React owns, and the next change to that button broke the whole tab.
//  2. Settings and the Bin and year close page inside it both kept their open tab in ?tab=, so Year close and Monthly export opened Company.
//   node tests/layout/saved-tick.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'

const kit = fs.readFileSync('src/lib/motionKit.ts', 'utf8')
assert.doesNotMatch(kit, /\b(btn|el|host|body|row)\.(innerHTML|innerText|textContent)\s*=/, 'motionKit must not replace the content of an element React draws')
const safety = fs.readFileSync('src/pages/admin/SafetyPage.tsx', 'utf8')
assert.match(safety, /useUrlParam\(embedded \|\| inTab \? 'sub' : 'tab'/, 'inside Settings the Bin page must keep its tab in ?sub=')
console.log('saved-tick: 2 checks passed')
