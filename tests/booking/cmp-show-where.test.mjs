// 19 Dec (Ameya: "show it where data is when it cant read"): what a person shows on the SI or HBL draft becomes the compare value, tidied
// the way the reader tidies it. Run: node tests/booking/cmp-show-where.test.mjs
import { compareValueOf, cmpHintField } from '../../src/lib/docCompareValues.ts'

let bad = 0
const eq = (a, b, m) => { if (a !== b) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
eq(compareValueOf('Shipper', 'EKOMAR MADENCILIK SAN TIC LTD STI\nISTANBUL TURKEY'), 'EKOMAR MADENCILIK SAN TIC LTD STI', 'party: first line')
eq(compareValueOf('Container nos', 'MSMU 126315 8  40HC\nMSMU1263158 seal 1\nTGHU3970206'), 'MSMU1263158, TGHU3970206', 'containers: once each')
eq(compareValueOf('Package counts', '1,200 BUNDLES'), '1200', 'packages')
eq(compareValueOf('Weight', '25,630.000 KGS'), '25630', 'weight')
eq(compareValueOf('Volume', '58,5 M3'), '58,5 CBM', 'volume')
eq(compareValueOf('Freight terms', 'FREIGHT COLLECT AT DESTINATION'), 'COLLECT', 'terms')
eq(compareValueOf('Marks and numbers', '  '), '', 'empty stays empty')
eq(cmpHintField('Notify'), 'cmp:Notify', 'hint field')
if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('cmp-show-where ok')
