// Kinetic shell (17 Dec build, audit rows 001-005): the Kinetic side rail, its Admin-only items, which item owns an address,
// the company filter of the bell, and the loading-screen company. Also checks the RKS rail list is unchanged.
// Plain assertions, bundled first (see shell.run.mjs) because the sources import without file extensions.
const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) },
  ok(v, m) { if (!v) throw new Error(m ?? 'expected truthy') },
  deepEqual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`) },
}
import { readFileSync } from 'node:fs'
import { NAV_ITEMS, navShownFor, KL_NAV, KL_NAV_GROUPS, klActivePath, klMdNav, KL_ADMIN_ONLY_PATHS } from '../../src/components/layout/nav.ts'
import { simplePageOpen } from '../../src/lib/simplePages.ts'
import { namesOtherCompany } from '../../src/lib/alertCompany.ts'
import { loadingKind } from '../../src/lib/loadingBrand.ts'

let n = 0; const ok = (label) => { n++; console.log('ok ', label) }

// ── Kinetic rail: order, groups, labels (rows 003/004) ──
assert.deepEqual(KL_NAV_GROUPS.map((g) => g.key), ['main', 'nvocc', 'ff', 'mnr', 'figures', 'finance', 'control']); ok('groups: Home, NVOCC, Freight forwarding, MNR, Figures, Finance, Control')
assert.deepEqual(KL_NAV.map((i) => [i.group, i.path, i.label]), [
  ['main', '/home', 'Home'],
  ['nvocc', '/nvocc', 'NVOCC bookings'],
  ['nvocc', '/documents', 'Documents'],
  ['nvocc', '/bl-approvals', 'BL approvals'],
  ['nvocc', '/local-charges', 'Local charges'],
  ['nvocc', '/enquiries', 'Enquiries'],
  ['ff', '/freight', 'Bookings'],
  ['ff', '/mnr-tracking', 'MNR'],
  ['ff', '/delivery-orders', 'Delivery orders'],
  ['ff', '/local-charges/lines', 'Local charges'],
  ['mnr', '/free-days?tab=repairs', 'Repairs'],
  ['mnr', '/free-days?tab=tracking', 'Tracking'],
  ['mnr', '/free-days?tab=seals', 'Seals'],
  ['mnr', '/free-days?tab=dnd', 'Free days'],
  ['mnr', '/fleet', 'Fleet'],
  ['figures', '/profit', 'Profit'],
  ['figures', '/rates', 'Rates'],
  ['figures', '/customers', 'Customers'],
  ['figures', '/agents', 'Agents'],
  ['figures', '/money', 'Money'],
  ['finance', '/finance', 'Finance'],
  ['finance', '/accounts', 'Invoicing'],
  ['finance', '/invoice-approvals', 'Invoice approvals'],
  ['finance', '/soa', 'SOA & settlement'],
  ['control', '/approvals', 'Approvals'],
  ['control', '/reports', 'Reports'],
  ['control', '/company', 'Company report'],
  ['control', '/master', 'Master data'],
  ['control', '/admin/users', 'People and Permissions'],
  ['control', '/settings', 'Settings'],
]); ok('rail items in order with plain labels')
// grouped items are contiguous, in group order, so the rail reads top to bottom as listed
const order = KL_NAV_GROUPS.map((g) => g.key)
assert.ok(KL_NAV.every((it, i) => i === 0 || order.indexOf(KL_NAV[i - 1].group) <= order.indexOf(it.group)), 'groups out of order'); ok('items sit in group order')
const always = KL_NAV.filter((i) => !i.feature)
assert.ok(always.length <= 28, 'too many rail items'); ok(`rail has ${always.length} items without a switch`)
assert.deepEqual(KL_NAV.filter((i) => i.feature).map((i) => [i.path, i.feature]), [['/bl-approvals', 'bl_approval_screen'], ['/delivery-orders', 'delivery_orders']]); ok('items of round two show only while their switch is on')
assert.equal(new Set(KL_NAV.map((i) => i.path)).size, KL_NAV.length); ok('no duplicate paths')
assert.deepEqual(KL_NAV.filter((i) => i.alone).map((i) => i.alone), ['Freight forwarding', 'Freight MNR', 'Freight local charges']); ok('the freight lines have their full name outside their menu')
for (const gone of ['/tracker', '/admin/safety', '/admin/database', '/help', '/requests', '/hr', '/agreements', '/portal/agent', '/dnd', '/mnr', '/bl', '/do'])
  assert.ok(!KL_NAV.some((i) => i.path === gone), `${gone} should not be on the rail`)
ok('folded pages and RKS off-rail pages are not rail items')

// ── Admin only (row 003c) ──
assert.deepEqual(KL_NAV.filter((i) => i.adminOnly).map((i) => i.path), ['/profit', '/rates', '/customers', '/agents', '/money', '/invoice-approvals', '/soa', '/company', '/admin/users']); ok('Profit, Rates, Customers, Agents, Money, Invoice approvals, SOA & settlement, Company report and People and Permissions are Admin only on the rail')
for (const p of ['/soa', '/admin/users', '/hr', '/agreements', '/people', '/company']) assert.ok(KL_ADMIN_ONLY_PATHS.includes(p), p)
ok('SOA, People and Permissions, HR, Agency agreements, person pages are guarded Admin only')

// ── The MD view's menu (E5) ──
const mdMenu = (agents) => klMdNav(KL_NAV, agents).map((i) => `${i.label} ${i.path}`)
assert.deepEqual(mdMenu(false), ['Home /home', 'NVOCC /nvocc', 'Freight /freight', 'Profit /profit', 'Rates /rates', 'Customers /customers', 'Agents /agents', 'Money /money', 'Invoicing /invoice-approvals', 'Local charges /local-charges', 'Company report /company'])
assert.deepEqual(mdMenu(true).filter((x) => !mdMenu(false).includes(x)), ['SOA /soa'])
for (const i of klMdNav(KL_NAV, true)) assert.ok(simplePageOpen(i.path.split('?')[0], '/invoice-approvals', true), `${i.path} would bounce to Home`)
assert.ok(!klMdNav(KL_NAV.filter((i) => i.path !== '/nvocc'), true).some((i) => i.path.startsWith('/nvocc')), 'no bookings item for whoever may not open them')
ok('MD menu: short, SOA only for that part, and every item opens')

// ── Which rail item owns an address ──
const owns = { '/home': '/home', '/nvocc/abc': '/nvocc', '/fleet': '/fleet', '/fleet/ABCU1234567': '/fleet', '/fleet/moves': '/free-days?tab=tracking', '/fleet/balance': '/fleet',
  '/free-days': '/free-days?tab=tracking', '/free-days?tab=Import': '/free-days?tab=tracking', '/free-days?tab=repairs': '/free-days?tab=repairs', '/free-days?tab=seals': '/free-days?tab=seals', '/free-days?tab=dnd': '/free-days?tab=dnd',
  '/dnd': '/free-days?tab=dnd', '/mnr': '/free-days?tab=repairs', '/mnr/container-report': '/free-days?tab=repairs', '/mnr-tracking': '/mnr-tracking', '/mnr-tracking/KLF1': '/mnr-tracking', '/mnr-tracking/nvocc': '/free-days?tab=tracking',
  '/documents': '/documents', '/bl': '/documents', '/do': '/documents', '/freight': '/freight', '/freight/KLF2627000001': '/freight',
  '/soa/nvocc/1': '/soa', '/approvals': '/approvals', '/requests': '/approvals', '/master/parties': '/master', '/agreements': '/master', '/portal/agent': '/master',
  '/hr': '/admin/users', '/people/9': '/admin/users', '/enquiries': '/enquiries', '/admin/safety': '/settings', '/me': null, '/freightx': null }
for (const [p, want] of Object.entries(owns)) assert.equal(klActivePath(...p.split('?')), want)
const staff = KL_NAV.filter((i) => !i.adminOnly)
assert.equal(klActivePath('/customers/1'), '/customers'); assert.equal(klActivePath('/customers/1', '', staff), '/master'); assert.equal(klActivePath('/agents', '', staff), '/master')
ok('each address highlights its rail item (old addresses included; staff have Customers and Agents inside Master data)')

// ── RKS rail unchanged ──
const RKS_HIDDEN = new Set(['/tracker', '/agents', '/customers', '/approvals', '/admin/safety', '/admin/database', '/help'])
const rksRail = NAV_ITEMS.filter((i) => !RKS_HIDDEN.has(i.path) && navShownFor(i, 'rks')).map((i) => [i.group, i.path, i.labelFor?.rks ?? i.label, !!i.adminOnly])
assert.deepEqual(rksRail, [
  ['main', '/home', 'Home', false], ['main', '/enquiries', 'Enquiries', false], ['main', '/freight', 'Bookings', false], ['figures', '/profit', 'Profit', true], ['figures', '/rates', 'Rates', true], ['figures', '/money', 'Money', true], ['main', '/mnr-tracking', 'MNR', false],
  ['main', '/delivery-orders', 'Delivery orders', false], ['main', '/inbox', 'Inbox', false],
  ['finance', '/finance', 'Finance', true], ['finance', '/accounts', 'Invoicing', false], ['finance', '/invoice-approvals', 'Invoice approvals', true], ['finance', '/local-charges', 'Local charges', false], ['finance', '/soa', 'SOA', false],
  ['control', '/reports', 'Reports', false], ['control', '/master', 'Master data', false], ['control', '/company', 'Company report', true], ['main', '/customer-summary', 'Customer summary', true],
  ['control', '/hr', 'HR', false], ['control', '/admin/users', 'Permissions', false], ['control', '/settings', 'Settings', false],
]); ok('RKS rail list (the release of 25 Dec, with Local charges of 26 Dec after Invoice approvals; Local charges shows only with its right)')
assert.equal(NAV_ITEMS.length, 28); ok('shared NAV_ITEMS list: 28 entries (Kinetic uses KL_NAV)')
assert.ok(!navShownFor(NAV_ITEMS.find((i) => i.path === '/hr'), 'kinetic')); ok('the RKS HR item never shows on the Kinetic or Fedrex rails')

// ── Bell: only the open company's lines (row 005a) ──
assert.equal(namesOtherCompany('ETA changed on RKSF2627000010', 'kinetic'), true)
assert.equal(namesOtherCompany('RKS2627056 unpaid for 12 days', 'kinetic'), true)
assert.equal(namesOtherCompany('ETA changed on KLF2627000001', 'kinetic'), false)
assert.equal(namesOtherCompany('Approval waiting: credit note for RKS Global Logistics', 'kinetic'), false)
assert.equal(namesOtherCompany('KLNVO2627000026 has not moved for 7 days', 'rks'), true)
assert.equal(namesOtherCompany('A page had a problem', 'kinetic'), false)
ok('lines naming the other company\'s booking or invoice numbers are found')

// ── Loading screen company (row 001) ──
assert.equal(loadingKind({ activeName: 'Kinetic Line', host: 'rks.shippingdesk.in' }), 'kinetic')
assert.equal(loadingKind({ activeName: 'RKS Global Logistics', host: 'kinetic.shippingdesk.in' }), 'rks')
assert.equal(loadingKind({ host: 'kinetic.shippingdesk.in', openName: 'RKS Global Logistics' }), 'kinetic')
assert.equal(loadingKind({ host: 'rks.shippingdesk.in', openName: 'Kinetic Line' }), 'rks')
// 18 Dec: on shippingdesk.in only a company opened in this tab since sign-in counts (a refresh); nothing picked = plain loader
assert.equal(loadingKind({ host: 'www.shippingdesk.in', openName: 'Kinetic Line' }), 'kinetic')
assert.equal(loadingKind({ host: 'www.shippingdesk.in', openName: 'RKS Global Logistics' }), 'rks')
assert.equal(loadingKind({ host: 'www.shippingdesk.in', openName: null }), null)
assert.equal(loadingKind({ host: 'shippingdesk.in' }), null)
assert.equal(loadingKind({ host: 'localhost' }), null)
ok('loading screen picks the open company, then the address, then the company opened in this tab (never the last one used on the browser)')

console.log(`\n${n} Kinetic shell checks passed`)

// 31 Dec (kr/138): "Rates missing" on the MD view's lists follows the labels beside Rates; while they are read the list waits, and a failed read says so
{
  const ff = readFileSync('src/components/ops/SimpleBookings.tsx', 'utf8'), nv = readFileSync('src/components/kinetic/SimpleNvBookings.tsx', 'utf8')
  if (!/g\.buy \|\| g\.sell/.test(ff) || !/missing=\{md \?/.test(ff) || !/waitRates = \(ratesView \|\| missOn\)/.test(ff)) throw new Error('freight: Rates missing filter')
  if (!/missingOnly && gaps === undefined/.test(nv) || !/missingOnly && gaps === null/.test(nv)) throw new Error('NVOCC: Rates missing filter')
}
