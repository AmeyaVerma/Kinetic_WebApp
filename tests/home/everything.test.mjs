import assert from 'node:assert/strict'
import { lateBoxes } from '../../src/lib/klFigures.ts'

const late = lateBoxes([{ no: 'SAMU1', back: false, left: -3 }, { no: 'SAMU1', back: false, left: -5 }, { no: 'SAMU2', back: true, left: -9 }, { no: 'SAMU3', back: false, left: 0 }, { no: null, back: false, left: -1 }, { no: 'SAMU4', back: false, left: null }])
assert.deepEqual([...late], [['SAMU1', 5]], 'late = past the last free day by the container clock, not back, each container once')
console.log('Late containers passed')
