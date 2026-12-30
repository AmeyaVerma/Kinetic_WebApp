// 30 Dec: ODeX's HBL upload sheet, filled from the HBL. Made-up firms, containers and numbers.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { sheetOf, partyOf, gapsOf, withTyped, rowsOf, portCode, goodsOf, COLUMNS } from '../../src/lib/odexHbl.ts'
import { fillXls, workbookOf, excelDay } from '../../src/lib/xlsFill.ts'
import { boxExtras } from '../../src/lib/blExtras.ts'
import { containersOnBoth, containerFillOps } from '../../src/lib/blPair.ts'

const text = ['BILL OF LADING', 'Shipper', 'TEST MERMER SANAYI VE TICARET LTD ŞTİ', 'Ocean vessel  Port of loading', 'TEST SHIP - 001E  MERSIN - TURKEY', 'NHAVA SHEVA (JAWAHARLAL NEHRU) - INDIA  ICD TUMB', '*TEL:(+91) ----- Papers@test-importer.example',
  'Marks and Numbers  No. & Kind Pkgs Description of Goods  Cargo Weight (kg)  Volume (m³)', 'N/M  ROUGH MARBLE BLOCKS', 'HS CODE: 251512', '14 DAYS DEMURRAGE FREE TIME AT POD',
  'Container  Seals  Type  Cargo Weight (kg) Tare Weight (kg)  Volume (m³)  Packages  Mode', 'TSTU1234565  EU00000001  20ft GP  27500  2180  10.06  2 PKGS  CY/CY', 'TSTU7654321  EU00000002  20ft GP  24180  2.200  8.82  1 PKG  CY/CY'].join('\n')
const read = { bl_no: 'TEST-HBL-1', bl_date: '2026-12-20', pol: 'MERSIN - TURKEY', pod: 'NHAVA SHEVA (JAWAHARLAL NEHRU) - INDIA', fpod: 'ICD TUMB', package_type: 'PACKAGES', _text: text,
  shipper_block: 'TEST MERMER SANAYI VE TICARET LTD ŞTİ\nORNEK MAH. DENEME CAD. NO: 12\nBUCAK / BURDUR 15300\nTÜRKİYE',
  consignee_block: 'TEST IMPORTER LTD.\nADRESS: SR NO : 1/2 SILLI VILLAGE,\nSILVASSA D&N HAVELI 396230 GST NO : 26\nINDIA ABCDE1234F1Z5\nIEC :0123456789 PAN NO: BCDE1234F*', notify_block: 'SAME AS CONSIGNEE',
  containers: [{ no: 'TSTU1234565', seal: 'EU00000001', type: '20GP', packages: '2', gross_kg: '27500', net_kg: null, valid: true }, { no: 'TSTU7654321', seal: 'EU00000002', type: '20GP', packages: '1', gross_kg: '24180', net_kg: null, valid: true }] }
const booking = { mblNo: 'TEST-MBL-1', mblDate: '2026-12-21', hblNo: null, hblDate: null, pol: 'Mersin', pod: 'Nhava Sheva', fpod: 'ICD TUMB', mode: 'Sea FCL', boxes: ['TSTU1234565', 'TSTU7654321'] }
const ports = [{ name: 'Mersin', code: 'TRMER' }, { name: 'Nhava Sheva', code: 'INNSA' }]

const s = sheetOf(read, booking, ports), h = s.head
assert.deepEqual(s.notes, [])
assert.deepEqual([h.mbl, h.mbldate, h.hbl, h.hbldate, h.pol, h.poa, h.pod, h.fpod, h.marks, h.desc, h.hs], ['TEST-MBL-1', '2026-12-21', 'TEST-HBL-1', '2026-12-20', 'TRMER', 'TRMER', 'INNSA1', 'INSAJ6', 'N/M', 'ROUGH MARBLE BLOCKS', '251512'])
assert.deepEqual([h['cnr.name'], h['cnr.city'], h['cnr.state'], h['cnr.country'], h['cnr.zip'], h['cnr.a1']], ['TEST MERMER SANAYI VE TICARET LTD STI', 'BURDUR', 'BURDUR', 'TR', '15300', 'ORNEK MAH. DENEME CAD. NO: 12 BUCAK'])
// a GST number split over two lines, a mail carried to another box with "*", and the PAN out of the GST when the printed one is cut
assert.deepEqual([h['cne.gst'], h['cne.pan'], h['cne.iec'], h['cne.email'], h['cne.statecode'], h['cne.zip'], h['cne.country'], h['cne.city']], ['26ABCDE1234F1Z5', 'ABCDE1234F', '0123456789', 'papers@test-importer.example', '26', '396230', 'IN', 'SILVASSA'])
assert.ok(!/ABCDE|0123456789|IEC|GST|PAN/.test(`${h['cne.a1']}${h['cne.a2']}${h['cne.a3'] ?? ''}`))
assert.equal(h['ntf.name'], 'TEST IMPORTER LTD.'); assert.equal(h['ntf.pan'], 'ABCDE1234F'); assert.ok(!('ntf.gst' in h))
assert.deepEqual(s.boxes[0].values, { iso: '2210 - 20GP', pack: 'PKG', pkgs: '2', gross: '27500', net: '', tare: '2180', cbm: '10.06', seal: 'EU00000001', sealtype: '' })
assert.equal(s.boxes[1].values.tare, '2200')
// what the HBL does not print is named, never filled
assert.deepEqual(gapsOf(s).map((g) => g.key), ['csn', 'value', 'cur', 'TSTU1234565.sealtype', 'TSTU7654321.sealtype'])
const full = withTyped(s, { csn: '1234567', value: '18,500.50', cur: 'USD', 'TSTU1234565.sealtype': 'BTSL', 'TSTU7654321.sealtype': 'BTSL' })
assert.deepEqual(gapsOf(full), []); assert.equal(s.head.csn, undefined)
assert.deepEqual(gapsOf(withTyped(full, { value: 'abc', hs: '12', 'cne.a1': 'x'.repeat(36) })).map((g) => `${g.key}:${g.why}`), ['cne.a1:long', 'value:wrong', 'hs:wrong'])

