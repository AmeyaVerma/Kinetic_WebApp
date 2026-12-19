// Feature 10 (19 Dec): Kinetic's side of the one search box. Matching rules only (src/pages/kinetic/klSearch.ts). Bundled by tests/kinetic/run.mjs.
import { klCompact, klWords, klNumberNeedle, klEditDistance, klWordFits, klScore, klMatchBookings, klMatchParties, klMatchAgents, klPushSearch, klPushOpened, klOpenedFromPath, klReadRecents } from '../../src/pages/kinetic/klSearch.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

eq(klCompact('tghu-123 4567'), 'TGHU1234567', 'compact'); eq(klWords('msc  anna 345e'), ['ANNA', '345E', 'MSC'], 'words'); ok('numbers lose spaces and dashes; words longest first');
eq(klNumberNeedle('TGHU 123 4567'), 'TGHU1234567', 'box'); eq(klNumberNeedle('klinv-2627-5'), 'KLINV26275', 'inv'); eq(klNumberNeedle('msc anna'), null, 'name'); eq(klNumberNeedle('123'), null, 'short'); ok('a number typed with spaces or dashes is one number');
eq(klEditDistance('MAERKS', 'MAERSK'), 1, 'swap'); eq(klEditDistance('RELIENCE', 'RELIANCE'), 1, 'sub'); eq(klEditDistance('ABC', 'XYZWVU', 2), 3, 'cut off'); ok('typing slips are counted');
eq(klWordFits('SHIPP', 'SHIPPING'), 'exact', 'prefix'); eq(klWordFits('RELIENCE', 'RELIANCE'), 'fuzzy', 'slip'); eq(klWordFits('TAT', 'TAX'), null, 'short words exact only'); ok('a name word fits exactly, by its start, or with a slip');
eq(klScore(['1234567'], ['TGHU1234568']), null, 'wrong digit'); eq(klScore(['4567'], ['TGHU 123-4567']), 0, 'last digits'); ok('numbers never match with a wrong digit; last digits are enough');
eq(klScore(['ANNA'], ['MSC ANNE'], []), null, 'no fuzzy outside names'); ok('slips count only in name fields');

const rows = [
  { id: 'b1', booking_ref: 'KLNVO2627000062', direction: 'import', workflow_status: 'Arrived', booking_party_name: 'Reliance Industries Ltd', shipper: 'Gemlik Tekstil', consignee: 'Reliance Industries Ltd', pol: 'Gemlik', pod: 'Nhava Sheva', vessel_name: 'MSC ANNA', voyage_no: '345E', mbl_no: 'KLSOHNSA000542', hbl_no: 'KLMTD2627000001', igm_no: '2345678', do_number: null, sb_number: null, customer_reference: 'PO-77', container_nos: ['GLDU2315538', 'CRSU1538527'], container_details: [{ containerNo: 'OOLU1613832' }], booking_containers: [], voided: false, cancelled: false, created_at: '2026-12-10' },
  { id: 'b2', booking_ref: 'KLNVO2627000061', direction: 'export', workflow_status: 'Hold', booking_party_name: 'Tata Steel', shipper: 'Tata Steel', consignee: 'Gemline Ltd', pol: 'Nhava Sheva', pod: 'Mersin', vessel_name: 'MSC ANNA', voyage_no: '347W', mbl_no: 'KLJEAMUN000540', hbl_no: null, igm_no: null, do_number: null, sb_number: '9988776', customer_reference: null, container_nos: null, container_details: null, booking_containers: [{ containers: { container_no: 'KLLU 1234565' } }], voided: false, cancelled: false, created_at: '2026-12-11' },
];
let r = klMatchBookings(rows, 'KLNVO2627000062', 5);
eq(r.bookings.map((h) => h.to), ['/nvocc/KLNVO2627000062'], 'by ref'); eq(r.bookings[0].subtitle, 'NVOCC Import · Arrived · Reliance Industries Ltd · Gemlik → Nhava Sheva', 'subtitle'); ok('booking number finds the booking with its stage and customer');
r = klMatchBookings(rows, 'KLMTD2627000001', 5); eq(r.bookings[0].to, '/nvocc/KLNVO2627000062?tab=documents', 'hbl tab'); eq(r.bookings[0].subtitle.includes('HBL KLMTD2627000001'), true, 'says HBL'); ok('HBL opens the Documents tab and says it matched the HBL');
r = klMatchBookings(rows, '2345678', 5); eq(r.bookings[0].to, '/nvocc/KLNVO2627000062?tab=shipment', 'igm'); ok('IGM number finds the booking');
r = klMatchBookings(rows, '9988776', 5); eq(r.bookings[0].title, 'KLNVO2627000061', 'sb'); eq(r.bookings[0].subtitle.includes('On hold'), true, 'hold'); ok('shipping bill number finds the booking; Hold reads On hold');
r = klMatchBookings(rows, '5538', 5); eq(r.boxes.map((h) => [h.title, h.to]), [['GLDU2315538', '/nvocc/KLNVO2627000062?tab=container']], 'box'); ok('last 4 digits of a box find it on its booking (Container info tab)');
r = klMatchBookings(rows, 'kllu-123 4565', 5); eq(r.boxes.map((h) => h.title), ['KLLU1234565'], 'allotted'); eq(r.bookings.map((h) => h.title), [], 'box is not also a booking hit'); ok('an allotted box typed with spaces is found');
r = klMatchBookings(rows, '1613832', 5); eq(r.boxes.length, 1, 'details'); ok('a box only on the container sheet is found');
r = klMatchBookings(rows, 'msc anna 345e', 5); eq(r.bookings.map((h) => h.title), ['KLNVO2627000062'], 'vessel voyage'); eq(r.bookings[0].subtitle.includes('MSC ANNA 345E'), true, 'says vessel'); ok('vessel and voyage typed together find the one booking');
r = klMatchBookings(rows, 'msc anna', 5); eq(r.bookings.map((h) => h.title), ['KLNVO2627000061', 'KLNVO2627000062'], 'newest first'); ok('several matches come newest first');
r = klMatchBookings(rows, 'relience', 5); eq(r.bookings.map((h) => h.title), ['KLNVO2627000062'], 'typo customer'); ok('a customer name with a slip still finds the booking');
r = klMatchBookings(rows, 'gemlin', 5); eq(r.bookings.map((h) => h.title), ['KLNVO2627000061', 'KLNVO2627000062'], 'consignee and pol'); ok('consignee name finds the booking');
r = klMatchBookings(rows, 'mersim', 5); eq(r.bookings.length, 0, 'no slip on ports'); ok('ports must be typed right (no near misses on ports)');

