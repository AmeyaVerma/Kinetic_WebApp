// NVOCC mail templates (CRO, arrival notice, DO): defaults, placeholders and free days till (Part 7). Bundled by tests/kinetic/run.mjs.
import { KL_MAIL_DEFAULTS, klMailTemplatesFrom, fillKlMail, klFreeDaysTill, klContainerCount, klMailGaps } from '../../src/lib/klMailTemplates.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

const t = klMailTemplatesFrom(null);
eq(t.cro.subject, KL_MAIL_DEFAULTS.cro.subject, 'default cro'); eq(Object.keys(t), ['cro', 'arrival', 'do'], 'three kinds'); ok('nothing saved gives the three standard templates');
const saved = klMailTemplatesFrom({ do: { to: 'cha@x.in', cc: '', subject: 'DO {HBL}', body: '  ' } });
eq(saved.do.to, 'cha@x.in', 'saved to'); eq(saved.do.subject, 'DO {HBL}', 'saved subject'); eq(saved.do.body, KL_MAIL_DEFAULTS.do.body, 'blank body falls back'); ok('a saved template is used, a blank part takes the standard text');

eq(klFreeDaysTill('2026-12-01', 14), '2026-12-14', '14 days'); eq(klFreeDaysTill('2026-12-31', 1), '2026-12-31', 'one day'); eq(klFreeDaysTill(null, 14), null, 'no start'); eq(klFreeDaysTill('2026-12-01', 0), null, 'no days');
ok('free days till counts the start day');

const f = { bookingNo: 'KLNVO2627000063', hbl: 'KLMTD2627000010', line: 'MSC', vessel: 'MSC ANNA', voyage: '123W', eta: '2026-12-20', pol: 'Gemlik', pod: 'Nhava Sheva',
  boxes: [{ no: 'KLLU1234565', type: '40HC' }, { no: 'KLLU7654321', type: '40HC' }, { no: 'KLLU1111111', type: '20GP' }], freeDaysTill: '2027-01-02', depot: 'Speedy', croNo: null, senderName: 'Siddi' };
eq(klContainerCount(f), '2 x 40HC + 1 x 20GP', 'count'); eq(klContainerCount({ boxes: [], bookedQty: 3, bookedType: '20GP' }), '3 x 20GP', 'booked'); ok('container count from boxes, else the booked count');
eq(fillKlMail('{booking no} {HBL} {ETA} {free days till}', f), 'KLNVO2627000063 KLMTD2627000010 20.12.2026 02.01.2027', 'fill'); eq(fillKlMail('{containers}', f), 'KLLU1234565 (40HC)\nKLLU7654321 (40HC)\nKLLU1111111 (20GP)', 'boxes');
eq(fillKlMail('{free days till}', { ...f, freeDaysTill: '7 free days from gate out' }), '7 free days from gate out', 'export text kept'); ok('placeholders are filled from the booking');
eq(klMailGaps(KL_MAIL_DEFAULTS.cro, f), ['{CRO no}'], 'gap'); ok('a placeholder with no value on the booking is named');
eq(fillKlMail('HBL no: {HBL}\nMBL no: {MBL}\nLine: {line} {MBL}', f), 'HBL no: KLMTD2627000010\nLine: MSC ', 'no MBL'); eq(JSON.stringify(KL_MAIL_DEFAULTS).includes('MBL'), false, 'defaults'); ok('a customer mail never carries the Master BL number, also from an old saved template');
console.log(`kinetic mail: ${n} passed`);
