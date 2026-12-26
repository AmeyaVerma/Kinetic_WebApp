// The Kinetic customer portal's own rules (docs/KINETIC_PORTAL_RULES.md). Plain assertions, made-up data. Run: node tests/portal/run.mjs
const eq = (a, b) => { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (v, m) => { if (!v) throw new Error(m ?? 'expected truthy'); };
import fs from 'node:fs';
import { portalStatus, portalBucket } from '../../src/lib/portalStatus.ts';
import { viewHeader, viewBlocks } from '../../src/lib/portalView.ts';
import { boxLine, paidState, siProblem, siStart, SI_KEYS } from '../../src/pages/rks/portal/rksPortalCalc.ts';
import { shortName, draftName, isSiPaper, blWords } from '../../src/components/portalShell/names.ts';

let n = 0;
const t = (name, fn) => { try { fn(); n++; } catch (e) { throw new Error(`${name}: ${e.message}`); } };

t('table booking status: words, colours and tabs', () => {
  const want = { Booked: 'grey', 'CRO issued': 'grey', 'Empty out': 'amber', 'Gated in': 'amber', 'BL approved': 'amber', Sailed: 'blue', 'BL released': 'blue', Arrived: 'blue', Delivered: 'green', 'Empty returned': 'green', Closed: 'grey', Cancelled: 'grey' };
  for (const [statusText, tone] of Object.entries(want)) { const s = portalStatus({ statusText }, 'kinetic'); eq(s.label, statusText); eq(s.tone, tone); }
  const hold = portalStatus({ statusText: 'Hold', holdLine: 'Payment is pending' }, 'kinetic');
  eq(hold.label, 'On hold'); eq(hold.tone, 'red'); eq(hold.note, 'Payment is pending');
  eq(portalStatus({ statusText: 'Arrived', onHold: true }, 'kinetic').label, 'On hold');
  const b = (statusText) => portalBucket(portalStatus({ statusText }, 'kinetic'));
  eq(b('Empty returned'), 'delivered'); eq(b('Closed'), 'delivered'); eq(b('Delivered'), 'delivered'); eq(b('Arrived'), 'arriving'); eq(b('BL released'), 'active'); eq(b('Cancelled'), 'other');
});
t('freight at Kinetic reads as at RKS, and RKS is unchanged', () => {
  eq(portalStatus({ statusText: null, lcStage: 'Vessel sailed' }, 'kinetic').label, 'Sailed');
  eq(portalStatus({ hblDraftWaiting: true }, 'kinetic').label, 'BL draft'); eq(portalStatus({ hblDraftWaiting: true }, 'rks').label, 'HBL draft');
  eq(shortName('kinetic'), 'Kinetic'); eq(shortName('rks'), 'RKS'); eq(draftName('kinetic'), 'BL draft'); eq(draftName('rks'), 'HBL draft');
});
t('free days: never an amount, "not set yet" until checked', () => {
  const box = { ref: 'R', containerNo: 'C', sizeType: '40HC', dischargedOn: '2026-12-01', returnedOn: null, freeDays: 14, freeEndsOn: '2026-12-15', daysUsed: 10, daysLeft: 4, overDays: 0, amount: null, currency: null, risk: '' };
  const im = { export: false }, ex = { export: true };
  eq(boxLine(box, im).text, 'Free until 15 Dec 2026 · 4 days left');
  const over = boxLine({ ...box, overDays: 1, daysLeft: -1, amount: 4500, currency: 'USD' }, im).text;
  eq(over, '1 day over free time');
  eq(boxLine({ ...box, returnedOn: '2026-12-20', overDays: 5, amount: 4500, currency: 'USD' }, im).text, 'Returned 20 Dec 2026 · 5 days over free time');
  eq(boxLine({ ...box, freeDays: null, dischargedOn: null }, im).text, 'Free days not set yet');
  eq(boxLine({ ...box, freeDays: null }, ex).text, 'Picked up 1 Dec 2026 · free days not set yet');
  eq(boxLine({ ...box, dischargedOn: null }, ex).text, '14 free days, counted from pick-up');
});
t('SI form: what is filled in, what is refused', () => {
  const b = { shipper: 'Demo A', consignee: 'Demo B', notifyParty: null, commodity: 'Tiles', packages: '10', packageType: 'Cartons', grossWeightKg: '100.5' };
  const f = siStart(null, b);
  eq(Object.keys(f).length, SI_KEYS.length); eq(f.cargo_description, 'Tiles'); eq(f.notify_party, ''); eq(siProblem(f), null);
  eq(siStart({ shipper: 'Demo C', packages: 7, secret: 'x' }, b).shipper, 'Demo C'); eq(siStart({ packages: 7 }, b).packages, '7'); ok(!('secret' in siStart({ secret: 'x' }, b)));
  ok(siProblem({ ...f, consignee: ' ' })); ok(siProblem({ ...f, packages: '2.5' })); ok(siProblem({ ...f, packages: '0' })); ok(siProblem({ ...f, gross_weight_kg: '10 t' }));
  ok(siProblem({ ...f, net_weight_kg: '101' })); ok(siProblem({ ...f, measurement_m3: 'abc' })); eq(siProblem({ ...f, net_weight_kg: '100', measurement_m3: '1.5' }), null);
});
t('view as: the new Kinetic calls carry the login and cannot send', () => {
  const id = '00000000-0000-0000-0000-000000000001', r = 'https://x/rest/v1/rpc/';
  for (const c of ['kl_portal_send_si', 'kl_portal_request_do']) { eq(viewHeader(r + c, id), id); ok(viewBlocks(r + c, 'POST', id), c); ok(!viewBlocks(r + c, 'POST', null)); }
  eq(viewHeader(r + 'kl_portal_doc_send', null), null);
});
t('an old invoice reads as paid without a date, at Kinetic only', () => {
  const i = { paidAt: null, settledOn: null, balance: 0, docKind: 'Tax Invoice', invoiceDate: '2026-03-01' };
  eq(JSON.stringify(paidState(i, true)), '{"paidAt":"2026-03-01","noPaidDate":true}'); eq(paidState(i, false).paidAt, null);
  eq(paidState({ ...i, balance: 10 }, true).paidAt, null); eq(paidState({ ...i, balance: null }, true).paidAt, null); eq(paidState({ ...i, docKind: 'Credit Note' }, true).paidAt, null);
  eq(JSON.stringify(paidState({ ...i, settledOn: '2026-04-01' }, true)), '{"paidAt":"2026-04-01","noPaidDate":false}');
});
t('the SI under any of its names; BL in place of HBL at Kinetic only', () => {
  for (const x of ['Shipping instructions (SI)', 'shipping instruction', 'SI', 'SI for the BL']) ok(isSiPaper(x), x);
  for (const x of ['Size list', 'Packing list', 'VGM', 'MSDS']) ok(!isSiPaper(x), x);
  eq(blWords('kinetic', 'HBL drafts ready to approve'), 'BL drafts ready to approve'); eq(blWords('rks', 'HBL drafts'), 'HBL drafts');
  // a paper's name goes through the company's own word
  eq(fs.readFileSync('src/pages/rks/portal/RksPortal.tsx', 'utf8').split('\n').filter((l) => /DOC_SLOT_LABEL\[/.test(l) && !/blWords\(company, DOC_SLOT_LABEL/.test(l)).length, 0);
});
t('Kinetic staff keep the invoice table and the HBL draft step they have until 3830', () => {
  const src = (f) => fs.readFileSync(`src/components/${f}`, 'utf8');
  const tab = src('finance/BookingInvoicingTab.tsx'), old = src('booking/InvoiceRecords.tsx'), docs = src('rks-booking/DocumentsView.tsx');
  ok(tab.includes("const sends = useFeature('portal_rules')") && tab.includes("sends ? ['Proforma', 'Tax Invoice', 'Debit Note'] : ['Proforma', 'Tax Invoice']"));
  ok(tab.includes('if (sends) {') && tab.includes('{!sends ? null : op?.published_to_portal ?'), 'the send cell');
  ok(old.includes("kind === 'kinetic' && !(ff && rules) && !r.made_in_erp"), 'old invoice, counts as paid');
  ok(docs.includes('busy || (rules && !yes)') && docs.includes('(portal && yes) || !rules'), 'approve without the customer');
});
t('staff see when a sent invoice file is hidden from the customer, and why', () => {
  const tab = fs.readFileSync('src/components/ff/RksDocumentsTab.tsx', 'utf8');
  ok(tab.includes('{v.visible_to_portal && (held[slot.key]') && tab.includes('the customer does not see it now. {held[slot.key]}'), 'the mark');
  ok(tab.includes("x.slot === 'CUST_FREIGHT_INV' || x.slot === 'CUST_LOCAL_INV'") && fs.readFileSync('src/lib/ffDocs.ts', 'utf8').includes("rpc('staff_portal_papers_held', { p_ff: shipmentDbId })"), 'the question');
});
console.log(`klPortal: ${n} checks passed`);
