// Staff side of the Kinetic customer portal: which draft counts, what the BL maker says, what goes on the booking.   node tests/kinetic/portalStaff.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { build } from 'rolldown'

const stubs = {
  supabaseClient: `const q = { upload: async (p) => { T.up.push(p); return { error: T.upErr ?? null } } }; export const supabase = { rpc: async (fn, a) => { T.calls.push([fn, a]); return { data: T.data ?? null, error: T.err ?? null } }, functions: { invoke: async (f, o) => { T.calls.push([f, o.body]); T.headers = o.headers; return T.signed ?? { data: null, error: {} } } }, storage: { from: (b) => { T.bucket = b; return q } } }`,
  blPdf: 'export const blPdfBlob = 0', BlFrontSheet: 'export const blFrontSheetCount = 0', useKlBl: 'export const buildKlBl = 0, readSource = 0', klHomeData: 'export const todayIst = 0', useDataStore: 'export const useDataStore = 0',
  useAuthStore: `export const useAuthStore = Object.assign(() => 't', { getState: () => ({ companies: [{ id: 'k', slug: 'kinetic', code: 'kinetic', name: 'Kinetic Line' }], activeCompanyId: 'k' }) }), assertActiveCompany = () => {}`, parts: `export const CheckRow = () => null`, dates: `export const fmtDateTime = (d) => 'D' + d.slice(8, 10)`,
}
const { output } = await build({
  input: 'virtual:in', write: false, external: [/^node:/], output: { format: 'esm', codeSplitting: false }, transform: { define: { 'process.env.NODE_ENV': '"production"' } },
  plugins: [{ name: 's', resolveId: (id) => (id === 'virtual:in' ? id : /\/(identity|opDocSnapshot|klOpDocs)$/.test(id) ? '\0empty' : stubs[id.split('/').pop()] ? `\0${id.split('/').pop()}` : null),
    load: (id) => (id === 'virtual:in' ? `export * from '${process.cwd()}/src/lib/klPortalDocs.ts'; export { draftSays } from '${process.cwd()}/src/components/kinetic/bl/BlCustomer.tsx'; export * from '${process.cwd()}/src/pages/rks/paperRules.ts'; export { customerCopy, noCustomerCopy } from '${process.cwd()}/src/components/kinetic/bl/blSignature.ts'; export { nvBlStep } from '${process.cwd()}/src/lib/klWork.ts'; export { compareSi, siFromForm } from '${process.cwd()}/src/lib/siRead.ts'` : id === '\0empty' ? 'export default 0' : stubs[id.slice(1)] ?? null) }],
})
globalThis.T = { calls: [], up: [] }
const m = await import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'))

const d = (o) => ({ id: 'x', bl_id: 'b1', slot: 'HBL_DRAFT', version: 1, withdrawn_at: null, status: 'Waiting', stale: false, sent_at: '2026-12-20', decided_at: null, decided_via: null, ...o })
const list = [d({ id: 'old', status: 'Approved' }), d({ id: 'new', version: 3 }), d({ id: 'back', version: 4, withdrawn_at: '2026-12-21', status: 'Withdrawn' }), d({ id: 'other', version: 5, bl_id: 'b2' }), d({ id: 'do', slot: 'DO', bl_id: null, status: null })]
assert.equal(m.newestSent(list, 'HBL_DRAFT', 'b1').id, 'new', 'the newest draft of this BL that was not taken back')
assert.equal(m.newestSent(list, 'DO').id, 'do'); assert.equal(m.newestSent(list, 'CAN'), null)
assert.ok(!m.draftConfirmed(null) && !m.draftConfirmed(d({})) && !m.draftConfirmed(d({ status: 'Approved', stale: true })), 'no draft, no answer or a changed BL is no yes')
assert.ok(m.draftConfirmed(d({ status: 'Approved' })))

