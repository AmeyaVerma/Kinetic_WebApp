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
// what the rate is based on stays on our screen: nothing under a charge on the customer's paper, whatever is saved, proforma or tax invoice
for (const status of ['draft', 'issued']) for (const tariff_note of ['standard rate, not in the tariff', 'no price in tariff: type it', 'Per TEU: a 40 ft counts twice; standard rate, not in the tariff']) {
  const d = m.fedrexInvoiceDoc({ ...inv, status, proforma_no: 'P1' }, [{ ...line[0], tariff_note }], [], co, cfs)
  assert.deepEqual(d.lines[0].sub ?? [], []); assert.ok(!/tariff|standard rate|counts twice/i.test(JSON.stringify(d)), status)
}
assert.match(JSON.stringify(tax), /Kherani Road, Saki Naka.*400076/); assert.ok(!/Gundecha/i.test(JSON.stringify(tax)))
// 31 Dec: free days and paid days in place of storage from, to and days; no Udyam, no line under the total; the day storage runs to stands in the terms
{
  const c1 = { container_no: 'TEST1234567', size: '40HC', cargo: 'General', scan_type: 'NA', examine: 'None', weight: 100, gate_in: '2026-12-01', storage_from: '2026-12-01', storage_to: '2026-12-20', total_days: 20, free_days: 14, paid_days: null, storage_charges: 0 }
  assert.deepEqual([c1, { ...c1, storage_to: '2026-12-09' }, { ...c1, free_days: 0 }, { ...c1, storage_from: '2026-12-18' }, { ...c1, storage_from: null }, { ...c1, free_days: null }, { ...c1, paid_days: 4 }].map(m.paidDays), [6, 0, 20, 3, 0, null, 4])
  const d = m.fedrexInvoiceDoc({ ...inv, status: 'draft', proforma_no: 'P1', delivery_date: '2026-12-20' }, line, [c1], m.fedrexCompany({ udyam_no: 'UDYAM-X' }, {}, null), cfs)
  assert.deepEqual(d.table.cols.slice(-4).map((x) => x.label), ['Gate in', 'Storage upto', 'Free days', 'Paid days']); assert.deepEqual(d.table.rows[0].slice(-4), ['01/12/2026', '20/12/2026', '14', '6'])
  // a further storage invoice prints till when storage was paid before it; a container without days of its own on it has none
  const e = m.fedrexInvoiceDoc(inv, [], [{ ...c1, storage_from: '2026-12-18', paid_days: 3 }, { ...c1, storage_from: '2026-12-18', storage_to: '2026-12-17', paid_days: 0 }], co, undefined)
  assert.deepEqual(e.table.cols.slice(-5).map((x) => x.label), ['Gate in', 'Paid till', 'Storage upto', 'Free days', 'Paid days']); assert.deepEqual(e.table.rows.map((r) => r[8]), ['17/12/2026', ''])
  const up = (o) => m.fedrexInvoiceDoc({ ...inv, delivery_date: '2026-12-20' }, line, [{ ...c1, ...o }], co, cfs).table.rows[0].at(-3)
  assert.deepEqual([up({ storage_to: '2026-12-10' }), up({ storage_to: null }), up({ storage_to: null, gate_in: null })], ['10/12/2026', '20/12/2026', '']) // left earlier; nothing charged; not in yet
  assert.equal(d.chip, null); assert.equal(d.footLeft, null); assert.equal(d.sub, ''); assert.ok(![d, tax].some((x) => /Registered office|Not a tax invoice/.test(JSON.stringify(x))));
  for (const x of [d, tax]) { assert.match(x.company.addressLines[1], /^GST registered address: A-304, Pratik Harmony/); assert.match(x.company.addressLines[0], /^Head office/); assert.ok(!x.terms.some((y) => /registered address|Pratik/.test(y))) } assert.equal(d.title, 'PROFORMA INVOICE'); assert.ok(!/udyam|follows once|Storage from|date shown/i.test(JSON.stringify(d))); assert.ok(d.terms.some((t) => t.startsWith('Storage is charged up to 20/12/2026.')))
}
const cn = m.fedrexNoteDoc({ kind: 'credit', note_no: 'C1', note_date: '2026-12-26', status: 'approved', reason: 'r', party_name: 'S', party_gstin: null, party_address: null, party_state: null, place_of_supply: null, gst_mode: 'intra', amount: 100, cgst: 9, sgst: 9, igst: 0, total: 118 }, line, { invoice_no: 'I1', invoice_date: '2026-12-26' }, co, cfs)
assert.ok(!cn.terms.some((t) => /NEFT|18% p\.a\./.test(t)), 'a credit note asks for no payment')
for (const d of [jo, let1, tax, cn]) assert.ok(!/Settings|"-"/.test(JSON.stringify(d)), 'nothing meant for the office, no dash')

// fixed={false} makes the PDF library tear a row over two pages: `fixed` is only put on the heading
for (const f of ['FxPaperDocument', 'FxLetterDocument']) assert.doesNotMatch(readFileSync(new URL(`../../src/lib/pdf/templates/${f}.tsx`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''), /fixed=\{/)
console.log('ok papers')
