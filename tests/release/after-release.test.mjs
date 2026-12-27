// The check after a release (scripts/after-release.mjs) against a pretend website, Vercel, GitHub and mail service on this machine, with a pretend browser.
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40), OLDER = 'c'.repeat(40)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'after-')); fs.mkdirSync(path.join(dir, 'node_modules/pw'), { recursive: true })
fs.writeFileSync(path.join(dir, 'node_modules/pw/index.js'), `exports.chromium={launch:async()=>({close(){},newPage:async()=>{const h={};let t='';return{on:(e,f)=>{h[e]=f},async goto(u){const r=await fetch(u);t=await r.text();if(/BROKEN/.test(t))h.pageerror(new Error('x is not a function'));return{ok:()=>r.ok,status:()=>r.status}},async waitForFunction(){if(t.length<40)throw 1},async waitForTimeout(){},locator:()=>({innerText:async()=>t,count:async()=>1}),close(){}}}})}`)
const w = {}, calls = []
const page = 'Sign in to ShippingDesk with your e-mail address and password'
const srv = http.createServer((q, r) => {
  const u = q.url, j = (o, s = 200) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)) }
  if (q.method === 'POST') { let b = ''; q.on('data', (x) => { b += x }); q.on('end', () => { calls.push([u.split('?')[0], b]); if (/rollback/.test(u)) w.build = OLD; if (/promote/.test(u)) w.build = NEW; j({}) }); return }
  if (u.startsWith('/version.json')) return j({ build: w.build.slice(0, 12) + '-x' })
  if (u.startsWith('/build-files.json')) return j({ at: 1, files: ['assets/a.js', 'assets/b.js'] })
  if (u.startsWith('/assets/')) { const gone = w.missing && u.includes('b.js') && w.build === NEW; r.writeHead(gone ? 404 : 200, { 'content-type': 'text/javascript' }); return r.end() }
  if (u.startsWith('/v6/')) return j({ deployments: [{ uid: 'dNew', state: w.state ?? 'READY', ready: 1, meta: { githubCommitSha: NEW } }, { uid: 'dBad', state: 'READY', meta: { githubCommitSha: OLDER } }, { uid: 'dOld', state: 'READY', meta: { githubCommitSha: OLD } }] })
  if (u.startsWith('/repos/')) return j({ workflow_runs: w.none ? [] : [{ head_sha: OLD }] })
  if (w.flaky && w.hits++ < 1) return r.end('BROKEN')
  r.end(w.broken && w.build === NEW ? 'BROKEN' : page)
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const at = `http://127.0.0.1:${srv.address().port}`
const go = (o = {}, args = [], env = {}) => { Object.keys(w).forEach((k) => delete w[k]); Object.assign(w, { build: NEW, hits: 0 }, o); calls.length = 0
  return new Promise((res) => { const p = spawn('node', ['scripts/after-release.mjs', ...args], { env: { PATH: process.env.PATH, SITE_URL: at, VERCEL_API: at, GITHUB_API_URL: at, MAIL_API: at, GITHUB_REPOSITORY: 'x/y', SHA: NEW, POLL_MS: '30', AGAIN_MS: '30', WAIT_MINUTES: '0.02', PW_DIR: dir, PW_NAME: 'pw', VERCEL_TOKEN: 't', VERCEL_PROJECT_ID: 'p', RESEND_API_KEY: 'r', ALERT_MAIL_FROM: 'f@x.test', ALERT_MAIL_TO: 'a@x.test,b@x.test', ...env } }); let out = ''; p.stdout.on('data', (x) => { out += x }); p.stderr.on('data', (x) => { out += x }); p.on('close', (code) => res({ code, out, posts: calls.map((c) => c[0]), mail: calls.find((c) => c[0] === '/emails')?.[1] ?? '' })) }) }
let fails = 0; const ok = (c, m, x) => { if (!c) { fails++; console.error(`FAIL ${m}`, x) } }
let r = await go(); ok(r.code === 0 && !r.posts.length, 'a good release: nothing is touched', r)
r = await go({ flaky: true }); ok(r.code === 0 && !r.posts.length, 'one stray fault is looked at again, not put back', r)
r = await go({ broken: true }); ok(r.code === 1 && r.posts.join() === '/v1/projects/p/rollback/dOld,/emails' && /back on release aaaaaaaa/.test(r.out) && /database was not changed/.test(r.mail) && /b@x.test/.test(r.mail), 'a broken screen: back to the last release that passed, not just the one before; both mailed', r)
r = await go({ missing: true }); ok(r.code === 1 && /rollback\/dOld/.test(r.posts.join()) && /1 of 2 files/.test(r.out), 'a missing file counts', r)
r = await go({ broken: true, none: true }); ok(r.code === 1 && r.posts.join() === '/emails' && /by hand/.test(r.mail), 'no earlier release passed: said, not guessed', r)
r = await go({ broken: true }, [], { VERCEL_TOKEN: '' }); ok(r.code === 1 && r.posts.join() === '/emails' && /NOT put back/.test(r.out), 'without the Vercel settings it says so', r)
r = await go({ broken: true }, ['--look']); ok(r.code === 1 && !r.posts.length, '--look touches nothing', r)
r = await go({ build: OLD, state: 'ERROR' }); ok(r.code === 1 && /did not build/.test(r.out) && r.posts.join() === '/emails', 'a failed build is told, nothing put back', r)
r = await go({ build: OLD }); ok(r.code === 0 && r.posts.join() === '/v10/projects/p/promote/dNew', 'after going back once, the next release is switched on', r)
r = await go({ build: OLD, state: 'BUILDING' }); ok(r.code === 1 && /is not on the website after/.test(r.out), 'a release that never comes is told', r)
srv.close(); fs.rmSync(dir, { recursive: true, force: true })
if (fails) process.exit(1)
console.log('after-release: 10 ok')
