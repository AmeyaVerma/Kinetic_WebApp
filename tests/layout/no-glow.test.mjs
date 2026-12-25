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
const imports = [...main.matchAll(/import '\.\/(?:index|styles\/[\w-]+)\.css'/g)].map((m) => m[0].match(/([\w-]+)\.css/)[1])
// 25 Dec: later sheets were added on purpose. They may follow no-glow only while they give no floating panel a shadow (cards, the top bar and the folded Home rows are not floating).
const after = imports.slice(imports.indexOf('no-glow') + 1)
assert.ok(imports.includes('no-glow'), 'no-glow.css is imported')
const FLOATING = /\[role='(menu|listbox|dialog|tooltip)'\]|\.shadow-(card|sm|md|lg|xl|2xl)/
for (const name of after) {
  const sheet = fs.readFileSync(`src/styles/${name}.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, sel, body] of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/box-shadow:\s*(?!none)/.test(body)) continue
    const aimed = sel.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '')
    assert.ok(!FLOATING.test(aimed), `${name}.css gives a floating panel a shadow after no-glow.css: ${sel.trim().slice(0, 120)}`)
  }
}
console.log('no-glow: 7 checks passed')