const parties = [
  { id: 'p1', code: 'REL01', display_name: 'Reliance Industries Ltd', legal_name: 'Reliance Industries Limited', city: 'Mumbai', gstin: '27AAACR5055K1ZK', aliases_text: 'RIL' },
  { id: 'p2', code: 'MAE01', display_name: 'Maersk India', legal_name: 'Maersk Line India Pvt Ltd', city: 'Mumbai', gstin: null, aliases_text: null },
];
eq(klMatchParties(parties, 'relience', 5).map((h) => [h.title, h.subtitle]), [['Reliance Industries Ltd', 'REL01 · Mumbai · Close match']], 'typo'); ok('typo-tolerant party names, marked Close match');
eq(klMatchParties(parties, '27aaacr5055', 5).map((h) => h.subtitle), ['REL01 · Mumbai · GSTIN 27AAACR5055K1ZK'], 'gstin'); ok('party by GSTIN, says GSTIN');
eq(klMatchParties(parties, 'maerks', 5).map((h) => h.to), ['/master/parties/MAE01'], 'swap'); eq(klMatchParties(parties, 'ril', 5).length, 1, 'alias'); ok('swapped letters and aliases find the party');
eq(klMatchAgents([{ id: 'a1', code: 'GNW', name: 'GNW Logistics', legal_name: null, country: 'Turkey', city: 'Istanbul' }], 'gnw', 5).map((h) => [h.to, h.subtitle]), [['/agents/a1', 'Agent · GNW · Istanbul, Turkey']], 'agent'); ok('agents by name or code open the agent page');

let rec = { searches: [], opened: [] };
for (let i = 0; i < 12; i++) rec = klPushSearch(rec, `q${i}`);
eq(rec.searches.length, 10, 'ten kept'); eq(rec.searches[0], 'q11', 'newest first'); rec = klPushSearch(rec, 'Q5'); eq(rec.searches[0], 'Q5', 'moved up'); eq(rec.searches.filter((s) => s.toUpperCase() === 'Q5').length, 1, 'once'); ok('last 10 searches, newest first, once each');
rec = klPushOpened(rec, { title: 'KLNVO2627000062', subtitle: 'NVOCC Import · Arrived', to: '/nvocc/KLNVO2627000062?tab=documents' });
rec = klPushOpened(rec, { title: 'KLNVO2627000062', subtitle: '', to: '/nvocc/KLNVO2627000062' });
eq(rec.opened.length, 1, 'one per page'); eq(rec.opened[0].subtitle, 'NVOCC Import · Arrived', 'kept subtitle'); ok('a job opened twice is listed once, keeping what it showed');
eq(klOpenedFromPath('/nvocc/KLNVO2627000062'), { title: 'KLNVO2627000062', subtitle: 'NVOCC booking', to: '/nvocc/KLNVO2627000062' }, 'path'); eq(klOpenedFromPath('/freight/quotations'), null, 'not a job'); eq(klOpenedFromPath('/fleet/X'), null, 'other'); ok('jobs opened from anywhere are recorded');
eq(klReadRecents('{"opened":[{"title":"x","to":"https://evil"}],"searches":["a"]}'), { searches: ['a'], opened: [] }, 'only own pages'); eq(klReadRecents('junk'), { searches: [], opened: [] }, 'junk'); ok('stored recents are read safely');
console.log(`kinetic search: ${n} passed`);
