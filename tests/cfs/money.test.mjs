// Fedrex: what is owed, the next number of a series, the bank's file and a line's container list.   node tests/cfs/money.test.mjs
import assert from 'node:assert/strict'
import { billDue, billNet, creditByInvoice, invoiceDue, overpaid, toReceive, tdsOf } from '../../src/lib/cfs/money.ts'
import { nextNumber, seriesOn } from '../../src/lib/cfs/numbers.ts'
import { bankAmount, bankDate, readBankTable } from '../../src/lib/cfs/bankFile.ts'
import { isoSize, readEdiTable, readEdiText } from '../../src/lib/cfs/edi.ts'

// ---- money
const inv = (o = {}) => ({ id: 'a', status: 'issued', total: 1180, paid_amount: 0, ...o })
const note = (o = {}) => ({ invoice_id: 'a', kind: 'credit', status: 'approved', total: 118, ...o })
const cr = (...n) => creditByInvoice(n)
assert.equal(invoiceDue(inv(), cr()), 1180)
assert.equal(invoiceDue(inv(), cr(note())), 1062)
assert.equal(invoiceDue(inv(), cr(note({ status: 'pending' }), note({ status: 'rejected' }))), 1180)
assert.equal(invoiceDue(inv({ paid_amount: 1062 }), cr(note())), 0)
assert.equal(invoiceDue(inv(), cr(note({ kind: 'debit' }))), 1298)
assert.equal(invoiceDue(inv(), cr(note({ total: null, amount: 100, gst: 18 }))), 1062)
assert.equal(invoiceDue(inv({ status: 'cancelled' }), cr()), 0)
assert.equal(invoiceDue(inv({ status: 'draft' }), cr()), 0)
assert.equal(toReceive(inv({ status: 'draft', paid_amount: 180 }), cr()), 1000)
assert.equal(overpaid(inv({ paid_amount: 1180 }), cr(note())), 118)
assert.equal(billNet({ total: 118, paid_amount: 0, net_payable: 116 }), 116)
assert.equal(billDue({ total: 118, paid_amount: 116, net_payable: 116, status: 'approved' }), 0)
assert.equal(billDue({ total: 118, paid_amount: 0, status: 'rejected' }), 0)
assert.equal(billDue({ total: 118, paid_amount: 18, net_payable: 0, status: 'entered' }), 100)
assert.equal(tdsOf(15250, 2), 305)

// ---- numbers
assert.equal(nextNumber('FTM/26-27/0885', [], '2026-12-26'), 'FTM/26-27/0885')
assert.equal(nextNumber('FTM/26-27/0885', ['FTM/26-27/0886', 'FTM/26-27/0885', 'OLD/9999'], '2026-12-26'), 'FTM/26-27/0887')
assert.equal(nextNumber('FTM/26-27/0885', ['FTM/26-27/0990'], '2027-04-01'), 'FTM/27-28/0001')
assert.equal(nextNumber('FTM/26-27/0885', ['FTM/27-28/0004'], '2027-04-09'), 'FTM/27-28/0005')
assert.equal(nextNumber('FTM/26-27/0885', [], '2027-03-31'), 'FTM/26-27/0885')
assert.equal(nextNumber('FPI/MSW2026-27/0001', [], '2027-05-01'), 'FPI/MSW2027-28/0001')
assert.equal(nextNumber('FPI/MSW26-27/0001', ['fpi/msw26-27/0009', 'FPI/MSW26-27/0010-R'], '2026-12-26'), 'FPI/MSW26-27/0010')
assert.equal(nextNumber('N9999', ['N9999'], '2026-12-26'), 'N10000')
assert.equal(nextNumber('', ['1'], '2026-12-26'), ''); assert.equal(nextNumber('no digits', [], '2026-12-26'), '')
assert.equal(seriesOn('FTM/99-00/01', '2100-04-01').start, 'FTM/00-01/')

// ---- the bank's file (made up)
assert.deepEqual(['26/12/2026', '26-12-26', '26-Dec-2026', '26 Dec 26', '2026-12-26', '46382', '31/02/2026', 'Total', '26/12/2026 10:15'].map(bankDate), ['2026-12-26', '2026-12-26', '2026-12-26', '2026-12-26', '2026-12-26', '2026-12-26', '', '', '2026-12-26'])
assert.deepEqual(bankAmount('1,23,456.78'), { n: 123456.78, side: null }); assert.deepEqual(bankAmount('500.00 Dr'), { n: 500, side: 'dr' }); assert.equal(bankAmount('(75.00)').n, -75); assert.equal(bankAmount('-'), null)
const icici = [['Statement of account'], ['', ''], ['S No.', 'Value Date', 'Transaction Date', 'Cheque Number', 'Transaction Remarks', 'Withdrawal Amount (INR )', 'Deposit Amount (INR )', 'Balance (INR )'],
  ['1', '24/12/2026', '24/12/2026', '-', 'NEFT-MADEUP0001-EXAMPLE TRADERS', '0', '1,18,000.00', '2,18,000.00'], ['2', '25/12/2026', '25/12/2026', '000123', 'CHQ PAID EXAMPLE CFS', '50,000.00', '0', '1,68,000.00'], ['', '', '', '', 'Total', '50,000.00', '1,18,000.00', '']]
