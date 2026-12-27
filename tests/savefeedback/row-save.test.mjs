// kr/019: a refused background save says which field and why, and never writes over a colleague's change.   node tests/savefeedback/row-save.test.mjs
import { build } from 'rolldown'
const out = await build({ input: 'src/lib/rowSave.ts', write: false, output: { format: 'esm' } })
const { saveRow, fieldsOf, stillShown } = await import('data:text/javascript;base64,' + Buffer.from(out.output[0].code).toString('base64'))
let failed = 0, n = 0
const is = (what, ok, got) => { if (!ok) failed++; console.log(`${ok ? 'ok' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}`}`) }
/** One booking in a pretend database; `bump`: another save lands between the read and the write that many times. */
function desk(row, o = {}) {
  const d = { row: { ...row }, version: 5, writes: 0, bump: 0, ...o }, key = `t${++n}`
  d.save = (patch, was, more = {}) => saveRow({
    row: key, patch, was: (c) => was[c], ...more,
    read: async () => (d.offline ? { now: null, error: { message: 'TypeError: Failed to fetch' } } : { error: null, now: d.gone ? null : { version: d.version, seen: (c) => d.row[c] } }),
    write: async (v) => {
      if (d.bump) { d.bump--; d.version++; Object.assign(d.row, d.other) }
      if (d.refuse) return { version: null, error: d.refuse }
      if (v !== d.version || d.locked) return { version: null, error: null }
      d.writes++; Object.assign(d.row, patch, d.trigger?.(patch)); return { version: ++d.version, error: null }
    },
  })
  return d
}
let d = desk({ pol: 'INNSA' }), r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA' })
is('a plain save is written', r.ok && d.row.pol === 'INMUN' && !r.readAgain, r)
d = desk({ pol: 'INIXY' }); r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA' })
is('a colleague changed the same field: theirs stays, both values told', !r.ok && d.row.pol === 'INIXY' && /now INIXY, you typed INMUN/.test(r.text) && r.readAgain, r)
d = desk({ pol: 'INNSA', eta: '2026-12-30' }); r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA', eta: '2026-12-01' })
is('a colleague changed another field: both are kept', r.ok && d.row.eta === '2026-12-30', r)
d = desk({ pol: 'INNSA' }, { bump: 1, other: { eta: 'x' } }); r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA' })
is('another save lands in between: read again, then written', r.ok && d.row.pol === 'INMUN' && d.row.eta === 'x', r)
d = desk({ pol: 'INNSA' }, { bump: 1, other: { pol: 'INIXY' } }); r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA' })
is('the same field lands in between: theirs stays', !r.ok && d.row.pol === 'INIXY', r)
d = desk({ pol: 'INNSA' }, { locked: true }); r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA' }); is('no row written is not a save', !r.ok && /may not have access/.test(r.text), r)
d = desk({ pol: 'INNSA' }, { offline: true }); r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA' }); is('no connection is said in plain words', !r.ok && /internet/.test(r.text), r)
d = desk({ pol: 'INNSA' }, { refuse: { message: 'This booking is closed', code: 'P0001' } }); r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA' }); is('the reason of the database is told', !r.ok && /booking is closed/.test(r.text), r)
d = desk({ a: 1, b: 1 }); { const two = await Promise.all([d.save({ a: 2 }, { a: 1 }), d.save({ a: 3 }, { a: 2 })]); is('two quick edits of one field go one after the other', two.every((x) => x.ok) && d.row.a === 3, two) }
d = desk({ name: 'x' }, { trigger: (p) => ({ name: p.name.toUpperCase() }) }); { await d.save({ name: 'acme' }, { name: 'x' }); r = await d.save({ name: 'beta' }, { name: 'acme' }); is('the database wrote it in capitals: the next edit is not a clash', r.ok, r) }
d = desk({ a: 1 }, { refuse: { message: 'no' } }); { const p = d.save({ a: 2 }, { a: 1 }); const q = d.save({ a: 3 }, { a: 2 }); const x = await p; d.refuse = null; const y = await q; is('first refused, second fine: not blamed on a colleague, read again after the last', !x.ok && !x.readAgain && y.ok && y.readAgain && d.row.a === 3, [x, y]) }
d = desk({ boxes: [{ no: 'A', type: null, seal: '1' }] }); r = await d.save({ boxes: [{ no: 'B' }] }, { boxes: [{ seal: '1', no: 'A' }] }); is('the same container table in another order is no clash', r.ok, r)
d = desk({ boxes: [{ no: 'C' }] }); r = await d.save({ boxes: [{ no: 'B' }] }, { boxes: [{ no: 'A' }] }); is('a clash in a table shows no raw data', !r.ok && !/[{[]/.test(r.text), r)
d = desk({ pol: 'INIXY' }); r = await d.save({ pol: 'INMUN' }, { pol: 'INNSA' }, { check: false }); is('a change an Admin approved is written', r.ok, r)
is('fields are named', fieldsOf({ pol_etd: 1, workflow_status: 1, x_a: 1, x_b: 1, z: undefined }) === 'ETD, Workflow status, X a and 1 more', fieldsOf({ pol_etd: 1, workflow_status: 1, x_a: 1, x_b: 1 }))
is('a newer value typed over the refused one stays', stillShown({ a: 2, b: 5 }, (c) => ({ a: 3, b: 5 })[c]).join() === 'b')
process.exit(failed ? 1 : 0)
