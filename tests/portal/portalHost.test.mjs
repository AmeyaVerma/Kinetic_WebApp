// Plain assertions, no test framework and no dependencies. Run: node tests/portal/run.mjs
const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
  ok(v) { if (!v) throw new Error('expected truthy'); },
};
import {
  companyHeaderFor, withCompanyHeader, notRecognisedMessage, isNotRecognised, signInErrorFor, portalLoginAllowed,
  portalTitle, resetRedirectFor, pickerUrl, isRootHost, rootPickerOn, PORTAL_KINDS, COMPANY_HEADER,
} from '../../src/lib/portalHost.ts';

let n = 0;
const t = (name, fn) => { fn(); n++; };

t('header goes on database calls only while a company is set', () => {
  assert.equal(companyHeaderFor('https://x.supabase.co/rest/v1/ff_shipments', 'rks', false), 'rks');
  assert.equal(companyHeaderFor('https://x.supabase.co/rest/v1/ff_shipments', null, false), null);
  assert.equal(companyHeaderFor('https://x.supabase.co/auth/v1/token', 'rks', true), null);
  assert.equal(companyHeaderFor('https://x.supabase.co/storage/v1/object', 'kinetic', true), null);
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
console.log(`portal host: ${n} groups passed`);