const f = readBankTable(icici)
assert.equal(f.problem, null); assert.equal(f.rows.length, 2); assert.equal(f.skipped, 1)
assert.deepEqual([f.rows[0].date, f.rows[0].credit, f.rows[0].debit, f.rows[0].balance], ['2026-12-24', 118000, 0, 218000]); assert.equal(f.rows[1].debit, 50000); assert.equal(f.rows[1].ref, '000123')
const one = readBankTable([['Date', 'Particulars', 'Chq/Ref No', 'Dr/Cr', 'Amount', 'Balance'], ['01-Dec-26', 'UPI', '9', 'CR', '10.00', '10 Cr'], ['01-Dec-26', 'CHG', '', 'DR', '4', '6 Cr']])
assert.deepEqual(one.rows.map((r) => [r.credit, r.debit, r.balance]), [[10, 0, 10], [0, 4, 6]])
const twin = readBankTable([['Date', 'Narration', 'Debit', 'Credit'], ['01/12/2026', 'X', '', '5'], ['01/12/2026', 'X', '', '5']])
assert.equal(new Set(twin.rows.map((r) => r.key)).size, 2); assert.equal(readBankTable(icici).rows[0].key, f.rows[0].key)
assert.match(readBankTable([['a', 'b'], ['c', 'd']]).problem, /heading row/)

// ---- the line's container list (made-up numbers)
assert.deepEqual(['22G1', '2210', '45G1', '4510', 'L5G1', '45R1', '22U1', '42G1', '40HC', '20', 'zz'].map((c) => Object.values(isoSize(c)).join('')), ['20GP', '20GP', '40HC', '40HC', '45HC', '40RF', '20OT', '40GP', '40HC', '20', ''])
const coprar = readEdiText("UNB+UNOA:2+LINE+CFS'UNH+1+COPRAR:D:95B:UN'TDT+20+077W+1++LIN:172:20+++9V12345:103::EXAMPLE STAR'EQD+CN+TEST1234567+45G1:102:5++3+5'RFF+BM:EXBL001'MEA+AAE+G+KGM:21500'SEL+SL001+CA'EQD+CN+DEMU7654321+22G1:102:5++3+5'MEA+AAE+G+TNE:12.5'EQD+CN+TEST1234567+45G1'UNZ+1'")
assert.equal(coprar.kind, 'EDIFACT'); assert.equal(coprar.boxes.length, 2); assert.deepEqual(coprar.repeated, ['TEST1234567'])
assert.deepEqual(coprar.boxes[0], { container_no: 'TEST1234567', size: '40', ctype: 'HC', seal_no: 'SL001', weight: 21500, packages: null }); assert.equal(coprar.boxes[1].weight, 12500)
assert.deepEqual([coprar.vessel, coprar.voyage, coprar.bl], ['EXAMPLE STAR', '077W', 'EXBL001'])
const bay = readEdiText("UNA:+.? 'UNH+1+BAPLIE:D:95B:UN'LOC+147+0140382::5'MEA+WT++KGM:9000'EQD+CN+TEST1234567+22G1'LOC+147+0140482::5'MEA+WT++KGM:8000'EQD+CN+DEMU7654321+45G1'")
assert.deepEqual(bay.boxes.map((b) => [b.container_no, b.weight]), [['TEST1234567', 9000], ['DEMU7654321', 8000]])
const FS = '\u001d', box = ['F', 'INNSA1', '9000001', '01/12/2026', 'VES1', 'VOY1', '12', '0', 'TEST1234567', 'S77', 'AGENT01', 'FCL', '120', '18.25', '2200', 'N'].join(FS)
const igm = readEdiText(`HREC${FS}ZZ\n<manifest>\n<contain>\n${box}\n<END-contain>\n<END-manifest>`)
assert.equal(igm.kind, 'Customs IGM'); assert.deepEqual(igm.boxes, [{ container_no: 'TEST1234567', size: '20', ctype: 'GP', seal_no: 'S77', weight: 18250, packages: 120 }])
const xl = readEdiTable([['Container list'], ['Sr', 'Container No.', 'Size/Type', 'Seal No', 'Gross Wt (MT)', 'Packages'], ['1', 'TEST 123456-7', '40HC', 'A1', '20.5', '10'], ['2', 'bad', '', '', '', '']])
assert.deepEqual(xl.boxes, [{ container_no: 'TEST1234567', size: '40', ctype: 'HC', seal_no: 'A1', weight: 20500, packages: 10 }])
assert.equal(readEdiText('Boxes: TESU1234567, demu 765432-1 and nothing else').boxes.length, 2); assert.equal(readEdiText('hello').boxes.length, 0)
console.log('cfs money, numbers, bank file, container list: ok')
