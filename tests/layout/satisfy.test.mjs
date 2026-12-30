// Ticks, round choices and boxes to type in, all three companies (siddharth, 30 Dec; kr/128).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const css = readFileSync('src/styles/satisfy.css', 'utf8'), main = readFileSync('src/main.tsx', 'utf8'), index = readFileSync('src/index.css', 'utf8')

test('satisfy.css is loaded after the looks it builds on', () => { for (const f of ['index.css', 'kinetic-v2.css', 'motion-more-c.css']) assert.ok(main.indexOf('satisfy.css') > main.indexOf(f), f) })
test('for every company, not for one', () => assert.ok(!/data-tenant='/.test(css)))
test('paper and high-contrast mode keep the browser\'s own boxes', () => assert.match(css, /@media screen and \(forced-colors: none\)/))
test('reduced motion: by the computer\'s setting and by the user\'s own', () => {
  assert.match(css, /prefers-reduced-motion: reduce\)[\s\S]*transition: none !important; animation: none !important/)
  assert.match(css, /html\.reduce-motion\[data-tenant\][\s\S]*animation: none !important/)
})
test('the focus ring of text boxes does not wipe the fill of a tick', () => assert.match(index, /input:where\(:not\(\[type='checkbox'\]\):not\(\[type='radio'\]\)\)/))
