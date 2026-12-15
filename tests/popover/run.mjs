// Filter and toolbar dropdowns stay inside the window (bug 15 Dec: Customer filter list cut off on the left on Chitra's screen).
//   node tests/popover/run.mjs
import assert from 'node:assert/strict'
import { placePopover } from '../../src/lib/popoverPlace.ts'

let n = 0
const check = (name, fn) => { fn(); n++; console.log(`ok  ${name}`) }
const btn = (left, width, top = 120, height = 32) => ({ left, right: left + width, top, bottom: top + height })
const inside = (p, size, view) => {
  const w = Math.min(size.width, p.maxWidth)
  assert.ok(p.left >= 8, `left ${p.left} past the left edge`)
  assert.ok(p.left + w <= view.width - 8, `right ${p.left + w} past the right edge`)
  assert.ok(p.top >= 8, `top ${p.top} past the top edge`)
}

const panel = { width: 256, height: 330 }

check('a button near the left edge opens to the right, not off the page', () => {
  const view = { width: 1280, height: 680 }
  const p = placePopover(btn(12, 140), panel, view)
  assert.equal(p.left, 12)
  inside(p, panel, view)
})

check('a button with room on its left keeps lining up with its right edge', () => {
  const view = { width: 1440, height: 900 }
  const p = placePopover(btn(600, 140), panel, view)
  assert.equal(p.left, 740 - 256)
})

check('a button at the right edge (Columns) stays inside the window', () => {
  const view = { width: 1024, height: 768 }
  const p = placePopover(btn(940, 76), panel, view)
  assert.equal(p.left + 256, 1016)
  inside(p, panel, view)
})

check('a narrow window just bigger than the panel slides the panel inside', () => {
  const view = { width: 270, height: 700 }
  const p = placePopover(btn(150, 100), panel, view)
  inside(p, panel, view)
})

check('a window narrower than the panel shrinks the panel to fit', () => {
  const view = { width: 200, height: 700 }
  const p = placePopover(btn(20, 100), panel, view)
  assert.equal(p.maxWidth, 184)
  inside(p, panel, view)
})

check('opens under the button when there is room', () => {
  const p = placePopover(btn(100, 140, 120), panel, { width: 1280, height: 800 })
  assert.equal(p.top, 160)
  assert.equal(p.maxHeight, 800 - 8 - 160)
})

check('opens above the button near the bottom of the window', () => {
  const view = { width: 1280, height: 700 }
  const p = placePopover(btn(100, 140, 600), panel, view)
  assert.equal(p.top, 600 - 8 - 330)
  inside(p, panel, view)
})

check('a short window keeps the panel under the button and caps its height', () => {
  const view = { width: 1280, height: 400 }
  const p = placePopover(btn(100, 140, 150), panel, view)
  assert.equal(p.top, 190)
  assert.equal(p.maxHeight, 400 - 8 - 190)
})

console.log(`\n${n} popover placement checks passed`)
