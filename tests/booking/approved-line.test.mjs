// 19 Dec, change 8: the "Approved by system" line goes last in the message, once, and only when there is a line.
// Run: node tests/booking/approved-line.test.mjs
import { sendTemplate, withCheckLine } from '../../src/lib/send.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
const LINE = 'Approved by system: checked against proforma PF2627-0007.'
const t = sendTemplate('Tax Invoice', 'RKS2627056', 'RKS Global Logistics', 'Acme')
const withLine = withCheckLine(t.body, LINE)
eq(withLine.endsWith(`RKS Global Logistics\n\n${LINE}`), true, 'line is the last line, after the signature')
eq(withCheckLine(withLine, LINE), withLine, 'added once')
eq(withCheckLine(t.body, null), t.body, 'no line: message unchanged')
eq(withCheckLine('Hello\n\n\n', LINE), `Hello\n\n${LINE}`, 'trailing blank lines trimmed')
if (bad) { console.error(`${bad} failed`); process.exit(1) } else console.log('approved-line: all ok')
