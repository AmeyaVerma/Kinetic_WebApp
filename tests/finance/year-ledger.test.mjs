// kr/110: a customer's ledger read from their file and set beside ours. Made-up figures. Run: node tests/finance/year-ledger.test.mjs
import { anyAmount, anyDate, askWords, checkLedger, checkZoho, readTheirLedger, rowsFromWords, waNumber } from '../../src/lib/yearLedger.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
eq(['1-Apr-26', '01/04/2026', '2026-04-01', '46113', '1.4.26', '31/02/2026', 'Total', '12345'].map(anyDate), ['2026-04-01', '2026-04-01', '2026-04-01', '2026-04-01', '2026-04-01', '', '', ''], 'dates')
eq(['1,23,456.50 Dr', '(500)', '₹ 12', 'abc', '', '700 Cr'].map(anyAmount), [{ n: 123456.5, side: 'Dr' }, { n: -500, side: null }, { n: 12, side: null }, null, null, { n: 700, side: 'Cr' }], 'amounts')

// ours: four invoices; one transfer for two of them; TDS kept apart; an invoice they do not have
const docs = [
  { kind: 'Sales invoice', date: '2026-06-01', ref: 'TST2627001', booking: 'TSTF001', amount_inr: 100000 },
  { kind: 'Sales invoice', date: '2026-06-05', ref: 'TST2627002', amount_inr: 50000 },
  { kind: 'Sales invoice', date: '2026-07-01', ref: 'TST2627003', amount_inr: 11800 },
  { kind: 'Sales invoice', date: '2027-02-01', ref: 'TST2627004', amount_inr: 9000 },
  { kind: 'Receipt', date: '2026-06-20', ref: 'TST2627001', amount_inr: 100000, tds: 2000, utr: 'HDFCR52026062011' },
  { kind: 'Receipt', date: '2026-06-20', ref: 'TST2627002', amount_inr: 50000, tds: 1000, utr: 'HDFCR52026062011' },
]
// theirs, the way Tally prints it: we are the supplier, our invoices stand on the credit side
const tally = [
  ['TEST IMPORTS', '', '', '', '', '', ''], ['Ledger Account of us', '', '', '', '', '', ''],
  ['Date', 'Particulars', '', 'Vch Type', 'Vch No.', 'Debit', 'Credit'],
  ['1-Apr-26', 'By', 'Opening Balance', '', '', '', '5,000.00'],
  ['2-Jun-26', 'By', 'Freight', 'Purchase', 'TST2627001', '', '1,00,000.00'],
  ['6-Jun-26', 'By', 'Freight', 'Purchase', '2627002', '', '50,000.00'],
  ['20-Jun-26', 'To', 'HDFC Bank', 'Payment', '81', '1,47,000.00', ''],
  ['30-Jun-26', 'To', 'TDS Payable 194C', 'Journal', '12', '3,000.00', ''],
  ['2-Jul-26', 'By', 'Handling', 'Purchase', 'TST2627003', '', '11,600.00'],
  ['5-Aug-26', 'To', 'ICICI Bank', 'Payment', '99', '7,000.00', ''],
  ['', '', '', '', '', '1,57,000.00', '1,66,600.00'], ['', 'To', 'Closing Balance', '', '', '9,600.00', ''], ['', '', '', '', '', '1,66,600.00', '1,66,600.00'],
]
const t = readTheirLedger(tally)
eq([t.lines.length, t.opening, t.closing, t.printed, t.off], [6, -5000, -9600, 9600, false], 'Tally: lines, opening, closing')
const c = checkLedger(docs, null, t, '2026-04-01', '2027-03-31')
eq(c.flipped, true, 'our invoices are on their credit side')
eq(c.rows.map((r) => [r.kind, r.ref, r.ours, r.theirs, r.status]), [
  ['Opening balance', 'Opening balance', 0, 5000, 'amount'],
  ['Invoice', 'TST2627001', 100000, 100000, 'same'], ['Invoice', 'TST2627002', 50000, 50000, 'same'],
  ['Payment', '2 invoices', -147000, -147000, 'same'], ['TDS', '2 here, 1 there', -3000, -3000, 'same'],
  ['Invoice', 'TST2627003', 11800, 11600, 'amount'], ['Payment', '99', null, -7000, 'theirs'], ['Invoice', 'TST2627004', 9000, null, 'ours'],
], 'the rows')
eq([c.ours.closing, c.theirs.closing, c.differences, c.matched], [20800, 9600, 4, 4], 'closing and counts')
eq(Math.round((c.theirs.closing - c.ours.closing) * 100), Math.round(c.rows.reduce((s, r) => s + r.diff, 0) * 100), 'the differences add up to the gap')

