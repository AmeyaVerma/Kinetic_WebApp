// Box grades, build years and the "needs a look" list (migration 1400). Plain assertions. Bundled by tests/kinetic/run.mjs.
import { asGrade, ageYears, ageBand, builtText, hasFloorIssue, onWatch, ringOf, gradeCounts, ageCounts, builtByYear, averageAge } from '../../src/pages/kinetic/klFleetHealth.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };
const now = new Date(2026, 11, 18);
const box = (o) => ({ id: o.id ?? 'x', containerNo: 'FCIU2306920', grade: null, built: null, builtMonth: null, conditionNote: null, fleetStatus: 'available', group: 'Empty', lastEventAt: null, ...o });

eq(asGrade('B'), 'B', 'grade'); eq(asGrade('D'), null, 'bad grade'); eq(asGrade(null), null, 'no grade'); ok('only A, B and C are grades');
eq(ageYears({ built: 2000, builtMonth: 1 }, now), 26, 'age jan'); eq(ageYears({ built: 2000, builtMonth: 12 }, now), 26, 'age dec');
eq(ageYears({ built: 2001, builtMonth: null }, now), 25, 'age no month'); eq(ageYears({ built: null, builtMonth: 3 }, now), null, 'no year'); ok('age counts whole years from the build month');
eq(ageBand({ built: 2015, builtMonth: 1 }, now), 'under15', 'u15'); eq(ageBand({ built: 2005, builtMonth: 1 }, now), 'over20', '21'); eq(ageBand({ built: 2006, builtMonth: 12 }, now), '15to20', '20 exactly');
eq(ageBand({ built: null }, now), 'unknown', 'unknown'); ok('age bands: under 15, 15 to 20, over 20, not known');
eq(builtText({ built: 1994, builtMonth: 1 }), 'Jan 1994', 'jan'); eq(builtText({ built: 1994, builtMonth: null }), '1994', 'year'); eq(builtText({ built: null }), null, 'none'); ok('built text');
eq(hasFloorIssue({ conditionNote: 'Floor (plank) repair' }), true, 'floor'); eq(hasFloorIssue({ conditionNote: null }), false, 'none'); ok('floor note is found');
eq(onWatch('noYear', box({ grade: 'B' }), null, true), true, 'graded, no year'); eq(onWatch('noYear', box({}), null, true), false, 'ungraded box not flagged');
eq(onWatch('idle', box({}), 120, true), true, 'idle'); eq(onWatch('idle', box({}), 120, false), false, 'not empty'); eq(onWatch('idle', box({}), 30, true), false, 'recent');
eq(onWatch('badNo', box({ containerNo: 'XXXU1516961' }), null, true), true, 'bad check digit'); eq(onWatch('badNo', box({}), null, true), false, 'good number'); ok('needs-a-look rules');
eq(gradeCounts([{ grade: 'A' }, { grade: 'B' }, { grade: 'B' }, { grade: null }]), { A: 1, B: 2, C: 0, none: 1 }, 'grade counts'); ok('grade counts');
eq(ageCounts([{ built: 2020 }, { built: 1990 }, { built: null }], now), { under15: 1, '15to20': 0, over20: 1, unknown: 1 }, 'age counts'); ok('age counts');
const years = builtByYear([{ grade: 'A', built: 2000 }, { grade: 'C', built: 2002 }, { grade: null, built: null }]);
eq(years.map((y) => y.year), [2000, 2001, 2002], 'year gaps filled'); eq(years[2].byGrade.C, 1, 'C in 2002'); ok('build years fill the gaps and split by grade');
eq(averageAge([{ built: 2000, builtMonth: 1 }, { built: 2010, builtMonth: 1 }, { built: null }], now), 21, 'average'); eq(averageAge([], now), null, 'empty'); ok('average age skips boxes with no year');
eq(ringOf([{ color: 'red', n: 0 }]).includes('red'), false, 'zero part left out'); eq(typeof ringOf([{ color: 'red', n: 1 }, { color: 'blue', n: 1 }]), 'string', 'ring'); ok('rings');
console.log(`kinetic health: ${n} passed`);
