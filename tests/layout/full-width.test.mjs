// Full-width shell (Siddharth, 20 Dec): RKS and Fedrex pages use the whole screen at every desktop size.
// This guards the central pieces so a later change can't bring a width cap back without this test failing.
//   node tests/layout/full-width.test.mjs
import fs from 'node:fs'
import assert from 'node:assert/strict'

const read = (p) => fs.readFileSync(p, 'utf8')
let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n++ }

// 1. Layout marks RKS and Fedrex as full width and gives their <main> no cap
const layout = read('src/components/layout/Layout.tsx')
ok(/dataset\.shell = 'full'/.test(layout), 'Layout sets data-shell="full"')
const fullMain = layout.match(/fullWidthShell\(kind\)\s*\?\s*`([^`]*)`/)
ok(fullMain, 'Layout has a separate <main> class list for the full-width shell')
ok(!/max-w-/.test(fullMain[1]) && !/mx-auto/.test(fullMain[1]), `full-width <main> has no width cap: ${fullMain[1]}`)
ok(/app-main/.test(fullMain[1]), 'full-width <main> carries app-main')
const prefs = read('src/components/layout/shellPrefs.ts')
ok(/kind === 'rks' \|\| kind === 'fedrex' \|\| kind === 'kinetic'/.test(prefs), 'full width applies to RKS, Fedrex and Kinetic')

// 2. The CSS lifts the caps on the page, the RKS bar and the hero, and stretches every page's outer box
const css = read('src/styles/full-width.css')
ok(/main\.app-main \{[^}]*max-width: none/.test(css), 'main.app-main has max-width: none')
ok(/\.rks-topnav,\s*\n?\s*html\[data-shell='full'\]:is\(\[data-tenant='rks'\],\[data-tenant='kinetic'\]\) \.rks-hero-slot \{[^}]*max-width: none/.test(css), 'RKS and Kinetic bar and hero have max-width: none')
ok(/\.page-in > :not\(\.fixed\)[^{]*\{ max-width: none; \}/.test(css), 'every page root is stretched')

// 3. full-width.css loads after glass.css, so it wins over the old 1480 px caps there
const main = read('src/main.tsx')
ok(main.indexOf("styles/full-width.css") > main.indexOf("styles/glass.css"), 'full-width.css is imported after glass.css')

// 4. No shell part brings a fixed page width back
for (const f of ['src/components/layout/RksTopNav.tsx', 'src/components/layout/FedrexTopbar.tsx']) {
  ok(!/max-w-\[1[0-9]{3}px\]/.test(read(f)), `${f} has no 1000+ px cap`)
}

// 5. Ameya (21 Dec): RKS and Fedrex never show a side menu; the menu is in the top bar at every width
ok(/\{!glass && <RksSidebar \/>\}/.test(layout), 'Layout draws no side menu for a glass company (all three since 21 Dec)')
ok(!/FedrexSidebar/.test(layout), 'Layout never draws the Fedrex side menu')
for (const f of ['src/components/layout/RksTopNav.tsx', 'src/components/layout/FedrexTopNav.tsx']) {
  const src = read(f)
  ok(!/toggleSidebar/.test(src), `${f} has no button that opens a side menu`)
  ok(/className=("rks-mainnav"|\{`rks-mainnav)/.test(src) && !/xl:flex/.test(src), `${f} shows its menu at every width`)
}
ok(/\.rks-topnav \.rks-mainnav \{[^}]*overflow-x: auto/.test(css), 'under 1280 px the menu row scrolls sideways')

console.log(`full-width: ${n} checks passed`)
