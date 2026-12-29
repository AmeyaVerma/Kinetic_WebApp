// A save repeated after a dropped line (src/lib/saveOnce.ts, SQL 4039), and one small number asked once for the whole page (src/lib/coalesce.ts).   node tests/network/save-once.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const load = (f) => import('data:text/javascript,' + encodeURIComponent(ts.transpileModule(readFileSync(new URL(`../../src/lib/${f}.ts`, import.meta.url), 'utf8'), { compilerOptions: { module: 99, target: 99 } }).outputText))
const { answerLost, saveOnce } = await load('saveOnce'), { onceAWhile } = await load('coalesce')
const LOST = { data: null, error: { message: 'TypeError: Failed to fetch' } }, OK = { data: 'id-1', error: null }, MISSING = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
const REFUSED = { data: null, error: { code: 'P0001', message: 'Pick the party' } }
const says = (...l) => { const f = async () => { f.n++; return l[Math.min(f.n, l.length) - 1] }; f.n = 0; return f }

assert.equal(answerLost(LOST.error), true); assert.equal(answerLost(REFUSED.error), false); assert.equal(answerLost(null), false)
assert.equal(answerLost({ message: 'This is taking too long. Look whether it was saved before you try again.' }), true)
let a = says(LOST, OK), b = says(OK), r = await saveOnce(a, b, 1)
assert.deepEqual([r.data, r.lost, a.n, b.n], ['id-1', false, 2, 0], 'a lost answer: sent once more by itself')
a = says(LOST); r = await saveOnce(a, b, 1); assert.deepEqual([r.lost, r.safe, a.n], [true, true, 2], 'twice lost: the person presses again, and it is safe')
a = says(REFUSED); r = await saveOnce(a, b, 1); assert.deepEqual([r.lost, a.n, r.error.message], [false, 1, 'Pick the party'], 'a refusal is not sent again')
a = says(MISSING); b = says(LOST); r = await saveOnce(a, b, 1); assert.deepEqual([r.lost, r.safe, b.n], [true, false, 1], 'before SQL 4039: the old save, sent once only')

let t = 0, asked = 0, fine = true
const ask = onceAWhile(async () => { asked++; return fine }, 1000, () => t)
ask('rks'); ask('rks'); ask('rks'); assert.equal(asked, 1, 'three parts of a page, one question')
ask('kinetic'); assert.equal(asked, 2, 'another company is another question'); ask('kinetic', true); assert.equal(asked, 3, 'after a decision it is asked again')
t = 2000; ask('kinetic'); assert.equal(asked, 4)
fine = false; t = 4000; ask('kinetic'); await new Promise((f) => setTimeout(f, 5)); ask('kinetic'); assert.equal(asked, 6, 'a failed read is asked again')
console.log('save once, ask once: passed')
