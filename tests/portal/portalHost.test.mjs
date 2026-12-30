// Plain assertions, no test framework and no dependencies. Run: node tests/portal/run.mjs
const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
  ok(v) { if (!v) throw new Error('expected truthy'); },
};
import {
  companyHeaderFor, setStaffCompany, setTabCompany, withCompanyHeader, notRecognisedMessage, isNotRecognised, signInErrorFor, portalLoginAllowed,
  portalTitle, resetRedirectFor, pickerUrl, isRootHost, rootPickerOn, PORTAL_KINDS, COMPANY_HEADER, portalHostAllowed,
} from '../../src/lib/portalHost.ts';
import { readFileSync } from 'node:fs';
import { viewHeader, viewBlocks } from '../../src/lib/portalView.ts';
import { withBalance, boxLine, bookingAskText } from '../../src/pages/rks/portal/rksPortalCalc.ts';
import { toSheetRow, sheetSections, sheetStatusText, sheetPayment, vesselLine } from '../../src/pages/rks/portal/sheetRows.ts';
import { portalStatus, portalBucket, invoiceState, invoiceCounters, noticeGroup } from '../../src/lib/portalStatus.ts';
import { roleCan, roleLabel, roleOptions } from '../../src/lib/portalRoles.ts';
import { parseFiles, requestFilePath, requestFileProblem } from '../../src/lib/portalFiles.ts';
import { isAgentLoginPath, pageWithoutHome } from '../../src/lib/portalHost.ts';
import { parseProfile, kycFilePath, expiryState } from '../../src/lib/portalProfile.ts';

let n = 0;
const t = (name, fn) => { fn(); n++; };

