// Plan 18 Dec S1-S3 rules (src/lib/sharedSession.ts, src/lib/companyAddress.ts). Run: node tests/subdomains/run.mjs
const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) };
import { sharedSessionOn, splitChunks, joinChunks, parseCookies, isShippingdeskHost } from '../../src/lib/sharedSession.ts';
import { companyAddressKind, addressMovesOn, companyAddressUrl, homeAddressFor, keptPath, switchAddressFor, brandedLoginKind, movePath, COMPANY_HOME } from '../../src/lib/companyAddress.ts';

let n = 0;
const t = (name, fn) => { try { fn(); n++; } catch (e) { console.error('FAIL', name, e.message); process.exitCode = 1; } };
const ON = { VITE_SHARED_SESSION: '1' };

t('S1 shared session only with the switch and only on shippingdesk.in', () => {
  eq(sharedSessionOn('www.shippingdesk.in', ON), true);
  eq(sharedSessionOn('rks.shippingdesk.in', ON), true);
  eq(sharedSessionOn('shippingdesk.in', ON), true);
  eq(sharedSessionOn('www.shippingdesk.in', {}), false);
  eq(sharedSessionOn('kinetic-web-app.vercel.app', ON), false);
  eq(sharedSessionOn('localhost', ON), false);
  eq(sharedSessionOn('evilshippingdesk.in', ON), false);
  eq(isShippingdeskHost('shippingdesk.in.evil.com'), false);
});
t('S1 chunks round-trip a large session', () => {
  const big = JSON.stringify({ access_token: 'a'.repeat(1500), user: { id: 'u1', email: 'x@y.z', meta: 'é;=,'.repeat(300) } });
  const parts = splitChunks(big);
  const jar = {}; parts.forEach((p, i) => { jar[`sb-k.${i}`] = p });
  eq(joinChunks(jar, 'sb-k'), big);
  eq(parts.every((p) => encodeURIComponent(p).length < 4000), true);
  eq(joinChunks({}, 'sb-k'), null);
  // a stale chunk after a gap is not read
  eq(joinChunks({ 'sb-k.0': 'ab', 'sb-k.2': 'zz' }, 'sb-k'), 'ab');
});
t('S1 cookie header parsing', () => {
  eq(parseCookies('a=1; sb-k.0=%7B%22x%22%3A1%7D; bad'), { a: '1', 'sb-k.0': '{"x":1}' });
});
t('S2/S3 company address only on *.shippingdesk.in', () => {
  eq(companyAddressKind('rks.shippingdesk.in'), 'rks');
  eq(companyAddressKind('kinetic.shippingdesk.in'), 'kinetic');
  eq(companyAddressKind('fedrex.shippingdesk.in'), 'fedrex');
  eq(companyAddressKind('www.shippingdesk.in'), null);
  eq(companyAddressKind('kinetic-web-app.vercel.app'), null);
  eq(companyAddressKind('localhost'), null);
});
t('S3 moves need the shared session and shippingdesk.in', () => {
  eq(addressMovesOn('www.shippingdesk.in', true), true);
  eq(addressMovesOn('www.shippingdesk.in', false), false);
  eq(addressMovesOn('kinetic-web-app.vercel.app', true), false);
});
t('S3 (1) one company on www goes home, keeping the path', () => {
  eq(homeAddressFor('www.shippingdesk.in', ['rks'], true), 'rks');
  eq(homeAddressFor('www.shippingdesk.in', ['fedrex'], true), 'fedrex');
  eq(homeAddressFor('www.shippingdesk.in', ['rks', 'kinetic'], true), null);
  eq(homeAddressFor('www.shippingdesk.in', ['rks'], false), null);
  eq(homeAddressFor('kinetic.shippingdesk.in', ['rks'], true), null);
  eq(homeAddressFor('www.shippingdesk.in', [], true), null);
  eq(companyAddressUrl('rks', '/bookings?x=1#t'), 'https://rks.shippingdesk.in/bookings?x=1#t');
});
t('S3 (2,3) picked company opens on its own address', () => {
  eq(switchAddressFor('www.shippingdesk.in', 'fedrex', true), 'fedrex');
  eq(switchAddressFor('rks.shippingdesk.in', 'kinetic', true), 'kinetic');
  eq(switchAddressFor('rks.shippingdesk.in', 'rks', true), null);
  eq(switchAddressFor('www.shippingdesk.in', 'rks', false), null);
  eq(switchAddressFor('localhost', 'rks', false), null);
});
t('Reload (Ameya 19 Dec): a company picked in front of a page opens that page, not Home', () => {
  eq(keptPath('/freight/RKSF2627000001', '?tab=invoicing', ''), '/freight/RKSF2627000001?tab=invoicing');
  eq(keptPath('/mnr-tracking', '?tab=Export&f=over', '#x'), '/mnr-tracking?tab=Export&f=over#x');
  eq(keptPath('//evil.example/login'), '/evil.example/login'); // never another website
  eq(keptPath('/\\evil.example/x'), '/evil.example/x');
  eq(keptPath('/', '', ''), '/');
  eq(keptPath('/login', '?a=1', ''), '/');
  eq(keptPath('/companies', '', ''), '/');
  eq(keptPath('/agent/login', '', ''), '/');
  eq(keptPath('', '', ''), '/');
});
t('v2 branded sign-in only on a company address and only with the switch', () => {
  eq(brandedLoginKind('rks.shippingdesk.in', true), 'rks');
  eq(brandedLoginKind('kinetic.shippingdesk.in', true), 'kinetic');
  eq(brandedLoginKind('fedrex.shippingdesk.in', true), 'fedrex');
  eq(brandedLoginKind('rks.shippingdesk.in', false), null);
  eq(brandedLoginKind('www.shippingdesk.in', true), null);
  eq(brandedLoginKind('shippingdesk.in', true), null);
  eq(brandedLoginKind('kinetic-web-app.vercel.app', true), null);
});
t('v2 a move that starts at Home opens /home on the new address, other pages are kept', () => {
  eq(COMPANY_HOME, '/home');
  eq(movePath('/'), '/home');
  eq(movePath(''), '/home');
  eq(movePath('/freight/X1?tab=a'), '/freight/X1?tab=a');
  eq(companyAddressUrl('rks', movePath('/')), 'https://rks.shippingdesk.in/home');
});
console.log(`${n} subdomain checks passed`);
