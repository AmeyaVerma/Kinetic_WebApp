// Opening RKS or Fedrex from the company picker (Siddharth, 20 Dec): one colour screen from the picker to the app.
//   node tests/layout/company-handoff.test.mjs
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { readHandoff, withHandoffParam, isHandoffKind, HANDOFF_TTL_MS } from '../../src/lib/companyHandoff.ts'
import { flowStamp } from '../../scripts/flow-still.mjs'
import { farFrom, settle } from '../../src/lib/flow.ts'

const now = 1_000_000
const note = (kind, t) => JSON.stringify({ kind, t })
assert.equal(readHandoff(note('rks', now - 500), now), 'rks', 'a fresh RKS note is read')
assert.equal(readHandoff(note('fedrex', now), now), 'fedrex', 'a fresh Fedrex note is read')
assert.equal(readHandoff(note('kinetic', now), now), 'kinetic', 'Kinetic takes part too (Siddharth, 21 Dec: match RKS)')
assert.equal(readHandoff(note('rks', now - HANDOFF_TTL_MS), now), null, 'an old note is ignored')
assert.equal(readHandoff('nonsense', now), null, 'a broken note is ignored')
assert.equal(readHandoff(null, now), null, 'no note, no veil')
assert.ok(isHandoffKind('rks') && isHandoffKind('fedrex') && isHandoffKind('kinetic') && !isHandoffKind('other'), 'RKS, Fedrex and Kinetic')
assert.equal(withHandoffParam('https://rks.shippingdesk.in/', 'rks'), 'https://rks.shippingdesk.in/?sd-in=rks', 'the note rides along to another address')
assert.equal(withHandoffParam('https://rks.shippingdesk.in/freight?x=1#t', 'rks'), 'https://rks.shippingdesk.in/freight?x=1&sd-in=rks#t', 'the kept page keeps its query and hash')
assert.equal(withHandoffParam('https://kinetic.shippingdesk.in/', null), 'https://kinetic.shippingdesk.in/', 'no note, no change')

// the reload paints the liquid as it was left on the page before (else the screen jumps; kr/132)
const html = fs.readFileSync('index.html', 'utf8')
const css = fs.readFileSync('src/styles/company-handoff.css', 'utf8')
const flow = fs.readFileSync('src/lib/flow.ts', 'utf8')
assert.ok(html.includes(`/* ${flowStamp(flow)} */`), 'the still pictures are of the liquid as it is drawn now (else run node scripts/flow-still.mjs)')
for (const k of ['rks', 'fedrex', 'kinetic']) {
  assert.ok(new RegExp(`--still-${k}: url\\("data:image/webp;base64,`).test(html), `${k}: a still picture`)
  assert.ok(html.includes(`html[data-handoff='${k}'] { background: var(--still-${k});`), `${k}: painted before the scripts`)
  assert.ok(new RegExp(`\\.sd-veil-${k} \\{\\s*--veil-bg: var\\(--still-${k}\\);`).test(css), `${k}: the plain veil uses the same picture`)
}
// the liquid itself
assert.equal(settle(0), 0); assert.equal(settle(1), 1)
assert.equal(Math.round(farFrom([{ rect: { left: 0, top: 0, width: 0, height: 0 }, ink: 'rks' }], 300, 400)), 500, 'it covers the furthest corner')
for (const f of ['src/components/ui/Hello.tsx', 'src/components/ui/SignInHold.tsx', 'src/components/ui/CompanyVeil.tsx', 'src/components/layout/CompanySwitcher.tsx', 'src/pages/CompanyChooserPage.tsx']) assert.ok(/flowFill\(/.test(fs.readFileSync(f, 'utf8')), `${f} pours`)
assert.ok(/flowPossible = \(\) => typeof document !== 'undefined' && !reducedMotion\(\)/.test(flow), 'reduce motion: no liquid between the screens')
assert.ok(/sd-in/.test(html) && /history\.replaceState/.test(html), 'index.html takes the note off the address before the app reads it')
assert.ok(/prefers-reduced-motion: reduce/.test(css) && /html\.reduce-motion \.sd-veil/.test(css), 'reduce motion: the veil stands still')
const intro = fs.readFileSync('src/components/ui/CompanyIntro.tsx', 'utf8')
assert.ok(/intro-kl-stage/.test(intro), 'Kinetic keeps its own intro')
assert.ok(!/intro-rks-stage/.test(intro), 'the old RKS ribbon screen is gone')
assert.ok(/useState\(\(\) => !!veilKind && handoffKind\(\) === veilKind/.test(intro), 'RKS and Fedrex: the veil is up from the first render (no frame of the shell before its colours are set)')
console.log('company-handoff: the reload, the still pictures and the liquid: passed')
// the loading screens wear the app's look, each company its own (siddharth, 30 Dec)
const app = fs.readFileSync('src/App.tsx', 'utf8'), look = fs.readFileSync('src/styles/flow.css', 'utf8')
assert.ok(/return <BootCard kind=\{browserLoadingKind\(activeName\)\}/.test(app), 'one loading card for every company')
for (const k of ['rks', 'kinetic', 'fedrex']) assert.ok(look.includes(`.sd-boot[data-co='${k}'], .sd-veil-${k})`), `${k}: its own colours on both loading screens`)
assert.ok(/@media \(hover: none\) \{\s*\.sd-flow, \.sd-veil \{ position: absolute;/.test(look), 'touch screens: the opening screen runs on under the browser\'s own buttons')
// one opening screen from the first loading step to the last (siddharth's films, 31 Dec; kr/142)
const veil = fs.readFileSync('src/components/ui/CompanyVeil.tsx', 'utf8'), main = fs.readFileSync('src/main.tsx', 'utf8')
assert.ok(/createPortal\(<VeilView/.test(veil), 'the logo and the ship lie over the liquid, not under it')
assert.equal((main.match(/<VeilHost \/>/g) || []).length, 1, 'drawn once, at the root, so no loading step can take the logo away')
assert.ok(/useEffect|useLayoutEffect/.test(veil) && /export function CompanyVeil[\s\S]*?return null\n}/.test(veil), 'the loading steps only ask for it')
assert.ok(/if \(veilKind && handoffKind\(\) === veilKind\) forced = true/.test(intro), 'a company just picked always gets its whole opening, on its own address too')
assert.ok(/trim\(\)\.length > 20/.test(intro) && /veilElapsed\(\) \+ PAGE_MS/.test(intro), 'it does not lift off an empty page on slow internet')
assert.ok(/done\.current === companyId\) return/.test(intro), 'a renewed sign-in never brings it back over the page')
assert.ok(/if \(st\.out\) \{[^\n]*return \}/.test(flow), 'liquid that is running off never goes back to a full page')
assert.ok(/flowUp = \(\) => !!sheet && !st\.out/.test(flow), 'nor is it taken over by the next screen')
assert.ok(/under\(ink\); paint\(\)/.test(flow), 'after a reload the live liquid fades in over the still picture')
console.log('loading screens: passed')
