// Fedrex: what is owed, the next number of a series, the bank's file and a line's container list.   node tests/cfs/money.test.mjs
import assert from 'node:assert/strict'
import { billCounts, billDue, billLeft, billNet, billStands, creditByInvoice, invoiceDue, overpaid, toReceive, tdsOf } from '../../src/lib/cfs/money.ts'
import { nextNumber, seriesOn } from '../../src/lib/cfs/numbers.ts'
import { sideBySide } from '../../src/lib/cfs/billSide.ts'
import { fromEdi } from '../../src/lib/cfs/joRead.ts'
import { isCfsEdiUpload, uploadBodyProblem } from '../../src/lib/uploadRules.ts'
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
assert.equal(billDue({ total: 118, paid_amount: 18, net_payable: 0, status: 'entered' }), 0) // not owed before it is approved
assert.equal(billLeft({ total: 118, paid_amount: 18, net_payable: 0, status: 'entered' }), 100); assert.equal(billLeft({ total: 118, paid_amount: 0, status: 'rejected' }), 0)
assert.deepEqual(['entered', 'approved', 'rejected', null].map((status) => [billCounts({ status }), billStands({ status })]), [[false, true], [true, true], [false, false], [true, true]])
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
// the two Customs files as Sandesh sent them (Dec 2026), with made-up numbers: one BL fills the job order; a CSN of a whole vessel never puts every box on one job order
const cargo = (line, bl, no) => ['F', 'INNSA1', '9000001', 'CALL', '015N', '', '', line, '0', bl, '07122026', 'LKCMB', 'INNSA1', '', '', 'EXAMPLE TRADING CO', 'ADDR', '', '', 'EXAMPLE TRADING CO', 'ADDR', '', '', 'C', 'OT', 'LC', 'INNSA1MSW1', '400', 'CTN', '4440.000', 'KGS', '', '', 'NIL', 'EXAMPLE GOODS', 'ZZZZZ'].join(FS)
const cont = (line, no) => ['F', 'INNSA1', '9000001', 'CALL', '015N', '', '', line, '0', no, '498', 'AGENT', 'FCL', '400', '04.44', '2200', 'N'].join(FS)
const man = (c, k) => `HREC${FS}ZZ\n<manifest>\n<vesinfo>\n${['F', 'INNSA1', '', '', '9000001', 'CALL', '015N', 'LIN'].join(FS)}\n<END-vesinfo>\n<cargo>\n${c.join('\n')}\n<END-cargo>\n<contain>\n${k.join('\n')}\n<END-contain>\n<END-manifest>`
const o1 = fromEdi(readEdiText(man([cargo('5', 'EXBL0001')], [cont('5', 'TEST1234567')])))
assert.deepEqual([o1.bl, o1.bl_date, o1.item_no, o1.cfs_code, o1.consignee, o1.pol, o1.cargo, o1.packages, o1.weight, o1.voyage, o1.imo, o1.bls, o1.boxes.length, o1.boxes[0].weight], ['EXBL0001', '2026-12-07', '5', 'INNSA1MSW1', 'EXAMPLE TRADING CO', 'LKCMB', 'EXAMPLE GOODS', 400, 4440, '015N', '9000001', undefined, 1, 4440])
const o2 = fromEdi(readEdiText(man([cargo('5', 'EXBL0001'), cargo('6', 'EXBL0002')], [cont('5', 'TEST1234567'), cont('6', 'DEMU7654321')])))
assert.deepEqual([o2.bl, o2.bls.map((b) => [b.bl, b.boxes.map((x) => x.container_no).join()])], [null, [['EXBL0001', 'TEST1234567'], ['EXBL0002', 'DEMU7654321']]])
const dec = (lineNo, bl, code, nos) => ({ MCRef: { lineNo, mstrBlNo: bl, mstrBlDt: '20261124' }, locCstm: { destPrt: code }, trnsprtDoc: { prtOfAcptName: 'SHANGHAI PORT', cnsgnrsName: 'EXAMPLE MAKER', cnsgnesName: 'EXAMPLE BUYER' }, trnsprtDocMsr: { nmbrOfPkgs: 155, grossWeight: 12942.0, unitOfWeight: 'KGS' }, itemDtls: [{ crgoItemDesc: 'PARTS' }], trnsprtEqmt: nos.map((n) => ({ eqmtId: n, eqmtSize: '4400', eqmtSealNmbr: 'S1', cntrWeight: 12942.0, totalNmbrOfPkgs: 39 })) })
const c2 = fromEdi(readEdiText(JSON.stringify({ master: { vesselDtls: { trnsprtMeansId: '9000002' }, mastrCnsgmtDec: [dec(1, 'EXCSN1', 'INNSA1ALS1', ['TEST1234567']), dec(5, 'EXCSN2', 'INNSA1MSW1', ['DEMU7654321'])] } })))
assert.deepEqual([c2.how, c2.bl, c2.imo, c2.bls[1].bl, c2.bls[1].bl_date, c2.bls[1].cfs_code, c2.bls[1].consignee, c2.bls[1].boxes], ['Customs CSN', null, '9000002', 'EXCSN2', '2026-11-24', 'INNSA1MSW1', 'EXAMPLE BUYER', [{ container_no: 'DEMU7654321', size: '40', ctype: 'HC', seal_no: 'S1', weight: 12942, packages: 39 }]])
assert.equal(readEdiText('{"a":1}').boxes.length, 0)
// those files may be attached to a Fedrex job order, and only there
const st = 'https://x/storage/v1/object/'
assert.deepEqual([`${st}cfs-files/t/j/1-A.IGM`, `${st}cfs-files/t/j/1-a.json`, `${st}cfs-files/t/j/1-a.exe`, `${st}documents/t/j/1-a.json`].map(isCfsEdiUpload), [true, true, false, false])
const fd = new FormData(); fd.append('', new File(['x'], 'A.IGM')); assert.match(uploadBodyProblem(fd), /Only PDF/); assert.equal(uploadBodyProblem(fd, true), null)

// ---- bought beside sold (018)
const bl = (o = {}) => ({ bill_no: 'B1', subtotal: 100, shared: 1, lines: [{ code: 'handling', name: 'HANDLING', box: 'A', qty: 1, rate: 60, amount: 60 }, { code: 'buy_empty_lift', name: 'LIFT', box: null, qty: 1, rate: 40, amount: 40 }], ...o })
const sold = [{ charge_code: 'handling', description: 'HANDLING (20 ft)', amount: 50 }, { charge_code: 'handling', description: 'HANDLING (40 ft)', amount: 5 }, { charge_code: 'scan', description: 'SCAN', amount: 30 }]
const only = (c) => c.startsWith('buy_')
let sd = sideBySide([bl()], sold, ['A'], only)
assert.deepEqual([sd.bought, sd.sold], [100, 85]); assert.deepEqual(sd.rows.map((r) => [r.name, r.bought, r.sold, r.word]), [['HANDLING', 60, 55, 'below'], ['SCAN', 0, 30, ''], ['LIFT', 40, 0, 'cost']])
// on two sales: the line of a container counts on its own sale only, a line without one is split; both together are the whole bill
const one = sideBySide([bl({ shared: 2 })], [], ['A'], only).bought; const two = sideBySide([bl({ shared: 2 })], [], ['B'], only).bought
assert.deepEqual([one, two], [80, 20])
sd = sideBySide([bl({ lines: [] })], [], [], only); assert.deepEqual([sd.bought, sd.rows[0].name, sd.rows[0].word], [100, 'Bill B1', 'not sold'])
console.log('cfs money, numbers, container list, customs files: ok')
