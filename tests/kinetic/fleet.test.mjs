// Fleet map counts and the D&D slab rule (row 017 / 018). Plain assertions, no framework. Bundled by tests/kinetic/run.mjs.
import { resolvePlace, titleCasePlace } from '../../src/components/kinetic/fleet/fleetPlaces.ts';
import { buildFleetMap, whereIs, clusterPins, pinSize, pinRing, DEFAULT_MAP_GROUPS } from '../../src/components/kinetic/fleet/fleetMapData.ts';
import { fitView, latToV, lngToU } from '../../src/components/kinetic/fleet/mapMath.ts';
import { dndCharge, dndSlabBase, rateText, slabName, slabDays, DND_DEFAULT_FREE_DAYS } from '../../src/pages/kinetic/klDndCalc.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

// ---- places --------------------------------------------------------------------------------------------------
eq(resolvePlace('NHAVA SHEVA')?.id, 'nhava-sheva', 'nhava sheva'); ok('NHAVA SHEVA is Nhava Sheva');
eq(resolvePlace('ICD TUMB')?.id, 'icd-tumb', 'icd tumb'); ok('ICD TUMB is ICD Tumb');
eq(resolvePlace('IRAN DEPOT - BND')?.id, 'bandar-abbas', 'bnd'); ok('a depot named "- BND" is Bandar Abbas');
eq(resolvePlace('Navi Mumbai')?.id, 'nhava-sheva', 'navi mumbai'); ok('Navi Mumbai (a depot town) is the Nhava Sheva area, not Mumbai port');
eq(resolvePlace('Mumbai')?.id, 'mumbai', 'mumbai'); ok('Mumbai alone is Mumbai port');
eq(resolvePlace('INMUN')?.id, 'mundra', 'locode'); ok('a UN/LOCODE resolves');
eq(resolvePlace('SAI MARINE CONTAINER SERVICES (MUNDRA)')?.id, 'mundra', 'depot with town'); ok('a depot name with its town resolves to the town');
eq(resolvePlace('Jebel Ali Terminals FZE')?.id, 'jebel-ali', 'jebel ali'); ok('Jebel Ali');
eq(resolvePlace('SAI MARINE CONTAINER SERVICES'), null, 'unknown'); ok('a depot name with no town is not guessed');
eq(resolvePlace(''), null, 'blank'); ok('blank text is no place');
eq(titleCasePlace('SAI MARINE CONTAINER SERVICES'), 'Sai Marine Container Services', 'title case'); ok('upper-case names are shown in title case');

