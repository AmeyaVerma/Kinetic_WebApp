// Sign-in pages and company chooser in white with liquid gradient cards (siddharth, 30 Dec; kr/129).
import test from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { existsSync, readFileSync } from 'node:fs'
const read = (f) => readFileSync(f, 'utf8')
const css = read('src/styles/white-auth.css'), main = read('src/main.tsx')

test('white-auth.css is loaded after the older looks of these pages', () => {
  for (const f of ['auth-glass.css', 'quick-motion.css', 'screen-edges.css']) assert.ok(main.indexOf('white-auth.css') > main.indexOf(f), f)
})
test('the liquid is on the sign-in card and on every company card, each in its own company colours', () => {
  for (const f of ['src/components/ui/AuthShell.tsx', 'src/pages/CompanyChooserPage.tsx']) assert.match(read(f), /<Liquid \/>/, f)
  assert.match(read('src/pages/CompanyChooserPage.tsx'), /data-co=\{c\.kind\}/)
  for (const k of ['rks', 'kinetic', 'fedrex']) assert.match(css, new RegExp(`chooser-card\\[data-co='${k}'\\] \\{ --lq-1:`), k)
})
test('it is a liquid, not a shape that slides: no ring, no part moved as one piece', () => {
  assert.ok(!/lq-band|lq-second|data-reach/.test(css + read('src/components/ui/Liquid.tsx') + read('src/lib/liquid.ts')))
})
test('a push travels, stays small, and settles back', () => {
  const src = read('src/lib/liquid.ts'), js = ts.transpileModule(src.slice(src.indexOf('/** f read between'), src.indexOf('function paint(')), { compilerOptions: { target: 'ES2022' } }).outputText.replace(/export /g, '')
  const { stepLiquid, pushLiquid } = new Function(`${js}; return { stepLiquid, pushLiquid }`)()
  const gw = 20, gh = 24, c = { gw, gh, asp: .8, d: new Float32Array(gw * gh * 2), v: new Float32Array(gw * gh * 2), tmp: new Float32Array(gw * gh * 2), energy: 0 }
  for (let i = 0; i < 40; i++) { pushLiquid(c, .2 + i * .015, .5, .02, 0); stepLiquid(c, 1 / 30) }
  const far = Math.max(...c.d.map(Math.abs)), moved = c.d.filter((x) => Math.abs(x) > .02).length
  assert.ok(far > .1 && far <= .51, `pushed ${far}`); assert.ok(moved > 60 && c.d.every(Number.isFinite))
  for (let i = 0; i < 300; i++) stepLiquid(c, 1 / 30)
  assert.ok(Math.max(...c.d.map(Math.abs)) < .01, 'back to rest')
})
test('nothing moves under "Reduce motion", and a browser without WebGL2 shows the still gradient', () => {
  assert.match(read('src/lib/liquid.ts'), /still = reducedMotion\(\)/)
  assert.match(css, /\.lq::before \{/); assert.match(css, /\.lq\.is-live::before \{ opacity: 0/)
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

// siddharth, 31 Dec: "the gradients are very grainy and not fluid they have lines in them" (kr/134). A formula of random numbers rounds differently
// from one graphics card to the next, and its squares then no longer meet; and a small picture stretched over a card shows its steps.
test('nothing in the liquid can tear: no grid of random numbers, in the cards or between the screens', () => {
  for (const f of ['src/lib/liquid.ts', 'src/lib/flow.ts']) { const s = read(f); assert.ok(!/123\.34|float h\(vec2|float n\(vec2/.test(s), f); assert.match(s, /float s\(vec2 p\)\{[^}]*sin\(dot/, f) }
})
test('drawn point for point, lighter on a slower computer, and at rest when nobody is there', () => {
  const src = read('src/lib/liquid.ts'), js = ts.transpileModule(src.slice(src.indexOf('/** How many points'), src.indexOf('function start(')), { compilerOptions: { target: 'ES2022' } }).outputText.replace(/export /g, '')
  const { paceAt, drawnSize } = new Function(`${js}; return { paceAt, drawnSize }`)()
  assert.deepEqual(drawnSize(420, 450, 2, 0), [420, 450]); const [w, h] = drawnSize(1500, 240, 1, 0); assert.ok(w > 1200 && Math.abs(w / h - 6.25) < 0.05)
  assert.ok(drawnSize(1500, 240, 1, 2)[0] < drawnSize(1500, 240, 1, 1)[0])
  assert.equal(paceAt(0), 1); assert.equal(paceAt(26000), 1); assert.ok(paceAt(28500) > 0 && paceAt(28500) < 1); assert.equal(paceAt(60000), 0)
  assert.match(src, /soft = drawnByHand\(gl\)/); assert.match(src, /still = reducedMotion\(\) \|\| soft/)
})
