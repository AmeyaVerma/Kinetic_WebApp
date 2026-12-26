// Plain assertions, no test framework and no dependencies. Run: node tests/nvlist/run.mjs
const assert = {
  equal(a, b) { if (a !== b) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
  ok(v) { if (!v) throw new Error('expected truthy'); },
  deepEqual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
};
import {
  isoCodeOf, showType, kineticBoxTypes, ISO_BOX_TYPES, boxLinesOf, boxLinesText, boxTotal, wholeNumber, boxLineProblems, boxRowsFromLines,
  dateProblems, sailedBeforeBooking, transitDays, emptyNvForm, nvSteps, nvNeed, nvAllNeeded, partyTexts, isTickName, dedupeByName,
  orderPackageTypes, packageLabel, profitView, emptyNvFilters, nvMatches, nvOptions, nvHasFilters, laneProblem, podIsPol,
} from '../../src/components/nvocc/nvoccRules.ts';
import { iso6346Valid } from '../../src/lib/klDomain.ts';

let n = 0; const ok = (label) => { n++; console.log('ok ', label); };
const TODAY = '2026-12-17';

// container types (K-F14)
assert.equal(isoCodeOf('20GP'), '20GP'); ok('ISO code kept');
assert.equal(isoCodeOf(' 40hc '), '40HC'); ok('ISO code ignores case and spaces');
assert.equal(isoCodeOf('20 ft dry'), '20GP'); ok('old name 20 ft dry is 20GP');
assert.equal(isoCodeOf('40 ft HC reefer'), '40RH'); ok('old name 40 ft HC reefer is 40RH');
assert.equal(isoCodeOf('40 ft ISO'), null); ok('old name with no ISO match is not offered');
assert.equal(isoCodeOf('whatever', '45G1'), '40HC'); ok('ISO 6346 size-type maps to the short code');
assert.equal(showType('20 ft dry'), '20GP'); assert.equal(showType('Odd box'), 'Odd box'); ok('shown type');
const kt = kineticBoxTypes([{ name: '40 ft HC', iso_code: '45G1' }, { name: '20 ft dry', iso_code: '22G1' }, { name: '20GP', iso_code: '22G1' }, { name: '40 ft ER', iso_code: null }, { name: '20 ft tank', iso_code: '22T0', active: false }]);
assert.deepEqual(kt.map((t) => t.code), ['20GP', '40HC']); ok('Kinetic list: ISO codes only, each once, standard order, inactive left out');
assert.equal(kineticBoxTypes([]).length, ISO_BOX_TYPES.length); ok('no Kinetic rows: the standard ISO list');
assert.ok(kineticBoxTypes([]).every((t) => !/ft/i.test(t.code))); ok('no old names in the standard list');

// box lines (K-F03)
const rows = [{ containerType: '20GP' }, { containerType: '20 ft dry' }, { containerType: '40HC' }, { containerType: '' }];
assert.deepEqual(boxLinesOf({ containerDetails: rows, containerQty: 9, containerType: '40 ft dry' }), [{ type: '20GP', count: 2 }, { type: '40HC', count: 1 }]); ok('box lines from per-box rows, old fields ignored');
assert.deepEqual(boxLinesOf({ containerDetails: [], containerQty: 3, containerType: '40 ft dry' }), [{ type: '40GP', count: 3 }]); ok('fallback to old fields when no rows');
assert.deepEqual(boxLinesOf({ containerQty: 2, containerType: '' }), [{ type: 'Type not set', count: 2 }]); ok('fallback without a type says so');
assert.deepEqual(boxLinesOf({}), []); ok('nothing at all: no lines');
assert.equal(boxLinesText([{ type: '20GP', count: 2 }, { type: '40HC', count: 1 }]), '2 x 20GP, 1 x 40HC'); ok('count x type text');
assert.equal(boxTotal([{ type: '20GP', count: 2 }, { type: '40HC', count: 1 }]), 3); ok('box total');
assert.equal(wholeNumber('5'), 5); assert.equal(wholeNumber('2.5'), null); assert.equal(wholeNumber(''), null); assert.equal(wholeNumber('-1'), null); ok('whole numbers');
assert.equal(boxLineProblems([]).length, 1); ok('at least one box line needed');
assert.deepEqual(boxLineProblems([{ type: '20GP', count: '2' }, { type: '40HC', count: '1' }]), []); ok('good lines pass');
assert.ok(boxLineProblems([{ type: '', count: '2' }]).some((p) => p.includes('type'))); ok('a line without a type is refused');
assert.ok(boxLineProblems([{ type: '20GP', count: '1.5' }]).some((p) => p.includes('whole'))); ok('a part count is refused');
assert.ok(boxLineProblems([{ type: '20GP', count: '0' }]).some((p) => p.includes('whole'))); ok('a zero count is refused');
assert.ok(boxLineProblems([{ type: '20GP', count: '1' }, { type: '20GP', count: '2' }]).some((p) => p.includes('one line'))); ok('a type on two lines is refused');
assert.equal(boxRowsFromLines([{ type: '20GP', count: '2' }, { type: '40HC', count: '1' }]).length, 3); ok('one saved row per box');
assert.deepEqual(boxLinesOf({ containerDetails: boxRowsFromLines([{ type: '20GP', count: '2' }, { type: '40HC', count: '1' }]) }), [{ type: '20GP', count: 2 }, { type: '40HC', count: 1 }]); ok('saved rows read back as the same lines');

// dates
assert.deepEqual(dateProblems({ direction: 'Export', bookingDate: TODAY, etd: '2026-12-20', eta: '2027-01-10' }, TODAY), []); ok('good dates pass');
assert.ok(dateProblems({ direction: 'Export', bookingDate: TODAY, etd: '2026-12-16', eta: '' }, TODAY).some((p) => p.includes('ETD'))); ok('export ETD before booking date refused');
assert.deepEqual(dateProblems({ direction: 'Import', bookingDate: TODAY, etd: '2026-12-01', eta: '2026-12-20' }, TODAY), []); ok('import may have sailed before booking');
assert.ok(sailedBeforeBooking({ direction: 'Import', bookingDate: TODAY, etd: '2026-12-01' })); ok('import sailed-before note');
assert.ok(dateProblems({ direction: 'Export', bookingDate: TODAY, etd: '2026-12-20', eta: '2026-12-19' }, TODAY).some((p) => p.includes('ETA'))); ok('ETA before ETD refused');
assert.ok(dateProblems({ direction: 'Export', bookingDate: '2026-12-18', etd: '', eta: '' }, TODAY).some((p) => p.includes('future'))); ok('future booking date refused');
assert.equal(transitDays('2026-12-20', '2027-01-10'), 21); assert.equal(transitDays('2026-12-20', ''), null); assert.equal(transitDays('2026-12-20', '2026-12-10'), null); ok('transit days');

// required fields
const f0 = emptyNvForm(TODAY);
assert.deepEqual(f0.freeTyped, {}); ok('no free days are made up on the form: the standards fill them');
assert.deepEqual(f0.boxes, []); assert.equal(f0.transit, ''); assert.equal(f0.direction, null); ok('no silent default for boxes, transit or type');
assert.deepEqual(nvSteps(true), ['Basics', 'Route and vessel', 'Containers and cargo', 'Rates', 'Review']); assert.ok(!nvSteps(false).includes('Rates')); ok('Rates step is Admin only');
const basics = nvNeed('Basics', f0, TODAY);
for (const w of ['Export, Import or Cross trade', 'customer', 'freight terms', 'origin agent', 'destination agent']) assert.ok(basics.includes(w));
assert.ok(!basics.includes('booking date') && !basics.includes('principal')); ok('Basics needs type, customer, freight terms, both agents');
const route = nvNeed('Route and vessel', f0, TODAY);
for (const w of ['POL', 'POD', 'FPOD', 'vessel']) assert.ok(route.includes(w)); ok('POL, POD, FPOD and vessel are needed');
const P = (name, country) => ({ id: name, name, country });
const full = { ...f0, direction: 'Export', customer: P('Acme'), freightTerms: 'Prepaid', originAgent: P('A1'), destAgent: P('A2'),
  loading: P('Nhava Sheva', 'IN'), destination: P('Jebel Ali', 'AE'), fpod: P('Jebel Ali', 'AE'), vessel: P('MSC X'), etd: '2026-12-20', eta: '2027-01-02',
  boxes: [{ type: '20GP', count: '2' }], commodity: 'Rice' };
assert.deepEqual(nvAllNeeded(full, false, TODAY), []); ok('a complete staff form can be saved');
assert.ok(nvAllNeeded(full, true, TODAY).some((w) => w.includes('Costing later'))); ok('Admin must price a line or tick Costing later');
assert.deepEqual(nvAllNeeded({ ...full, costingLater: true }, true, TODAY), []); ok('Admin with Costing later can save');
assert.deepEqual(nvAllNeeded({ ...full, charges: [{ itemId: 'i1', name: 'Ocean freight', amount: '500', currency: 'USD' }] }, true, TODAY), []); ok('Admin with a priced line can save');
assert.ok(nvAllNeeded({ ...full, emptyYard: { id: null, name: '' }, surveyor: { id: null, name: '' } }, false, TODAY).length === 0); ok('surveyor and empty yard optional at booking');
assert.ok(nvAllNeeded({ ...full, hazardous: true }, false, TODAY).length === 0); ok('hazardous cargo saves without MSDS or UN number');
assert.ok(nvNeed('Route and vessel', { ...full, destination: P('Nhava Sheva', 'IN') }, TODAY).some((w) => w.includes('not the POL'))); ok('POD cannot be the POL');
assert.ok(podIsPol({ loading: P('Mundra'), destination: { id: 'x', name: 'mundra' } })); ok('same port by name');
assert.ok(laneProblem({ direction: 'Export', loading: P('Jebel Ali', 'AE'), destination: P('Mundra', 'IN') })); ok('export from a foreign port is refused');
assert.equal(laneProblem({ direction: 'Export', loading: { id: 'p', name: 'Nhava Sheva' }, destination: P('X') }), null); ok('lane not checked when country is unknown');
assert.deepEqual([['AE', 'IN'], ['IN', 'AE'], ['AE', 'OM']].map(([a, b]) => !!laneProblem({ direction: 'Export', crossTrade: true, loading: P('X', a), destination: P('Y', b) })), [true, true, false]); ok('a cross trade has no port in India');
assert.ok(nvNeed('Containers and cargo', { ...full, freeTyped: { '20 dry|t': '121' } }, TODAY).some((w) => w.includes('free days'))); assert.ok(!nvNeed('Containers and cargo', { ...full, freeTyped: { '20 dry|t': '' } }, TODAY).some((w) => w.includes('free days'))); ok('typed free days are 0 to 120');

// parties
assert.deepEqual(partyTexts({ consignee: P('Bob'), consigneeToOrder: true, notify: P('Ann'), notifySameAsConsignee: true }), { consignee: 'TO ORDER', notify: 'Same as consignee' }); ok('ticks save the words documents print');
assert.deepEqual(partyTexts({ consignee: P('Bob'), consigneeToOrder: false, notify: P('Ann'), notifySameAsConsignee: false }), { consignee: 'Bob', notify: 'Ann' }); ok('picked parties saved by name');
assert.ok(isTickName('To Order') && isTickName(' SAME AS CONSIGNEE ') && !isTickName('To Order Ltd')); ok('tick names are not parties');

// pick lists
assert.deepEqual(dedupeByName([{ n: 'Iran Depot — BND' }, { n: 'IRAN DEPOT - BND' }, { n: 'Other' }], (r) => r.n).map((r) => r.n), ['Iran Depot — BND', 'Other']); ok('yard list de-duplicated by name');
const pk = orderPackageTypes([{ code: 'PLT', name: 'Pallet', common: true }, { code: 'BX', name: 'Box', common: true }, { code: 'PLT', name: 'Pallet again', common: false }, { code: 'ZZ', name: 'Mutually defined', common: false }]);
assert.deepEqual(pk.common.map((r) => r.code), ['BX', 'PLT']); assert.deepEqual(pk.rest.map((r) => r.code), ['ZZ']); ok('package types: common first, each code once');
assert.equal(packageLabel({ code: 'BX', name: 'Box' }), 'Box (BX)'); assert.equal(packageLabel({ code: 'BAG', name: 'bag' }), 'BAG'); ok('package label');

// profit (K-F07)
assert.deepEqual(profitView({ USD: 100, INR: 500 }, 84), { kind: 'inr', inr: 8900 }); ok('USD and INR added in rupees at the saved rate');
assert.deepEqual(profitView({ USD: 100, INR: 500 }, null), { kind: 'lines', lines: [['INR', 500], ['USD', 100]] }); ok('no rate: each currency on its own line');
assert.deepEqual(profitView({ INR: 500 }, null), { kind: 'inr', inr: 500 }); ok('rupees alone need no rate');
assert.deepEqual(profitView({ EUR: 10, INR: 5 }, 84).kind, 'lines'); ok('another currency is never converted');
assert.deepEqual(profitView({}, 84), { kind: 'none' }); ok('no charges: no profit');

// list filters (K-F12)
const r1 = { direction: 'Export', customer: 'Acme', line: 'MSC', pol: 'Nhava Sheva', pod: 'Jebel Ali', status: 'Booked', etd: '2026-12-20' };
const r2 = { direction: 'Import', customer: 'Beta', line: 'Maersk', pol: 'Jebel Ali', pod: 'Mundra', status: 'Hold', etd: null };
const fl = emptyNvFilters();
assert.ok(!nvHasFilters(fl) && nvMatches(r1, fl) && nvMatches(r2, fl)); ok('no filters: everything');
assert.ok(nvMatches(r1, { ...fl, keys: { ...fl.keys, customer: ['acme', 'Beta'] } }) && nvMatches(r2, { ...fl, keys: { ...fl.keys, customer: ['acme', 'Beta'] } })); ok('choices within a filter are OR');
assert.ok(!nvMatches(r1, { ...fl, keys: { ...fl.keys, customer: ['Acme'], line: ['Maersk'] } })); ok('filters are AND across');
assert.ok(nvMatches(r1, { ...fl, etdFrom: '2026-12-20', etdTo: '2026-12-20' })); ok('ETD range includes both ends');
assert.ok(!nvMatches(r1, { ...fl, etdFrom: '2026-12-21' }) && !nvMatches(r2, { ...fl, etdTo: '2027-01-01' })); ok('outside the range, or no ETD, drops out');
assert.deepEqual(nvOptions([r1, r2], { ...fl, keys: { ...fl.keys, direction: ['Export'] } }, 'customer'), [{ value: 'Acme', n: 1 }]); ok('filter choices follow the other filters');

// container number check digit (used by the box step on the booking)
assert.ok(iso6346Valid('CSQU3054383') && !iso6346Valid('CSQU3054384')); ok('container check digit');

console.log(`\n${n} checks passed`);
