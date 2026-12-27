// kr/021: the robot check is off without a key, gives one answer per request with one, and says so in plain words when it cannot load. node tests/savefeedback/captcha.test.mjs
import fs from 'node:fs'
import ts from 'typescript'
let bad = 0; const ok = (n, c) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${n}`); if (!c) bad++ }
const src = fs.readFileSync('src/lib/captcha.ts', 'utf8')
const use = async (key, n) => import('data:text/javascript,' + encodeURIComponent(ts.transpileModule(src, { compilerOptions: { module: 'esnext', target: 'es2022' } }).outputText.replaceAll('import.meta.env.VITE_TURNSTILE_SITE_KEY', JSON.stringify(key)) + `\n//${n}`))
const boxes = []; let scripts = 0, mode = 'fine', seen = null, removed = 0
const el = (tag) => ({ tag, style: {}, remove() { const i = boxes.indexOf(this); if (i >= 0) boxes.splice(i, 1) } })
globalThis.window = { setTimeout, clearTimeout }
globalThis.document = { createElement: el, body: { appendChild: (b) => boxes.push(b) }, head: { appendChild: (s) => { scripts++; setTimeout(() => { if (mode === 'blocked') return s.onerror(); window.turnstile = { render: (_, o) => { seen = o; setTimeout(() => (mode === 'fails' ? o['error-callback']() : o.callback('t' + scripts + Math.random()))); return 'w1' }, remove: () => { removed++ } }; s.onload() }) } } }
const off = await use('', 1); ok('no key: nothing is asked and nothing is loaded', (await off.captchaToken()) === undefined && scripts === 0)
mode = 'blocked'; const on = await use('k1', 2); const e1 = await on.captchaToken().catch((e) => e.message); ok('blocked script: plain words', e1 === on.NO_CAPTCHA)
mode = 'fine'; const a = await on.captchaToken(), b = await on.captchaToken(); ok('the next try loads again, and only once', scripts === 2); ok('every request gets its own answer', a && b && a !== b); ok('the site key is sent', seen.sitekey === 'k1'); ok('the box is taken away', boxes.length === 0 && removed === 2)
mode = 'fails'; ok('a refused check: plain words', (await on.captchaToken().catch((e) => e.message)) === on.NO_CAPTCHA); ok('and its box is taken away', boxes.length === 0)
const store = fs.readFileSync('src/store/useAuthStore.ts', 'utf8'); const calls = store.match(/auth\.(signInWithPassword|signUp|resetPasswordForEmail)\(/g).length
ok('every sign-in, sign-up and reset sends the answer', calls === (store.match(/captchaToken: captcha/g) ?? []).length)
process.exit(bad ? 1 : 0)