assert.deepEqual([m.draftSays(null).send, m.draftSays(null).tick], ['Send draft to customer', false])
assert.deepEqual([m.draftSays(d({})).send, m.draftSays(d({})).tick], [null, true])
const no = m.draftSays(d({ status: 'Correction', decided_by_name: 'Demo Buyer', correction: 'Add the PIN code' }))
assert.ok(no.text.includes('Demo Buyer: Add the PIN code') && no.send === 'Send new draft' && !no.tick, 'after a correction only a new draft')
assert.equal(m.draftSays(d({ stale: true })).send, 'Send new draft')
assert.equal(m.draftSays(d({ status: 'Approved', decided_at: '2026-12-22', decided_via: 'Portal' })).tick, false, "the customer's own yes is not a tick")

assert.equal(await m.sendToCustomer('t', 'bk', 'DO', null, new Blob(['x']), 'DO.pdf'), null)
const [fn, a] = T.calls.pop()
assert.ok(fn === 'kl_portal_doc_send' && T.bucket === 'ff-doc-files' && T.up[0] === `t/portal-docs/bk/${a.p_id}.pdf` && a.p_path === T.up[0], 'the file name is the id the database gets')
T.upErr = { message: 'no' }; assert.ok(await m.sendToCustomer('t', 'bk', 'DO', null, new Blob(['x']), 'DO.pdf')); assert.equal(T.calls.length, 0, 'nothing is sent when the file was not saved'); T.upErr = null
T.err = { message: 'DO held' }; assert.equal(await m.sendToCustomer('t', 'bk', 'DO', null, new Blob(['x']), 'DO.pdf'), 'DO held', 'the refusal as it is')

const rows = m.formRows({ shipper: 'New Co', consignee: 'Same  co', gross_weight_kg: '26,100', hs_code: '', marks: 'N/M' }, { shipper: 'Old Co', consignee: 'same co', gross_weight_kg: 26100 })
assert.deepEqual(rows.map((r) => [r.key, r.can, r.same]), [['shipper', true, false], ['consignee', true, true], ['gross_weight_kg', true, true], ['marks', false, false]])
assert.deepEqual(['Shipping instructions (SI)', 'VGM', 'Commercial invoice', 'Packing list', 'MSDS', 'Shipping bill', 'Other'].map(m.slotOf), ['SI', 'VGM', 'CI_PL', 'CI_PL', 'MSDS', 'SHIPPING_BILL', null])
const ask = (o) => ({ id: 'a', thread_id: 't', doc_type: 'VGM', ref: 'R', kind: 'ff', record_id: 'f', ...o })
assert.ok(!m.staysOnRequest(ask({})) && m.staysOnRequest(ask({ doc_type: 'Other' })) && !m.staysOnRequest(ask({ doc_type: 'Other', kind: 'nvocc' })) && m.staysOnRequest(ask({ doc_type: 'TDS certificate', kind: 'nvocc' })) && m.staysOnRequest(ask({ record_id: null })))

// every new button waits for the switch
for (const f of ['src/components/booking/DocumentMakerTab.tsx', 'src/components/booking/HoldControl.tsx', 'src/components/booking/InvoicingTab.tsx', 'src/pages/kinetic/BlMakerPage.tsx', 'src/pages/kinetic/DoDeskPage.tsx', 'src/pages/rks/StaffDocAsks.tsx', 'src/pages/rks/RksInboxPage.tsx', 'src/components/customers/CustomerDetail.tsx'])
  assert.ok(fs.readFileSync(f, 'utf8').includes("useFeature('portal_rules')"), f)
const siAsk = (o) => ({ id: 'a', thread_id: 't', doc_type: 'Shipping instructions (SI)', ref: 'R', form: { shipper: 'x' }, kind: 'nvocc', ...o }), holds = (...k) => (x) => k.includes(x)
assert.equal(m.siTick(siAsk(), holds('kl.portal_requests.use')), 'Needs the Documents tick.'); assert.equal(m.siTick(siAsk(), holds('kb.documents.use')), null)
assert.equal(m.siTick(siAsk({ kind: 'ff' }), holds('kf.documents.use')), 'Needs the tick "Shipment details: do".'); assert.equal(m.siTick(siAsk({ kind: 'ff' }), holds('kf.documents.use', 'rb.shipment.use')), null)
assert.equal(m.siTick(siAsk({ form: null }), holds()), null, 'a file is not an SI form')

