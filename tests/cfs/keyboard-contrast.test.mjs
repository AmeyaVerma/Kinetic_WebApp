// Fedrex: the keyboard rules hold there too, and its own colours read at 4.5:1, light and dark (fr/006).   node tests/cfs/keyboard-contrast.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const src = (f) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')
for (const f of ['components/ui/Modal.tsx', 'components/ui/DateInput.tsx', 'lib/tabArrows.ts', 'lib/badDate.ts']) assert.ok(!/['"]fedrex['"]/.test(src(f)), `${f}: leaves Fedrex out`)
for (const f of ['components/layout/Layout.tsx', 'components/portalShell/PortalShell.tsx']) assert.ok(/useTabArrows\(\)/.test(src(f)), `${f}: tabs by arrow keys`)
assert.ok(/kind === 'fedrex'\) return .*<NoAccessNote/.test(src('components/layout/RouteGuard.tsx')), 'a blocked page says so in place')
const ui = src('components/cfs/ui.tsx')
assert.ok(/rowKeys\(onClick\)/.test(ui) && /role="alert"/.test(ui) && /aria-pressed=/.test(ui), 'rows, error lines and tabs')
for (const f of ['components/cfs/FxPaidSidebar.tsx', 'components/cfs/AdvanceForms.tsx', 'pages/cfs/CfsInvoice.tsx', 'pages/cfs/CfsBilling.tsx', 'pages/cfs/CfsBills.tsx', 'pages/cfs/CfsOut.tsx', 'pages/cfs/CfsYard.tsx', 'pages/cfs/CfsJobOrderPage.tsx', 'pages/cfs/CfsVesselsPage.tsx', 'pages/cfs/CfsBuyRates.tsx', 'pages/cfs/TariffForm.tsx', 'pages/cfs/CustomerTariff.tsx', 'components/cfs/YardModals.tsx']) assert.ok(/if \(stopAtBadDate\(/.test(src(f)), `${f}: saves over a wrong date`)

// the colours, read from the style file: the first block is light, .dark is dark
const css = src('styles/fedrex-glass.css')
const block = (sel) => { const i = css.indexOf(sel + ' {'); assert.ok(i >= 0, sel); return Object.fromEntries([...css.slice(i, css.indexOf('\n}', i)).matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1], m[2]])) }
const lum = (h) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
let n = 0
const light = block("html[data-tenant='fedrex']"), dark = { ...light, ...block("html[data-tenant='fedrex'].dark") }
for (const [name, v] of [['light', light], ['dark', dark]]) {
  for (const t of ['text', 'text-muted', 'accent', 'danger', 'warning', 'success']) for (const b of ['bg', 'surface']) if (v[t] && v[b]) { n++; assert.ok(ratio(v[t], v[b]) >= 4.5, `${name}: ${t} on ${b} is ${ratio(v[t], v[b]).toFixed(2)}`) }
  for (const k of Object.keys(v).filter((x) => /^chip-.*-fg$/.test(x))) { const b = v[k.replace(/-fg$/, '-bg')]; if (b) { n++; assert.ok(ratio(v[k], b) >= 4.5, `${name}: ${k} is ${ratio(v[k], b).toFixed(2)}`) } }
}
assert.ok(n >= 24, `only ${n} pairs found`)
console.log(`Fedrex keyboard and contrast: passed (${n} colour pairs)`)
