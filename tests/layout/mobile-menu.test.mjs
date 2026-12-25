// Top-bar dropdowns on a phone (Siddharth, 22 Dec: "menu drop down not working in mobile"; Finance showed only its top edge on his iPhone).
// Guards what the fix rests on: a menu that opens from the sideways-scrolling row is drawn outside that row, and still closes and opens right.
//   node tests/layout/mobile-menu.test.mjs
import fs from 'node:fs'
import assert from 'node:assert/strict'

const read = (p) => fs.readFileSync(p, 'utf8')
let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n++ }

// 1. The pop-up leaves the row (into the bar) whenever the row scrolls, and stays in place on a computer
const spot = read('src/components/layout/useMenuSpot.ts')
ok(/overflowX !== 'visible'/.test(spot) && /layer: scrolls \? btn\.closest\('header'\) : null/.test(spot), 'the layer is the bar when the row scrolls, and nothing on a computer')
ok(/createPortal\(menu, layer\)/.test(spot), 'inMenuLayer draws the pop-up in the layer')
ok(/maxHeight: Math\.max\(0, window\.innerHeight/.test(spot) && /overflowY: 'auto'/.test(spot), 'a long menu ends inside the visible screen and scrolls')

// 2. Every group menu of the three companies uses it, and a tap inside the pop-up is not a tap outside
for (const [f, fn] of [['src/components/layout/RksTopNav.tsx', 'NavGroup'], ['src/components/layout/FedrexTopNav.tsx', 'FxGroup']]) {
  const src = read(f)
  const body = src.slice(src.indexOf(`function ${fn}`), src.indexOf('\n}\n', src.indexOf(`function ${fn}`)))
  ok(/inMenuLayer\(layer,/.test(body), `${fn} draws its menu through inMenuLayer`)
  ok(/useDismiss\(open, \(\) => setOpen\(false\), box, menu\)/.test(body) && /<div ref=\{menu\} role="menu"/.test(body), `${fn} counts its pop-up as inside`)
}

// 3. The phone's 44 px rule for the bar's buttons must not put a menu's rows side by side
const base = read('src/index.css')
ok(/header :is\(\[role='menu'\], \[role='listbox'\]\) :is\(button, a\) \{ display: flex; justify-content: flex-start; \}/.test(base), 'menu rows stay one under the other on a phone')

// 4. The company list and the profile menu open inside the screen on a phone
const full = read('src/styles/full-width.css')
ok(/@media \(max-width: 639px\) \{\s*html\[data-shell='full'\] \.shell-tools-left > \.relative \{ position: static; \}[^}]*left: var\(--shell-pad\)/.test(full), 'the company list opens from the left edge of the page on a phone')
ok(/\.rks-topnav > \.rks-topnav-tools \{ margin-left: auto; \}/.test(full), 'the icons keep to the right on a phone')

console.log(`mobile-menu: ${n} checks passed`)
