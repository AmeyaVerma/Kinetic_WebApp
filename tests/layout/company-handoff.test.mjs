// Opening RKS or Fedrex from the company picker (Siddharth, 20 Dec): one colour screen from the picker to the app.
//   node tests/layout/company-handoff.test.mjs
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { readHandoff, withHandoffParam, isHandoffKind, HANDOFF_TTL_MS } from '../../src/lib/companyHandoff.ts'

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

// the reload paints the same gradient as the veil (else the screen jumps)
const html = fs.readFileSync('index.html', 'utf8')
const css = fs.readFileSync('src/styles/company-handoff.css', 'utf8')
for (const k of ['rks', 'fedrex', 'kinetic']) {
  const pre = html.match(new RegExp(`html\\[data-handoff='${k}'\\] \\{ background: (.*?) fixed;`))?.[1]
  const veil = css.match(new RegExp(`\\.sd-veil-${k} \\{\\s*--veil-bg: ([^;]*);`))?.[1]?.replace(/\s+/g, ' ')
  assert.ok(pre && veil, `${k}: both gradients found`)
  assert.equal(pre, veil, `${k}: index.html and the veil draw the same gradient`)
}
assert.ok(/sd-in/.test(html) && /history\.replaceState/.test(html), 'index.html takes the note off the address before the app reads it')
assert.ok(/prefers-reduced-motion: reduce/.test(css) && /html\.reduce-motion \.sd-veil/.test(css), 'reduce motion: the veil stands still')
const intro = fs.readFileSync('src/components/ui/CompanyIntro.tsx', 'utf8')
assert.ok(/intro-kl-stage/.test(intro), 'Kinetic keeps its own intro')
assert.ok(!/intro-rks-stage/.test(intro), 'the old RKS ribbon screen is gone')
assert.ok(/useState\(\(\) => !!veilKind && handoffKind\(\) === veilKind/.test(intro), 'RKS and Fedrex: the veil is up from the first render (no frame of the shell before its colours are set)')
console.log('company-handoff: 17 checks passed')
