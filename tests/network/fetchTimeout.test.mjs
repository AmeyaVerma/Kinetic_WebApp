// fetchTimeout: a quiet request is cut off; a read or sign-in call is sent once more, a save never; storage is left alone.
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const src = ts.transpileModule(readFileSync(new URL('../../src/lib/fetchTimeout.ts', import.meta.url), 'utf8'), { compilerOptions: { module: 99, target: 99 } }).outputText
const { withTimeout, RequestTimeout } = await import('data:text/javascript,' + encodeURIComponent(src))
const ms = { read: 50, write: 80 }
let fails = 0
const ok = (c, m) => { if (!c) { fails++; console.error('FAIL ' + m) } }
// a fetch that hangs the first `hang` times, then answers; it honours the abort signal
const mk = (hang) => { let n = 0; const f = (u, init) => { n++; if (n <= hang) return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))); return Promise.resolve(new Response('ok')) }; f.count = () => n; return f }
const U = 'https://x.supabase.co'
{ const b = mk(1); const r = await withTimeout(b, ms)(`${U}/rest/v1/profiles`); ok(r.ok && b.count() === 2, 'GET retried once after a stall') }
{ const b = mk(1); const r = await withTimeout(b, ms)(`${U}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' }); ok(r.ok && b.count() === 2, 'sign-in call retried once') }
{ const b = mk(1); let e = null; try { await withTimeout(b, ms)(`${U}/rest/v1/rpc/save_invoice`, { method: 'POST' }) } catch (x) { e = x }
  ok(e instanceof RequestTimeout && b.count() === 1, 'POST cut off, never sent twice') }
{ const b = mk(5); let e = null; try { await withTimeout(b, ms)(`${U}/rest/v1/profiles`) } catch (x) { e = x } ok(e instanceof RequestTimeout && b.count() === 2, 'GET gives up after two tries') }
{ const b = mk(0); const r = await withTimeout(b, ms)(`${U}/rest/v1/tenants`); ok(r.ok && b.count() === 1, 'a healthy call goes once') }
{ let passed = null; const b = (u, init) => { passed = init; return Promise.resolve(new Response('ok')) }; await withTimeout(b, ms)(`${U}/storage/v1/object/x`, { method: 'POST' }); ok(passed && !passed.signal, 'storage untouched') }
{ const b = mk(5); const c = new AbortController(); const p = withTimeout(b, ms)(`${U}/rest/v1/profiles`, { signal: c.signal }); c.abort(); let e = null; try { await p } catch (x) { e = x } ok(e && !(e instanceof RequestTimeout) && b.count() === 1, "caller's own abort is not retried") }
{ const b = (u, init) => Promise.resolve(new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(3)); init.signal.addEventListener('abort', () => c.error(new Error('aborted'))) } }))); const told = []
  let e = null; try { await withTimeout(b, ms, (u, m, read) => told.push([m, read]))(`${U}/rest/v1/profiles`) } catch (x) { e = x } ok(e instanceof RequestTimeout && /too long. Retry/.test(e.message) && told.length === 1 && told[0][1] === true, 'an answer that stops halfway is cut off too, and told once') }
{ const b = mk(0); const r = await withTimeout(b, ms)(`${U}/rest/v1/x`); ok((await r.text()).length > 0, 'the answer is still whole') }
{ const b = (u, init) => new Promise((res, rej) => { const t = setTimeout(() => res(new Response('ok')), 120); init.signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')) }) })
  const r = await withTimeout(b, { ...ms, slow: 300 })(`${U}/functions/v1/report-mail`, { method: 'POST' }); ok(r.ok, 'a server function has the longer limit') }
{ const empty = new Response(null, { status: 204 }); Object.defineProperty(empty, 'body', { value: new ReadableStream({ start(c) { c.close() } }) }) // Chrome gives a stream here
  let e = null, r = null; try { r = await withTimeout(() => Promise.resolve(empty), ms)(`${U}/rest/v1/rpc/save_x`, { method: 'POST' }) } catch (x) { e = x } ok(!e && r?.status === 204, 'a save that answers without content goes through') }
if (fails) process.exit(1)
console.log('fetchTimeout: 11 ok')
