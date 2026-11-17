// REQ-085: only Original + Scan Copy prints black and white. Everything else is colour.
import assert from 'node:assert/strict'
import { isMonochromeBl } from '../../src/lib/pdf/colourMode.ts'

const types = ['Draft', 'Original', 'Telex', 'Seaway', 'Surrender', null, undefined]
const modes = ['Original', 'Scan', null, undefined]
let n = 0
for (const t of types) {
  for (const m of modes) {
    const expected = t === 'Original' && m === 'Scan'
    assert.equal(isMonochromeBl(t, m), expected, `type=${t} mode=${m}`)
    n++
  }
}
assert.equal(isMonochromeBl('Original', 'Scan'), true)
assert.equal(isMonochromeBl('Original', 'Original'), false)
assert.equal(isMonochromeBl('Telex', 'Scan'), false)
console.log(`colourMode: ${n} combinations OK`)
