// Fedrex 019: what stands on the papers (src/lib/cfs/fedrexDoc.ts). Made-up data only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

registerHooks({ resolve(spec, ctx, next) { return next(/^\.\.?\//.test(spec) && !/\.[a-z]+$/.test(spec) ? spec + '.ts' : spec, ctx) } })
const m = await import('../../src/lib/cfs/fedrexDoc.ts')
const co = m.fedrexCompany({ legal_name: 'Fedrex Terminals' }, {}, null)
const cfs = { code: 'MSWC', name: 'MSWC CFS', operator: null, address: null }

assert.deepEqual(m.pairs([['A', '1'], ['B', ''], ['C', null], ['D', ' '], ['E', '2'], ['F', '3']]), [['A', '1', 'E', '2'], ['F', '3', '', '\u00a0']])
assert.deepEqual(m.pairs([['A', undefined]]), [])
assert.deepEqual(m.sizeCount([{ size: '40HC' }, { size: '20GP' }, { size: '40GP' }, { size: null }, { size: '45HC' }]), ["1x20'", "2x40'", "1x45'"])

// a job order with nearly nothing typed: no dash, no empty label, no word meant for the office
const job = { jo_no: 'T-1', jo_type: 'DPD', source: 'EDI', created_at: '2026-12-08', bl_no: 'BLT1', edi_ref: null, igm_no: null, igm_date: null, item_no: null, line: null, vessel: 'SAMPLE', voyage: null, eta: null, customer_name: null, consignee: null, cha: null, port_of_loading: null, port_of_discharge: null, cargo_desc: null, packages: null, weight: null, delivery_type: 'loaded', delivery: 'full' }
const box = (size, delivery_type = null) => ({ container_no: 'TEST1234567', size, cargo: null, seal_no: null, packages: null, weight: null, delivery_type })
const jo = m.fedrexJobOrderDoc(job, [box('20GP'), box('40HC')], co, cfs, null)
assert.deepEqual(jo.box.rows, [['Vessel / voyage', 'SAMPLE', '', '\u00a0']])
assert.equal(jo.right.rows.find(([k]) => k === 'Containers')[1], "1x20', 1x40' · 3 TEU")
assert.equal(jo.right.rows.find(([k]) => k === 'Delivery')[1], 'Loaded, in full')
assert.equal(jo.table.rows[0].at(-1), '', 'one way of delivery for all: said once')
assert.equal(m.fedrexJobOrderDoc(job, [box('20GP'), box('40HC', 'destuff')], co, cfs, null).table.rows[1].at(-1), 'Destuff in CFS')

// the DRT letter keeps the words CONCOR knows; only the sizes are written the new way
const noc = { noc_no: 'N1', noc_at: '2026-12-26', bl_no: 'BLT1', consignee: 'Sample', cha: null, boe_no: null, boe_date: null, valid_to: '2026-12-28', prepared_by: null }
const let1 = m.fedrexDrtNoc(noc, [box('20GP'), box('40HC')], { jo_type: 'DPD', destuff: false }, co)
assert.equal(let1.subject.boxes, "1x20' & 1x40'"); assert.equal(let1.body[0], 'With reference to the above subject, we request you to please release above shipment to CHA or Consignee')
assert.deepEqual(let1.cols, ['SR NO', 'CONTAINER NO', 'CONT SIZE']); assert.equal(let1.rows[1][2], "40'")

// invoice and credit note
const inv = { invoice_no: 'I1', invoice_date: '2026-12-26', status: 'issued', partner_code: 'MSWC', customer_name: 'S', customer_gstin: null, customer_address: null, customer_state: null, place_of_supply: null, gst_mode: 'intra', subtotal: 100, cgst: 9, sgst: 9, igst: 0, total: 118, bl_no: 'BLT1' }
const line = [{ description: 'STORAGE CHARGES (40 ft)', sac: null, qty: 1, rate: 100, amount: 100 }]
const tax = m.fedrexInvoiceDoc(inv, line, [], co, cfs)
assert.equal(tax.lines[0].name, "STORAGE CHARGES (40')")
assert.deepEqual(tax.box.rows, [['CFS', 'MSWC', 'BL no.', 'BLT1']])
const cn = m.fedrexNoteDoc({ kind: 'credit', note_no: 'C1', note_date: '2026-12-26', status: 'approved', reason: 'r', party_name: 'S', party_gstin: null, party_address: null, party_state: null, place_of_supply: null, gst_mode: 'intra', amount: 100, cgst: 9, sgst: 9, igst: 0, total: 118 }, line, { invoice_no: 'I1', invoice_date: '2026-12-26' }, co, cfs)
assert.ok(!cn.terms.some((t) => /NEFT|18% p\.a\./.test(t)), 'a credit note asks for no payment')
for (const d of [jo, let1, tax, cn]) assert.ok(!/Settings|"-"/.test(JSON.stringify(d)), 'nothing meant for the office, no dash')

// fixed={false} makes the PDF library tear a row over two pages: `fixed` is only put on the heading
for (const f of ['FxPaperDocument', 'FxLetterDocument']) assert.doesNotMatch(readFileSync(new URL(`../../src/lib/pdf/templates/${f}.tsx`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''), /fixed=\{/)
console.log('ok papers')