// ---- map counts ----------------------------------------------------------------------------------------------
let i = 0;
const box = (o) => ({ id: `b${++i}`, containerNo: `KLNU${String(i).padStart(7, '0')}`, sizeGroup: '20GP', group: 'Available', port: null, depot: null, depotId: null, bookingRef: null, vessel: null, voyage: null, pod: null, ...o });
const towns = new Map([['speedy multilodes ltd', 'Nhava Sheva'], ['cmm depot', 'Mundra']]);
const boxes = [
  box({ port: 'NHAVA SHEVA', group: 'Available' }),
  box({ port: 'NHAVA SHEVA', group: 'Available', sizeGroup: '40RF' }),
  box({ port: 'NHAVA SHEVA', group: 'Laden at port' }),
  box({ port: 'NHAVA SHEVA', group: 'M&R' }),
  box({ port: 'ICD TUMB', group: 'Available' }),
  box({ port: 'JEBEL ALI', group: 'On water', vessel: 'MV Kinetic Star', voyage: '012W', pod: 'JEBEL ALI' }),
  box({ port: 'JEBEL ALI', group: 'On water' }),
  box({ port: 'JEBEL ALI', group: 'Out with customer' }),
  box({ port: 'MUNDRA', depot: 'CMM DEPOT', depotId: 'd1', group: 'Available' }),   // recorded move: depot town wins
  box({ port: 'NHAVA SHEVA', depot: 'SPEEDY MULTILODES LTD', depotId: 'd2', group: 'Available' }),
  box({ port: 'SOMEWHERE UNKNOWN', group: 'Available' }),
  box({ group: 'Unknown' }),
  box({ port: 'NHAVA SHEVA', group: 'Out of fleet' }),
];
const m = buildFleetMap(boxes, towns);
const pin = (id) => m.pins.find((p) => p.place.id === id);
eq(pin('nhava-sheva').total, 5, 'nsa total'); ok('Nhava Sheva counts 5 boxes (off-hire box left out by default)');
eq(pin('nhava-sheva').byType, { '20GP': 4, '40RF': 1 }, 'nsa by type'); ok('count split by type');
eq(pin('nhava-sheva').byGroup, { Available: 3, 'Laden at port': 1, 'M&R': 1 }, 'nsa by state'); ok('count split by state');
eq(pin('icd-tumb').total, 1, 'tumb'); ok('ICD Tumb has its own pin');
eq([pin('jebel-ali').here.length, pin('jebel-ali').onTheWay.length], [1, 2], 'jebel ali'); ok('boxes on the water count as on the way to their next port');
eq(pin('mundra').total, 1, 'mundra'); ok('a recorded depot move places the box at the depot town');
eq(m.vessels.map((v) => [v.vessel, v.boxes.length, v.nextPort]), [['MV Kinetic Star', 1, 'Jebel Ali'], ['Vessel not recorded', 1, 'Jebel Ali']].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), 'vessels'); ok('on the water grouped by vessel and next port');
eq(m.notOnMap.map((x) => [x.label, x.boxes.length]), [['Somewhere Unknown', 1]], 'not on map'); ok('an unknown port goes to "Not on map"');
eq(m.noPlace.length, 1, 'no place'); ok('a box with no port or depot is listed as no place');
eq([m.shown, m.hidden], [12, 1], 'shown/hidden'); ok('off-hire boxes are hidden unless picked');
const total = m.pins.reduce((s, p) => s + p.total, 0) + m.notOnMap.reduce((s, x) => s + x.boxes.length, 0) + m.noPlace.length;
eq(total, m.shown, 'every shown box counted once'); ok('every box shown is counted exactly once (map and list agree)');
const only40 = buildFleetMap(boxes, towns, { types: ['40RF'] });
eq([only40.shown, only40.pins.length, only40.pins[0].place.id], [1, 1, 'nhava-sheva'], 'type filter'); ok('type filter');
const water = buildFleetMap(boxes, towns, { groups: ['On water'] });
eq([water.shown, water.pins.length, water.pins[0].here.length, water.pins[0].onTheWay.length], [2, 1, 0, 2], 'state filter'); ok('state filter: on the water only');
const withOff = buildFleetMap(boxes, towns, { groups: [...DEFAULT_MAP_GROUPS, 'Out of fleet'] });
eq(withOff.shown, 13, 'out of fleet on demand'); ok('off-hire boxes show when picked');
eq(whereIs(box({ port: null, depot: 'SPEEDY MULTILODES LTD' }), towns).place?.id, 'nhava-sheva', 'town from depot list'); ok('with no port, the depot list gives the town');
eq(pinSize(1) < pinSize(100), true, 'size grows'); eq(pinSize(100000), 64, 'size cap'); ok('pin size grows with the count and is capped');
eq(pinRing({}), 'var(--border)', 'empty ring'); eq(pinRing({ Available: 1, 'M&R': 1 }).startsWith('conic-gradient(var(--chip-delivered-fg) 0.00% 50.00%'), true, 'ring'); ok('ring split by state');

// ---- clusters and map maths ----------------------------------------------------------------------------------
const cl = clusterPins([{ id: 'a', x: 100, y: 100, size: 40, count: 50 }, { id: 'b', x: 110, y: 105, size: 30, count: 5 }, { id: 'c', x: 300, y: 100, size: 30, count: 3 }]);
eq(cl.map((c) => [c.ids, c.count]), [[['a', 'b'], 55], [['c'], 3]], 'clusters'); ok('overlapping pins merge, the busiest keeps its spot');
eq(Math.abs(lngToU(0) - 0.5) < 1e-9 && Math.abs(latToV(0) - 0.5) < 1e-9, true, 'mercator'); ok('Web Mercator centre');
const fv = fitView([{ lat: 18.95, lng: 72.95 }, { lat: 25.01, lng: 55.06 }], 900, 440);
eq(fv.zoom >= 4 && fv.zoom <= 6, true, `fit zoom ${fv.zoom}`); ok('fit shows Nhava Sheva and Jebel Ali together');

