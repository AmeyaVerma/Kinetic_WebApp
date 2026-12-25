// Docs missing on the Kinetic NVOCC side (change 10, SQL 1750). Bundled by tests/kinetic/run.mjs.
import { readFileSync } from 'node:fs';
import { docsMissingTarget, docsTabHref } from '../../src/lib/docsMissingTarget.ts';

const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
let n = 0; const ok = (label) => { n++; console.log('ok ', label); };

// which check a proforma reads
eq(docsMissingTarget({ ffId: 'f1', bookingId: null, kinetic: false }), { kind: 'ff', id: 'f1' }, 'rks freight job');
eq(docsMissingTarget({ ffId: 'f1', bookingId: 'b1', kinetic: true }), { kind: 'ff', id: 'f1' }, 'freight job wins at Kinetic');
ok('a freight job always reads the freight job check, on every company');
eq(docsMissingTarget({ ffId: null, bookingId: 'b1', kinetic: true }), { kind: 'kl', id: 'b1' }, 'kinetic nvocc');
ok('a Kinetic NVOCC proforma reads the NVOCC booking check');
eq(docsMissingTarget({ ffId: null, bookingId: 'b1', kinetic: false }), null, 'booking elsewhere');
eq(docsMissingTarget({ ffId: null, bookingId: null, kinetic: true }), null, 'nothing');
ok('an invoice on a booking anywhere but Kinetic, or with no booking, reads nothing (as before)');

// Open Documents
eq(docsTabHref({ kind: 'ff', id: 'f1' }), '/freight/f1?tab=documents', 'ff link');
eq(docsTabHref({ kind: 'kl', id: 'b1' }), '/nvocc/b1?tab=documents', 'nvocc link');
eq(docsTabHref(null), null, 'no link');
ok('Open Documents goes to the freight job or the NVOCC booking Documents tab');

// the SQL answers for every paper Settings can tick (1530's keys), so no ticked key is always "missing" on NVOCC
const keys = [...readFileSync('supabase/migrations/1530_docs_missing_before_tax_invoice.sql', 'utf8')
  .matchAll(/^\s+\('([A-Z_]+)', '[^']+', (?:true|false), (?:true|false)\)/gm)].map((m) => m[1]);
const sql = readFileSync('supabase/migrations/1750_kl_docs_missing_nvocc.sql', 'utf8');
if (keys.length < 10) throw new Error(`read only ${keys.length} keys from 1530`);
const gaps = keys.filter((k) => !sql.includes(`when '${k}' then`));
eq(gaps, [], 'keys without an NVOCC rule');
ok(`1750 has an NVOCC rule for each of the ${keys.length} papers Settings offers`);

// the default lists are 1530's (one list per company and booking type, shared with freight jobs)
eq(/_docs_required_items\(b\.tenant_id, v_type\)/.test(sql), true, 'reads the company list');
eq(/raise exception 'Missing: %\. The proforma stays as it is; the Tax Invoice can be created once these are in\.'/.test(sql), true, 'same message');
ok('NVOCC reads the same company list and refuses with the same Missing message');

console.log(`docs missing (Kinetic NVOCC): ${n} checks passed`);