// the issued BL goes to the customer with our signature, or not at all (SQL 3720)
T.err = null; T.calls = []
const copy = (state, more = {}) => { T.data = { on: true, bls: state ? [{ bl_id: 'b1', state, ...more }] : [] }; return m.customerCopy('bk', 'b1', true).then((b) => b, (e) => e.message) }
T.signed = { data: { pdf: Buffer.from('signed').toString('base64') }, error: null }
assert.equal(await (await copy('on')).text(), 'signed'); assert.deepEqual(T.calls.pop(), ['sign-document', { action: 'signed_copy', blId: 'b1', scan: true }], 'an Original goes as the signed scan'); assert.equal(T.headers?.['x-sd-company'], 'kinetic', 'the call names the company on screen')
for (const s of ['missing', 'amended', 'old', 'none', null]) assert.match(await copy(s), /^Nothing was sent/, String(s))
assert.match(await copy('missing', { moved: true }), /PIN/); assert.ok(!T.calls.some(([f]) => f === 'sign-document'), 'no file is asked for then')
T.signed = { data: null, error: { context: new Response(JSON.stringify({ error: 'Invoice DEMO-1 is unpaid' }), { status: 400 }) } }; assert.match(await copy('on'), /^Nothing was sent.*DEMO-1 is unpaid/)
T.signed = { data: null, error: {} }; assert.match(await copy('on'), /could not be reached/)
T.data = { on: false, bls: [] }; assert.equal(await m.customerCopy('bk', 'b1', false), null, 'signing switched off: the kept copy')
T.data = null; assert.match(await m.customerCopy('bk', 'b1', false).catch((e) => e.message), /could not be checked/, 'never unsigned because the answer did not come')
T.err = { code: '500', message: 'x' }; assert.match(await m.customerCopy('bk', 'b1', false).catch((e) => e.message), /could not be checked/); T.err = null

// My work follows the customer's answer, not a step ticked by hand
const bl = (life) => ({ id: 'b', no: 'N', type: 'Original', status: 'Draft', life, sign: 'none' }), job = { ticks: ['lc_hbl_draft_sent', 'lc_hbl_draft_approved'], needs: [], stage: 1 }
assert.match(m.nvBlStep(bl('Draft'), job).title, /to an Admin/); assert.match(m.nvBlStep(bl('Draft'), job, true).title, /draft to the customer/); assert.match(m.nvBlStep(bl('Approved'), job, true).title, /to an Admin/)

// the SI typed on the portal beside our BL (SQL 3741): their own words, nothing guessed
const form = { shipper: 'DEMO EXPORTS PVT LTD\nMUMBAI 400001', consignee: 'DEMO TRADING FZE\nDUBAI', cargo_description: 'CERAMIC TILES', hs_code: '69072100', packages: '1,260', package_type: 'Cartons', gross_weight_kg: '26100', marks: 'N/M' }
const V = { consignor: 'Demo Exports Private Limited\nMumbai 400001', consignee: 'DEMO TRADING FZE\nSHARJAH', description: '1,260 CARTONS\nSAID TO CONTAIN\n\nCERAMIC TILES\n\nHS CODE- 69072100', grossWeight: '26,100.000' }
const said = Object.fromEntries(m.compareSi(m.siFromForm(form), { val: (k) => V[k] ?? '', boxes: [], blType: 'Original', freightTerms: 'PREPAID' }).map((i) => [i.key, i.state]))
assert.deepEqual([said.shipper, said.consignee, said.goods, said.packages, said.hs, said.gross, said.marks], ['same', 'differs', 'same', 'same', 'same', 'same', undefined])
assert.deepEqual(m.siFromForm({ ...form, hs_code: '6907' }).unsure, ['hs'], 'a code of four digits is not compared')

console.log('portal, staff side at Kinetic: all checks passed')