t('header goes on database and file calls only while a company is set', () => {
  assert.equal(companyHeaderFor('https://x.supabase.co/rest/v1/ff_shipments', 'rks', false), 'rks');
  assert.equal(companyHeaderFor('https://x.supabase.co/rest/v1/ff_shipments', null, false), null);
  assert.equal(companyHeaderFor('https://x.supabase.co/auth/v1/token', 'rks', true), null);
  assert.equal(companyHeaderFor('https://x.supabase.co/storage/v1/object/portal-request-files/a.pdf', 'kinetic', false), 'kinetic'); // a login of both companies sends its paper to the right one
  assert.equal(companyHeaderFor('https://x.supabase.co/storage/v1/object/a', 'fedrex', false), 'fedrex'); // kr/072: every company, so two windows never mix
  setTabCompany(null); setStaffCompany('rks'); assert.equal(companyHeaderFor('https://x.supabase.co/rest/v1/office_expense_bills'), 'rks'); assert.equal(companyHeaderFor('https://x.supabase.co/storage/v1/object/a'), 'rks'); // staff on a shared address
  setStaffCompany('fedrex'); assert.equal(companyHeaderFor('https://x.supabase.co/rest/v1/cfs_customers'), 'fedrex'); setTabCompany('kinetic'); assert.equal(companyHeaderFor('https://x.supabase.co/rest/v1/a'), 'kinetic'); // the address of a company wins
  setTabCompany(null); setStaffCompany(null); assert.equal(companyHeaderFor('https://x.supabase.co/rest/v1/a'), null);
});
t('edge functions get it only once the switch is on', () => {
  assert.equal(companyHeaderFor('https://x.supabase.co/functions/v1/portal-download', 'kinetic', false), null);
  assert.equal(companyHeaderFor('https://x.supabase.co/functions/v1/portal-download', 'kinetic', true), 'kinetic');
});
t('existing headers are kept', () => {
  const init = withCompanyHeader('https://x/rest/v1/a', { method: 'POST', headers: { apikey: 'k', Authorization: 'Bearer t' } }, 'rks', false);
  const h = new Headers(init.headers);
  assert.equal(h.get('apikey'), 'k');
  assert.equal(h.get('authorization'), 'Bearer t');
  assert.equal(h.get(COMPANY_HEADER), 'rks');
  assert.equal(init.method, 'POST');
  const same = { method: 'GET' };
  assert.equal(withCompanyHeader('https://x/rest/v1/a', same, null, false), same);
});
t('wrong-company and wrong-password read the same on a company address', () => {
  assert.equal(notRecognisedMessage('rks'), 'Email or password not recognised for RKS Global Logistics.');
  assert.equal(signInErrorFor('kinetic.shippingdesk.in', 'Invalid login credentials'), 'Email or password not recognised for Kinetic Line.');
  assert.equal(signInErrorFor('shippingdesk.in', 'Invalid login credentials'), 'Invalid login credentials');
  assert.equal(signInErrorFor('rks.shippingdesk.in', 'Email not confirmed'), 'Email not confirmed');
  assert.ok(isNotRecognised(notRecognisedMessage('kinetic')));
  assert.ok(!isNotRecognised('Session ended'));
});
t('who may stay signed in on which address', () => {
  assert.ok(portalLoginAllowed(null, null));
  assert.ok(portalLoginAllowed('rks', 'unavailable'));
  assert.ok(portalLoginAllowed('rks', 'customer'));
  assert.ok(!portalLoginAllowed('rks', 'agent'));
  assert.ok(portalLoginAllowed('kinetic', 'agent'));
  assert.ok(!portalLoginAllowed('kinetic', null));
  assert.ok(!portalLoginAllowed('fedrex', 'customer'));
  assert.ok(!portalLoginAllowed('kinetic', 'staff'));
  assert.equal(PORTAL_KINDS.fedrex.length, 0);
});
t('titles, picker and reset links', () => {
  assert.equal(portalTitle('kinetic', 'agent'), 'Kinetic Line · Agent portal');
  assert.equal(portalTitle('rks', 'customer', 'Invoices'), 'Invoices · RKS Global Logistics · Customer portal');
  assert.equal(pickerUrl('rks.shippingdesk.in', false), 'https://shippingdesk.in/companies');
  assert.equal(pickerUrl('rks.shippingdesk.in', true), 'https://shippingdesk.in/');
  assert.equal(pickerUrl('localhost', false), '/companies');
  assert.equal(resetRedirectFor('https://rks.shippingdesk.in', 'rks.shippingdesk.in', false), 'https://shippingdesk.in');
  assert.equal(resetRedirectFor('https://rks.shippingdesk.in', 'rks.shippingdesk.in', true), 'https://rks.shippingdesk.in');
  assert.equal(resetRedirectFor('http://localhost:5173', 'localhost', true), 'http://localhost:5173');
  assert.ok(isRootHost('www.shippingdesk.in') && !isRootHost('rks.shippingdesk.in'));
  assert.ok(!rootPickerOn({}) && rootPickerOn({ VITE_ROOT_PICKER: '1' }));
});
t('customer status labels never use staff wording', () => {
  assert.equal(portalStatus({ workflowStatus: 'Cancelled', onHold: true }, 'rks').label, 'Cancelled');
  const hold = portalStatus({ workflowStatus: 'On Hold' }, 'rks');
  assert.equal(hold.label, 'On hold'); assert.equal(hold.note, 'RKS will contact you');
  assert.equal(portalStatus({ onHold: true }, 'kinetic').note, 'Kinetic will contact you');
  assert.equal(portalStatus({ lcClosed: true, doIssued: true }, 'rks').label, 'Delivered');
  assert.equal(portalStatus({ doIssued: true, hblDraftWaiting: true }, 'rks').label, 'DO ready');
  assert.equal(portalStatus({ hblDraftWaiting: true, lcStage: 'Sailed' }, 'rks').label, 'HBL draft');
  assert.equal(portalStatus({ lcStage: 'Vessel sailed' }, 'rks').label, 'Sailed');
  assert.equal(portalStatus({ lcStage: 'Flight departed', mode: 'Air' }, 'rks').label, 'Departed');
  assert.equal(portalStatus({ lcStage: 'Arrived at POD' }, 'rks').label, 'Arrived');
  assert.equal(portalStatus({ lcStage: 'Gate in at CFS' }, 'rks').label, 'Gated in');
  assert.equal(portalStatus({ lcStage: 'Docs pending (MBL check)' }, 'rks').label, 'Booked');
  assert.equal(portalStatus({ requested: true }, 'kinetic').label, 'Requested');
  assert.equal(portalBucket(portalStatus({ doIssued: true }, 'rks')), 'arriving');
  assert.equal(portalBucket(portalStatus({}, 'rks')), 'active');
});
t('invoice states and counters', () => {
  const today = '2026-12-15';
  assert.equal(invoiceState({ paidAt: '2026-12-01T00:00:00Z', reportedAt: 'x' }, today), 'paid');
  assert.equal(invoiceState({ reportedAt: '2026-12-10T00:00:00Z', dueDate: '2026-12-01' }, today), 'sent');
  assert.equal(invoiceState({ dueDate: '2026-12-14' }, today), 'overdue');
  const c = invoiceCounters([
    { amount: 100, dueDate: '2026-12-10' },
    { amount: 50, dueDate: '2026-12-20' },
    { amount: 25, dueDate: '2027-01-30' },
    { amount: 10, paidAt: '2026-12-03T10:00:00Z' },
    { amount: 7, paidAt: '2026-11-30T10:00:00Z' },
  ], today);
  assert.equal(c.outstanding, 175); assert.equal(c.overdue, 100); assert.equal(c.dueWeek, 50); assert.equal(c.paidMonth, 10);
});
t('notification tabs', () => {
  assert.equal(noticeGroup({ type: 'invoice_published' }), 'invoices');
  assert.equal(noticeGroup({ type: 'hbl_draft_ready' }), 'documents');
  assert.equal(noticeGroup({ type: 'eta_changed' }), 'shipments');
  assert.equal(noticeGroup({ type: 'update', link: '/shipments/RKS-1' }), 'shipments');
  assert.equal(noticeGroup({ type: 'welcome' }), 'other');
});
t('roles match SQL 1204 portal_role_can', () => {
  assert.ok(roleCan(null, 'admin')); assert.ok(roleCan('Admin', 'accounts'));
  assert.ok(roleCan('Booker', 'operations')); assert.ok(!roleCan('Booker', 'accounts'));
  assert.ok(roleCan('Accounts', 'requests')); assert.ok(!roleCan('Accounts', 'gate'));
  assert.ok(roleCan('Gate moves', 'gate')); assert.ok(!roleCan('Gate moves', 'requests'));
  assert.ok(!roleCan('Viewer', 'requests')); assert.ok(!roleCan('Viewer', 'operations'));
  assert.equal(roleLabel('Booker'), 'Operations'); assert.equal(roleLabel(null), 'Admin');
  assert.ok(roleOptions('agent').some((o) => o.value === 'Gate moves'));
  assert.ok(!roleOptions('customer').some((o) => o.value === 'Gate moves'));
});
t('request files', () => {
  assert.equal(requestFilePath('T', 'H', 'my bill (1).pdf', false, 5), 'T/requests/H/5_my_bill__1_.pdf');
  assert.equal(requestFilePath('T', 'H', 'a.pdf', true, 5), 'T/requests-internal/H/5_a.pdf');
  assert.equal(requestFileProblem({ name: 'a.pdf', type: 'application/pdf', size: 100 }), null);
  assert.ok(requestFileProblem({ name: 'a.exe', type: 'application/x-msdownload', size: 100 }));
  assert.ok(requestFileProblem({ name: 'big.pdf', type: 'application/pdf', size: 11 * 1024 * 1024 }));
  assert.equal(parseFiles(null).length, 0);
  assert.equal(parseFiles([{ path: 'x', name: 'n' }, { nope: 1 }, 'junk']).length, 1);
});
t('agent sign-in address', () => {
  assert.ok(isAgentLoginPath('/agent/login')); assert.ok(isAgentLoginPath('/agent'));
  assert.ok(!isAgentLoginPath('/agents')); assert.ok(!isAgentLoginPath('/login'));
});
t('profile page', () => {
  const p = parseProfile({ kind: 'customer', role: 'Admin', partyId: 'P', company: { iec: '••••1234', ports: ['INNSA'], creditDays: 30 },
    documents: [{ id: 'd', name: 'GST', status: 'Waiting', fromPortal: true, path: 'P/portal/1_a.pdf' }, 'junk'], people: [{ name: 'A', email: 'a@x.in', role: 'Admin', me: true }] });
  assert.equal(p.kind, 'customer'); assert.equal(p.documents.length, 1); assert.equal(p.documents[0].status, 'Waiting');
  assert.equal(p.company.creditDays, 30); assert.equal(p.people[0].me, true); assert.equal(p.requests.length, 0);
  assert.equal(parseProfile(null).kind, 'customer'); assert.equal(parseProfile({ kind: 'agent' }).partyId, null);
  assert.equal(kycFilePath('P', 'gst cert.pdf', 7), 'P/portal/7_gst_cert.pdf');
  const day = new Date('2026-12-15T10:00:00');
  assert.equal(expiryState('2026-12-14', day), 'expired'); assert.equal(expiryState('2027-01-05', day), 'soon');
  assert.equal(expiryState('2027-06-01', day), 'ok'); assert.equal(expiryState(null, day), 'none');
});
t('RKS logins only on rks.shippingdesk.in (1620)', () => {
  assert.ok(portalHostAllowed('rks', 'rks.shippingdesk.in')); assert.ok(portalHostAllowed('rks', 'RKS.shippingdesk.in'));
  assert.ok(!portalHostAllowed('rks', 'www.shippingdesk.in')); assert.ok(!portalHostAllowed('rks', 'shippingdesk.in'));
  assert.ok(!portalHostAllowed('rks', 'kinetic.shippingdesk.in')); assert.ok(!portalHostAllowed('rks', 'kinetic-web-app.vercel.app'));
  assert.ok(!portalHostAllowed('rks', 'rks-evil.example.com')); assert.ok(portalHostAllowed('rks', 'localhost'));
});
t('view as customer: only portal calls carry it, nothing is sent (3803)', () => {
  const id = '00000000-0000-0000-0000-000000000001', r = 'https://x/rest/v1/rpc/';
  assert.equal(viewHeader(r + 'rks_portal_home', id), id); assert.equal(viewHeader(r + 'rks_portal_home', null), null);
  for (const u of [r + 'portal_view_as_start', r + 'notify_user', 'https://x/rest/v1/profiles', 'https://x/functions/v1/portal-download']) assert.equal(viewHeader(u, id), null);
  for (const u of ['rks_portal_decide_hbl_draft', 'rks_portal_report_payments', 'rks_portal_send_paper', 'portal_new_thread', 'portal_reply', 'portal_invite', 'portal_kyc_add', 'portal_saved_party_save', 'set_portal_email_pref']) { assert.ok(viewBlocks(r + u, 'POST', id), u); assert.ok(!viewBlocks(r + u, 'POST', null)); }
  assert.ok(viewBlocks('https://x/storage/v1/object/portal-request-files/a', 'POST', id) && !viewBlocks('https://x/storage/v1/object/sign/b/a', 'POST', id));
  for (const u of ['kl_agent_collect', 'kl_agent_move_send', 'kl_agent_soa_send', 'kl_portal_request_booking']) assert.ok(viewBlocks(r + u, 'POST', id), u);
  for (const u of ['kl_agent_bookings', 'kl_agent_moves', 'kl_agent_soas']) { assert.equal(viewHeader(r + u, id), id); assert.ok(!viewBlocks(r + u, 'POST', id), u); }
  for (const u of ['rks_portal_home', 'rks_portal_shipments', 'portal_threads_list', 'portal_profile']) assert.ok(!viewBlocks(r + u, 'POST', id), u);
});
t('booking form reads as a request, hold shows the customer line', () => {
  const { topic, body } = bookingAskText({ want: 'Rate', direction: 'Import', pol: ' Shanghai ', pod: 'Nhava Sheva', container: "40' HC", count: '2', cargo: 'Tiles', hazardous: false, ready: '2027-01-05', note: ' ' });
  assert.equal(topic, 'Rate request: Shanghai to Nhava Sheva'); assert.ok(body.includes("Container: 2 x 40' HC") && body.includes('5 Jan 2027') && !body.includes('Note') && body.includes('Hazardous cargo: No'));
  assert.ok(bookingAskText({ want: 'Booking', direction: 'Export', pol: 'A', pod: 'B', container: 'LCL', count: '1', cargo: 'Paint', hazardous: true, ready: '2027-01-05', note: '' }).body.includes('Hazardous cargo: Yes'));
  assert.equal(portalStatus({ onHold: true, holdLine: 'Payment is pending' }, 'rks').note, 'Payment is pending');
});
t('statement running balance (1620)', () => {
  const r = withBalance(100, [
    { date: '2026-12-01', kind: 'Invoice', ref: 'A', booking: null, currency: 'INR', amount: 1000, debit: 1000, credit: 0 },
    { date: '2026-12-05', kind: 'Payment received', ref: 'P', booking: null, currency: 'INR', amount: 900.1, debit: 0, credit: 900.1 },
    { date: '2026-12-05', kind: 'TDS deducted', ref: 'T', booking: null, currency: 'INR', amount: 20, debit: 0, credit: 20 },
  ]);
  assert.equal(r.lines[0].balance, 1100); assert.equal(r.lines[1].balance, 199.9); assert.equal(r.closing, 179.9);
  assert.equal(r.totalDebit, 1000); assert.equal(r.totalCredit, 920.1);
  assert.equal(withBalance(-50, []).closing, -50);
});
t('detention line per box (1620)', () => {
  const base = { ref: 'R', containerNo: 'C', sizeType: '40HC', dischargedOn: '2026-12-01', returnedOn: null, freeDays: 14, freeEndsOn: '2026-12-15', daysUsed: 10, daysLeft: 4, overDays: 0, amount: null, currency: null, risk: 'Running' };
  assert.equal(boxLine(base).tone, 'ok'); assert.ok(/4 days left/.test(boxLine(base).text));
  assert.equal(boxLine({ ...base, daysLeft: 1 }).tone, 'warn'); assert.ok(/1 day left/.test(boxLine({ ...base, daysLeft: 1 }).text));
  const over = boxLine({ ...base, daysLeft: -3, overDays: 3, amount: 4500, currency: 'INR' });
  assert.equal(over.tone, 'bad'); assert.ok(/3 days over free time/.test(over.text)); assert.ok(/detention running/.test(over.text)); assert.ok(/4,500/.test(over.text));
  assert.ok(!/running/.test(boxLine({ ...base, overDays: 2, daysLeft: -2 }).text));
  assert.equal(boxLine({ ...base, dischargedOn: null }).tone, 'muted');
  assert.equal(boxLine({ ...base, returnedOn: '2026-12-10' }).tone, 'muted');
  assert.equal(boxLine({ ...base, freeDays: null }).tone, 'muted');
});
t('customer sheet: sections, status words, payment word', () => {
  const r = (x) => toSheetRow({ ref: 'A', type: 'Import', country: 'ITALY', containers: 2, ...x });
  const secs = sheetSections([r({}), r({ country: null }), r({ type: 'Export', country: 'SPAIN' }), r({ country: 'TURKEY' }), r({ country: 'TURKEY', containers: null })]);
  assert.equal(secs.map((s) => s.title).join(), 'TURKEY IMPORTS,ITALY IMPORTS,OTHER IMPORTS,SPAIN EXPORTS');
  assert.equal(secs[0].count, '2 shipments · 2 containers');
  assert.equal(sheetStatusText(r({ on_hold: true, hold_line: 'Customs issue' }), 'Booked', '2026-12-26'), 'On hold: Customs issue');
  assert.equal(sheetStatusText(r({}), 'Booked', '2026-12-26'), 'Booked');
  assert.ok(sheetStatusText(r({ etd: '2026-12-04' }), 'Booked', '2026-12-26').startsWith('Sailed'));
  assert.equal(sheetStatusText(r({ etd: '2026-12-30' }), 'Booked', '2026-12-26'), 'Booked');
  const inv = (docKind, paidAt) => ({ bookingRef: 'A', docKind, paidAt });
  assert.equal(sheetPayment('A', []), 'Not invoiced');
  assert.equal(sheetPayment('A', [inv('Tax Invoice', '2026-12-01'), inv('Credit Note', null)]), 'Paid');
  assert.equal(sheetPayment('A', [inv('Tax Invoice', '2026-12-01'), inv('Proforma', null)]), 'Pending');
  assert.equal(vesselLine({ vessel: 'DEMO STAR', voyage: '044W' }), 'DEMO STAR 044W');
});
t('no home: a customer of RKS or Kinetic never gets the old page with the statement', () => {
  for (const failed of [true, false]) for (const at of [null, 'rks', 'kinetic', 'fedrex']) {
    const said = failed ? 'retry' : 'closed';
    assert.equal(pageWithoutHome(failed, 'customer', null, at), said);
    assert.equal(pageWithoutHome(failed, null, 'customer', at), said);
    assert.equal(pageWithoutHome(failed, 'agent', 'customer', at), said);
    assert.equal(pageWithoutHome(failed, null, 'agent', at), said);
    assert.equal(pageWithoutHome(failed, 'unavailable', null, at), 'retry');
    assert.equal(pageWithoutHome(failed, null, 'unavailable', at), 'retry');
  }
  assert.equal(pageWithoutHome(false, null, null, 'rks'), 'closed'); // every login closed, still signed in
  assert.equal(pageWithoutHome(true, null, null, 'kinetic'), 'retry');
});
t('no home: Fedrex keeps the page it has', () => {
  for (const failed of [true, false]) {
    assert.equal(pageWithoutHome(failed, null, null, 'fedrex'), 'old');
    assert.equal(pageWithoutHome(failed, null, null, null), 'old');
  }
});
t('the pages ask that rule: a failed home call is not read as "no home", and nothing else opens the old page', () => {
  const page = readFileSync(new URL('../../src/pages/ExternalPortal.tsx', import.meta.url), 'utf8');
  const lib = readFileSync(new URL('../../src/pages/rks/portal/rksPortal.ts', import.meta.url), 'utf8');
  assert.equal(page.split('<LegacyPortal').length, 2);
  assert.ok(page.includes("if (page === 'retry') setFailed(true)") && page.includes("else if (page === 'closed') setClosed(true)"));
  assert.ok(/rpc\('rks_portal_home'\)\s*\n\s*if \(error\) throw/.test(lib));
});
console.log(`portal host: ${n} groups passed`);
