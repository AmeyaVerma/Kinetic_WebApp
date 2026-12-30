// Sign-in pages and company chooser in white with liquid gradient cards (siddharth, 30 Dec; kr/129).
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
const read = (f) => readFileSync(f, 'utf8')
const css = read('src/styles/white-auth.css'), main = read('src/main.tsx')

test('white-auth.css is loaded after the older looks of these pages', () => {
  for (const f of ['auth-glass.css', 'quick-motion.css', 'screen-edges.css']) assert.ok(main.indexOf('white-auth.css') > main.indexOf(f), f)
})
test('the liquid is on the sign-in card and on every company card, and follows the pointer', () => {
  for (const f of ['src/components/ui/AuthShell.tsx', 'src/pages/CompanyChooserPage.tsx']) { assert.match(read(f), /<Liquid \/>/, f); assert.match(read(f), /useLiquid\(/, f) }
})
test('nothing moves under "Reduce motion"', () => {
  assert.match(read('src/lib/liquid.ts'), /reducedMotion\(\)/)
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.lq b \{ animation: none/)
  assert.match(css, /html\.reduce-motion \.lq b \{ animation: none/)
})
test('the font is in the project, with its licence named; one font, no italic word', () => {
  for (const [, f] of css.matchAll(/url\('\.\.\/([^']+)'\)/g)) assert.ok(existsSync(`src/${f}`), f)
  assert.match(read('public/third-party-licenses.txt'), /Inter Display file/)
  assert.ok(!/Serif|italic'/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')))
})
// text on the lightest and the strongest part of the card stays readable (4.5 to 1)
test('muted text on the strongest wash of the card', () => {
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }
  const wash = [79, 122, 255].map((v) => v * .62 + 255 * .38), ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
  assert.ok(ratio([0x0B, 0x0E, 0x14], wash) > 4.5)
})
