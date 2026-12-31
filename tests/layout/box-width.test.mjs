// .bk-input is 100% wide and loaded after Tailwind, so a plain w-20 on it does nothing: a set width needs "!".
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const src = fileURLToPath(new URL('../../src', import.meta.url))
test('a box with a set width really has it', () => {
  const bad = []
  for (const f of readdirSync(src, { recursive: true })) {
    if (!String(f).endsWith('.tsx')) continue
    for (const m of readFileSync(join(src, String(f)), 'utf8').matchAll(/className="([^"]*\bbk-input\b[^"]*)"/g)) {
      if (m[1].split(/\s+/).some((c) => /^w-\d+$/.test(c))) bad.push(`${f}: ${m[1]}`)
    }
  }
  assert.deepEqual(bad, [])
})
