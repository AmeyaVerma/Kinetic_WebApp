// kr/017: after a save only the saved booking is read again, and an older answer never replaces a newer one.   node tests/lists/refresh-one.test.mjs
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const js = ts.transpileModule(readFileSync('src/lib/coalesce.ts', 'utf8'), { compilerOptions: { module: 'esnext', target: 'es2022' } }).outputText
const { coalesce, counted, refreshOne } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
let failed = 0, k = 0
const is = (what, got, want) => { const ok = got === want; if (!ok) failed++; console.log(`${ok ? 'ok' : 'FAIL'} ${what}${ok ? '' : `: got ${got}, wanted ${want}`}`) }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
function desk() {
  const d = { db: 1, screen: 0, whole: 0, ones: 0, n: { begun: 0, open: 0 }, key: `t${++k}` }
  d.slow = 5; d.readWhole = coalesce(() => counted(d.n, async () => { d.whole++; const v = d.db; await wait(d.slow); d.screen = v }))
  d.one = (ms = 5, fail) => refreshOne(d.key, d.n, async () => { d.ones++; const v = d.db; await wait(ms); if (fail === 'throw') throw new Error('x'); return fail ? null : () => { d.screen = v } }, () => d.readWhole())
  return d
}
let d = desk(); d.db = 2; await d.one(); is('a save reads one booking', `${d.screen} ${d.ones} ${d.whole}`, '2 1 0')
d = desk(); await d.one(5, 'gone'); is('a booking that cannot be read: the whole list', d.whole, 1)
d = desk(); await d.one(5, 'throw'); is('no connection for the one: the whole list', d.whole, 1)
d = desk(); { d.slow = 20; const w = d.readWhole(); await wait(2); d.db = 2; await d.one(); await w; is('whole read under way: it is read again, the newest stays', `${d.screen} ${d.ones} ${d.whole}`, '2 0 2') }
d = desk(); { const o = d.one(30); await wait(2); d.db = 2; await d.readWhole(); is('whole read finishes first', d.screen, 2); await o; is('the older single answer does not replace it', d.screen, 2) }
d = desk(); { const a = d.one(20); await wait(2); d.db = 3; await Promise.all([a, d.one(), d.one()]); is('three saves in a row share reads and end on the last', `${d.screen} ${d.ones}`, '3 2') }
process.exit(failed ? 1 : 0)