// other papers: to order of a bank, boxes that differ, no place of delivery, IEC under the box
const o = sheetOf({ ...read, consignee_block: 'TO ORDER OF\nTEST BANK LTD\nMUMBAI - 400013', notify_block: 'TEST IMPORTER LTD.\nSURAT 395001 INDIA', fpod: null, _text: text.replace('  ICD TUMB', '') }, { ...booking, boxes: ['TSTU1234565', 'TSTU0000001'] }, ports)
assert.equal(o.head['cne.name'], 'TO ORDER OF TEST BANK LTD'); assert.equal(o.head.fpod, ''); assert.equal(o.notes.length, 4)
assert.equal(partyOf('TEST LDA\nRUA A 2480-301 PORTO DE MOS\nPORTUGAL').city, 'PORTO DE MOS'); assert.deepEqual(partyOf(null), {})
assert.equal(portCode('HAZIRA PORT/SURAT', ports), 'INHZA1'); assert.equal(portCode('NOWHERE', ports), '')
assert.equal(goodsOf('TSTU1234565  20\'DC  2 BLOCKS  ROUGH MARBLE BLOCKS  25320,000 KG\nSEAL:X1'), 'ROUGH MARBLE BLOCKS')

// the file: the same template with the rows in it, everything else untouched
const tpl = new Uint8Array(readFileSync(new URL('../../public/odex/hbl-upload.xls', import.meta.url))), rows = rowsOf(full)
assert.equal(rows.length, 2); assert.ok(rows.every((r) => r.length === COLUMNS)); assert.equal(rows[0][1], excelDay('2026-12-21')); assert.equal(excelDay('2026-12-30'), 46386)
assert.equal(rows[0][49], 18500.5); assert.equal(rows[0][51], 'TSTU1234565'); assert.equal(rows[1][51], 'TSTU7654321')
const recs = (wb) => { const out = []; for (let p = 0; p + 4 <= wb.length;) { const t = wb[p] | (wb[p + 1] << 8), n = wb[p + 2] | (wb[p + 3] << 8); if (!t && !n) break; out.push([t, wb.subarray(p + 4, p + 4 + n)]); p += 4 + n } return out }
const a = recs(workbookOf(tpl)), b = recs(workbookOf(fillXls(tpl, 2, rows)))
for (const t of [0x1be, 0x7d, 0xfc, 0xe0, 0x208]) assert.deepEqual(b.filter((r) => r[0] === t), a.filter((r) => r[0] === t))
const cellsOf = (list, row) => list.filter((r) => [0x203, 0x204, 0x201, 0xbe].includes(r[0]) && (r[1][0] | (r[1][1] << 8)) === row)
assert.equal(cellsOf(b, 2).filter((r) => r[0] === 0x203).length, rows[0].filter((v) => typeof v === 'number').length); assert.equal(cellsOf(b, 4).length, cellsOf(a, 4).length)
assert.throws(() => workbookOf(new Uint8Array(600)))

// Container info: the tare weight from the BLs goes in where it is empty, and never over a typed one
const second = { ...read, _text: text.replace('  2180  ', '  2185  ').replace('  2.200  ', '  3900  ') }, both = containersOnBoth(read, second).both
assert.equal(boxExtras(read).size, 2)
const row = (no, tare) => ({ id: no, container_no: no, size_type: '20GP', seal_no: 'x', packages: '1', net_weight_kg: null, gross_weight_kg: 1, tare_kg: tare })
if (both.length) { assert.equal(both.find((x) => x.no === 'TSTU1234565')?.tare_kg, '2180'); assert.equal(both.find((x) => x.no === 'TSTU7654321')?.tare_kg, undefined) }
assert.deepEqual(containerFillOps([row('TSTU1234565', null)], [{ no: 'TSTU1234565', seal: null, type: null, packages: null, gross_kg: null, net_kg: null, tare_kg: '2180', left: [] }]), [{ kind: 'update', id: 'TSTU1234565', no: 'TSTU1234565', patch: { tare_kg: 2180 } }])
assert.deepEqual(containerFillOps([row('TSTU1234565', 2300)], [{ no: 'TSTU1234565', seal: null, type: null, packages: null, gross_kg: null, net_kg: null, tare_kg: '2180', left: [] }]), [])
console.log('odex hbl sheet ok')
