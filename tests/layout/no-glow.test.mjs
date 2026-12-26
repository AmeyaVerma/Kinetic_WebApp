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
// Looks approved later (calm glass, fewer colours, typography, phone view ...) load after it, so "the last file" is no longer the test (22 to 25 Dec). What must
// hold is that nothing loaded after it gives a floating panel a shadow again: such a rule would win.
const imports = [...main.matchAll(/import '\.\/((?:index|styles\/[\w-]+)\.css)'/g)].map((m) => m[1])
const at = imports.indexOf('styles/no-glow.css')
assert.ok(at > imports.indexOf('styles/kinetic-v2.css') && at > 0, 'no-glow.css is loaded after the company looks')
for (const f of imports.slice(at + 1)) {
  const text = fs.readFileSync(`src/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, sel, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/box-shadow:(?!\s*(?:none|0 0 0 0))/.test(body)) continue
    const names = sel.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '') // what a rule leaves out is not what it covers
    assert.ok(!/\[role='?(?:menu|listbox|dialog|tooltip)|\.absolute|\.fixed|\.shadow-(?:card|sm|md|lg|xl|2xl)|shadow-\[/.test(names), `${f} gives a floating panel a shadow again: ${sel.trim().slice(0, 160)}`)
  }
}
console.log('no-glow: 7 checks passed')