// ---- D&D slabs (row 017: free days 5 / 14, slabs from the end of free days) --------------------------------------
const slabs = [
  { fromDay: 1, toDay: 7, rate20: 30, rate40: 60 }, { fromDay: 8, toDay: 14, rate20: 40, rate40: 80 },
  { fromDay: 15, toDay: 21, rate20: 60, rate40: 120 }, { fromDay: 22, toDay: 28, rate20: 75, rate40: 150 }, { fromDay: 29, toDay: null, rate20: 90, rate40: 180 },
];
eq(DND_DEFAULT_FREE_DAYS, { Export: 5, Import: 14 }, 'defaults'); ok('free days follow the booking defaults: 5 origin, 14 destination');
let c = dndCharge({ slabs, freeDays: 14, daysUsed: 20, size: '20', direction: 'Import' });
eq([c.chargeableDays, c.firstSlabDay, c.amount], [6, 1, 6 * 30], 'import 14 free'); ok('import, 14 free days, day 20: 6 days at the 1st week rate (USD 180)');
c = dndCharge({ slabs, freeDays: 14, daysUsed: 20, size: '20', direction: 'Import', slabsFrom: 'tariff_free_days', tariffFreeDays: 7 });
eq([c.firstSlabDay, c.amount], [8, 6 * 40], 'old rule'); ok('the old rule (weeks from the tariff free days) still gives the 2nd week rate when switched back');
c = dndCharge({ slabs, freeDays: 5, daysUsed: 12, size: '40', direction: 'Export' });
eq([c.chargeableDays, c.amount], [7, 7 * 60], 'export'); ok('export, 5 free days, day 12: 7 days at the 1st week 40 ft rate');
c = dndCharge({ slabs, freeDays: 14, daysUsed: 30, size: '20', direction: 'Import' });
eq([c.chargeableDays, c.amount, c.lines.map((l) => l.days)], [16, 7 * 30 + 7 * 40 + 2 * 60, [7, 7, 2]], 'crossing slabs'); ok('16 days over cross three weekly slabs');
c = dndCharge({ slabs, freeDays: 14, waivedDays: 3, daysUsed: 20, size: '20', direction: 'Import' });
eq([c.chargeableDays, c.firstSlabDay, c.amount], [3, 4, 3 * 30], 'waiver'); ok('a waiver adds free days and does not restart the weeks');
c = dndCharge({ slabs, freeDays: 14, daysUsed: 10, size: '20', direction: 'Import' });
eq([c.chargeableDays, c.amount, c.firstSlabDay], [0, 0, null], 'in free days'); ok('inside the free days nothing is charged');
c = dndCharge({ slabs: [{ fromDay: 1, toDay: 7, rate20: null, rate40: null }], freeDays: 5, daysUsed: 8, size: '20', direction: 'Export' });
eq([c.chargeableDays, c.amount, c.missingRate], [3, null, true], 'missing rate'); ok('an empty rate gives no amount (to be filled), never a made-up one');
c = dndCharge({ slabs: [], freeDays: 5, daysUsed: 8, size: '20' });
eq([c.chargeableDays, c.amount], [3, null], 'no slabs'); ok('no tariff yet: days still count, amount waits');
eq(dndSlabBase({ freeDays: 14, direction: 'Import' }), 14, 'base'); ok('slab base is the box free days');
eq([rateText(null), rateText(1500)], ['To be filled', '1,500'], 'rate text'); ok('empty rates read "To be filled"');
eq([slabName(0, false), slabName(4, true), slabDays({ fromDay: 1, toDay: 7 }), slabDays({ fromDay: 29, toDay: null })], ['1st week', '5th week on', 'Days 1 to 7', 'Day 29 on'], 'names'); ok('slab names in plain words');

console.log(`\n${n} fleet map and D&D checks passed`);
