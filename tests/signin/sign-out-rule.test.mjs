// When people are signed out (Siddharth, 22 Dec: "staff should be signed out after 15 days, admins after 30 days thats it"; SQL 2680). The real
// hook (src/lib/useIdleSignOut.ts) and signInLimit.ts on a clock moved by hand.   node tests/signin/sign-out-rule.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mock } from 'node:test'
import { build } from 'rolldown'

// react, the store and the Supabase client are stand-ins; everything else is the app's own code
const stubs = {
  react: `export const useEffect = (f) => { globalThis.T.cleanup = f() }; export const useSyncExternalStore = (s, g) => g()`,
  store: `const st = { session: { user: { id: 'u' } }, signOut: async () => { globalThis.T.out++ } }; export const useAuthStore = (f) => f(st); useAuthStore.getState = () => st; useAuthStore.setState = (s) => { globalThis.T.said = s.authError }`,
  supabase: `export const supabase = { rpc: async (f) => { globalThis.T.asked++; return globalThis.T.answer(f) } }`,
}
const { output } = await build({
  input: 'entry', write: false, output: { format: 'esm' },
  plugins: [{
    name: 'stubs',
    resolveId: (id) => id === 'entry' ? '\0entry' : id === 'react' ? '\0react' : id.endsWith('useAuthStore') ? '\0store' : id.endsWith('supabaseClient') ? '\0supabase' : undefined,
    load: (id) => id === '\0entry' ? `export * from '${process.cwd()}/src/lib/useIdleSignOut.ts'; export * from '${process.cwd()}/src/lib/signInLimit.ts'` : id.startsWith('\0') ? stubs[id.slice(1)] : undefined,
  }],
})
const app = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))

const MIN = 60_000, H = 60 * MIN, DAY = 24 * H
mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-12-22T04:00:00Z') })
const box = new Map()
globalThis.localStorage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) }
const on = new Map()
globalThis.window = { addEventListener: (e, f) => on.set(e, f), removeEventListener: (e) => on.delete(e), setInterval: (...a) => setInterval(...a), clearInterval: (t) => clearInterval(t) }
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const wait = async (ms, step = 10 * MIN) => { for (let left = ms; left > 0; left -= step) { mock.timers.tick(Math.min(step, left)); await settle() } }
const open = async (answer) => { globalThis.T?.cleanup?.(); globalThis.T = { out: 0, said: '', asked: 0, answer }; box.clear(); app.useIdleSignOut(); await settle(); return globalThis.T }
/** The server for a sign-in that started `age` ago. */
const server = (days, age = 0) => { const end = Date.now() - age + days * DAY; return () => ({ data: { days, left: Math.floor((end - Date.now()) / 1000), gone: false } }) }
const no = () => ({ data: { days: null, left: null, gone: false } })

let T
for (const [who, days] of [['Admin', 30], ['staff', 15]]) {
  T = await open(server(days))
  await wait(days * DAY - 31 * MIN); assert.equal(T.out, 0, `${who}: untouched for ${days} days less 31 minutes, still in`); assert.equal(app.useIdleWarning(), null)
  await wait(2 * MIN, MIN); assert.deepEqual(app.useIdleWarning(), { mins: 30, days }, `${who}: the 30-minute warning`)
  on.get('click')({ type: 'click' }); assert.deepEqual(app.useIdleWarning(), { mins: 30, days }, 'working on does not hide it')
  app.staySignedIn(); await wait(5 * MIN, MIN); assert.equal(app.useIdleWarning(), null, 'its button does, and it stays closed')
  await wait(10 * MIN, MIN); assert.deepEqual(app.useIdleWarning(), { mins: 15, days }, `${who}: the 15-minute warning comes all the same`)
  await wait(13 * MIN, MIN); assert.equal(T.out, 0, `${who}: a minute before the end, still in`)
  await wait(2 * MIN, MIN); assert.ok(T.out > 0, `${who}: out after ${days} days`); assert.ok(T.said.includes(`your ${days} days were up`), T.said)
  assert.equal(app.logoutScope(), 'local', `${who}: Log out ends this device only`)
}

// using it all the time does not stretch it
T = await open(server(15, 14 * DAY)); for (let i = 0; i < 25; i++) { on.get('mousemove')({ type: 'mousemove' }); await wait(H) }
assert.ok(T.out > 0, 'staff who keep working are out at 15 days too')
// opened after the end, and ended elsewhere
T = await open(server(15, 16 * DAY)); assert.ok(T.out > 0, 'opened on day 16: out at once')
T = await open(server(30)); await wait(DAY); assert.equal(T.out, 0); T.answer = () => ({ data: { days: null, left: null, gone: true } }); await wait(11 * MIN, MIN); assert.ok(T.out > 0, 'Log out everywhere or a new password: out within 11 minutes')
// an Admin made staff on day 20
T = await open(server(30, 20 * DAY)); await wait(H); assert.equal(T.out, 0); T.answer = server(15, 20 * DAY); await wait(11 * MIN, MIN); assert.ok(T.out > 0, 'made staff on day 20: out')
// no connection: the last answer stands, and the end still comes
T = await open(server(15, 14 * DAY)); T.answer = () => ({ error: {} }); await wait(23 * H); assert.equal(T.out, 0, 'offline for 23 hours: still in'); await wait(2 * H); assert.ok(T.out > 0, 'offline: out at 15 days')

// customers, agents, and everyone before SQL 2680 is there (or after it is undone): 8 hours idle, as before
for (const [who, answer] of [['customer', no], ['no SQL', () => ({ error: { message: 'no function' } })], ['nonsense', () => ({ data: 'yes' })]]) {
  T = await open(answer)
  await wait(7.9 * H); assert.equal(T.out, 0, `${who}: in at 7.9 idle hours`); assert.deepEqual(app.useIdleWarning(), { mins: 15, days: null }); assert.equal(app.logoutScope(), 'global')
  on.get('click')({ type: 'click' }); assert.equal(app.useIdleWarning(), null, `${who}: a click hides the idle warning`)
  await wait(8.1 * H); assert.ok(T.out > 0, `${who}: out after 8 idle hours`); assert.match(T.said, /480 minutes of inactivity/)
}
// the network drops at the start: asked again, then the days apply
T = await open(() => ({ error: {} })); T.answer = server(15); await wait(9 * H); assert.equal(T.out, 0, 'a first check that failed is tried again')
T.cleanup()

const read = (f) => fs.readFileSync(f, 'utf8')
assert.ok(!/7 days/.test(read('src/pages/LoginPage.tsx')), 'the sign-in page makes no 7-day promise')
assert.match(read('src/store/useAuthStore.ts'), /signOut\(\{ scope: logoutScope\(\) \}\)/)
console.log('sign-out-rule ok')
process.exit(0)