// invoice booked net of TDS; and a statement on our own side of the books with a running balance
const net = checkLedger([docs[0], { ...docs[4] }], null, readTheirLedger([['Date', 'Details', 'Ref No', 'Dr', 'Cr', 'Balance'], ['01/06/2026', 'Bill', 'TST2627001', '', '98000', ''], ['20/06/2026', 'Bank HDFCR52026062011', '', '98000', '', '']]), '2026-04-01', '2027-03-31')
eq(net.rows.map((r) => r.status), ['same', 'same'], 'booked net of TDS')
const zoho = readTheirLedger([['Date', 'Transactions', 'Details', 'Amount', 'Payments', 'Balance'], ['01/06/2026', 'Invoice', 'TST2627001 - due', '1,00,000.00', '', '1,00,000.00'], ['20/06/2026', 'Payment Received', 'HDFCR52026062011', '', '1,00,000.00', '0.00']])
const z = checkLedger([docs[0], docs[4]], null, zoho, '2026-04-01', '2027-03-31')
eq([z.flipped, z.differences, z.theirs.closing], [false, 0, 0], 'a statement kept from our side; payment with its TDS in one')
// one amount column with its side; a closing balance that the lines do not add up to
const one = readTheirLedger([['Date', 'Narration', 'Amount', 'Dr/Cr'], ['01/06/2026', 'Bill 1', '100', 'Cr'], ['02/06/2026', 'Bank', '40', 'Dr'], ['', 'Closing balance', '90', 'Cr']])
eq([one.closing, one.printed, one.off], [-60, 90, true], 'the printed closing balance is not what the lines give')
let said = ''; try { readTheirLedger([['a', 'b'], ['1', '2']]) } catch (e) { said = e.message }
eq(/No table/.test(said), true, 'no table is said')
eq(checkLedger(docs, { amount: 700, date: '2026-06-02' }, { lines: [], opening: 0 }, '2026-04-01', '2027-03-31').ours.closing, 700 + 50000 + 11800 + 9000 - 150000, 'an opening balance inside the year holds what was before it')

// Zoho: one payment there for two receipts here (with TDS inside), an invoice missing there; a shared reference without a number pairs nothing
const inZoho = [docs[0], docs[1], docs[2], { kind: 'Receipt', date: '2026-06-20', ref: 'PAY-7', utr: 'HDFCR52026062011', amount_inr: 150000 }, { kind: 'Vendor bill', date: '2026-06-20', ref: 'B1', amount_inr: 5 }]
const zz = checkZoho(docs, null, inZoho, '2026-04-01', '2027-03-31')
eq(zz.rows.map((r) => [r.kind, r.ref, r.status, r.todo]), [['Invoice', 'TST2627001', 'same', ''], ['Invoice', 'TST2627002', 'same', ''], ['Payment', '2 invoices', 'same', ''], ['Invoice', 'TST2627003', 'same', ''], ['Invoice', 'TST2627004', 'ours', 'Not in Zoho: enter it there']], 'Zoho beside ours')
eq([zz.theirs.closing, zz.ours.closing], [11800, 20800], 'both closings')
const old = (ref, v) => ({ kind: 'Receipt', date: '2026-10-12', ref, amount_inr: v, utr: 'PAID BEFORE SHIPPINGDESK' })
eq(checkZoho([old('A1111', 500), old('A2222', 700)], null, [old('A2222', 700), old('A1111', 500)], '2026-04-01', '2027-03-31').differences, 0, 'the same words on every payment do not pair the wrong ones')

// a PDF: words with their places; amounts stand under the right edge of their heading, the heading comes again on page 2
const w = (page, y, list) => list.map(([x, s, wd = s.length * 5]) => ({ page, y, x, end: x + wd, s }))
const head = [[20, 'Date'], [80, 'Particulars'], [260, 'Vch No.'], [360, 'Debit'], [450, 'Credit']]
const pdf = rowsFromWords([...w(1, 800, [[20, 'TEST IMPORTS']]), ...w(1, 700, head), ...w(1, 680, [[20, '2-Jun-26'], [80, 'Freight'], [120, 'charges'], [260, 'TST2627001'], [432, '1,00,000.00', 48]]), ...w(2, 700, head), ...w(2, 680, [[20, '20-Jun-26'], [80, 'HDFC Bank'], [260, '81'], [337, '98,000.00', 48]])])
eq(readTheirLedger(pdf).lines.map((l) => [l.date, l.text, l.ref, l.debit, l.credit]), [['2026-06-02', 'Freight charges', 'TST2627001', 0, 100000], ['2026-06-20', 'HDFC Bank', '81', 98000, 0]], 'a PDF table over two pages')
eq([waNumber('98200 12345'), waNumber('+91 98200-12345 / 22'), waNumber('022'), waNumber(null)], ['919820012345', '919820012345', '', ''], 'phone numbers')
eq(askWords('TEST CO', '2627').body.includes('1 April 2026 to 31 March 2027'), true, 'the words of the request')
if (bad) process.exit(1)
console.log('year-ledger: all checks passed')
