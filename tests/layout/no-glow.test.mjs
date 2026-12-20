// No glow behind menus and pop-ups (Siddharth, 20 Dec): RKS and Fedrex floating panels get one slim shadow (none in dark mode).
//   node tests/layout/no-glow.test.mjs
import fs from 'node:fs'
import assert from 'node:assert/strict'
const css = fs.readFileSync('src/styles/no-glow.css', 'utf8')
const main = fs.readFileSync('src/main.tsx', 'utf8')
assert.ok(/data-tenant='rks'\], \[data-tenant='fedrex'\]/.test(css), 'rules cover RKS and Fedrex')
assert.ok(/\[role='menu'\]/.test(css) && /\.shadow-card/.test(css) && /\.shadow-lg/.test(css), 'menus and shadow classes covered')
assert.ok(/box-shadow: 0 1px 3px rgba\(15, 23, 42, 0\.10\) !important/.test(css), 'light mode: one slim shadow')
assert.ok(/html\.dark[^{]*\{\s*box-shadow: none !important/.test(css), 'dark mode: no shadow')
assert.ok(/:not\(\.sd-auth \*\)/.test(css), 'sign-in page and company picker left alone')
assert.ok(!/\]\)\s+:not\(\.sd-auth \*\)/.test(css), 'sd-auth exclusion sits on the panel, not on everything inside it (no boxes around menu text)')
const imports = [...main.matchAll(/import '\.\/(?:index|styles\/[\w-]+)\.css'/g)].map((m) => m[0])
assert.equal(imports[imports.length - 1], "import './styles/no-glow.css'", 'no-glow.css is the last stylesheet imported, so it wins')
console.log('no-glow: 7 checks passed')
