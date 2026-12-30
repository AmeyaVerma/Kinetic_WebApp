// kr/127: light and dark flow out of the switch that was pressed, all three companies
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = (f) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')
test('every switch hands its own button to the flow', () => {
  const t = read('components/layout/ThemeToggle.tsx')
  assert.equal((t.match(/withThemeFlow\(/g) ?? []).length, 2)
  assert.doesNotMatch(t, /withThemeFade\(/)
  assert.match(read('pages/SettingsPage.tsx'), /withThemeFlow\(/)
})
test('it runs at every company, and falls back when motion is reduced or the browser cannot', () => {
  const k = read('lib/motionKit.ts'), f = k.slice(k.indexOf('export function withThemeFlow'))
  assert.match(f.slice(0, 400), /!motionOn\(\) \|\| !d\.startViewTransition\) \{ withThemeFade\(apply\); return \}/)
  assert.doesNotMatch(f.slice(0, 1500), /rksMotionOn/)
  assert.match(read('styles/theme-flow.css'), /::view-transition-new\(root\)/)
})
