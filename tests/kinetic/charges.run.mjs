// The rate lines the store holds for Invoicing (useDataStore): a removed line leaves, also the last one of its booking; a line that is not saved yet stays. And the salary page keeps to the month that is open.
//   node tests/kinetic/charges.run.mjs
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
const here = path.dirname(fileURLToPath(import.meta.url)), file = (n) => path.join(here, n)
const fake = file('_charges.fake.mjs'), out = file('_charges.bundle.mjs')
globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} }
let failed = 0
const eq = (what, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) return console.log('ok ', what); failed++; console.log('FAIL', what, 'got', got, 'wanted', want) }
const db = globalThis.__db = { rows: [], n: 0, gate: null, refuse: null, bookings: 0 }
try {
  writeFileSync(fake, `const db = globalThis.__db
const q = (t) => { let kind = 'read', arg, id; const run = async () => {
  if (t === 'booking_charge_lines') { const seen = structuredClone(db.rows), g = db.gate; if (g) await g; return { data: seen, error: null } }
  if (t === 'bookings' && kind === 'insert') return { data: { id: 'db-new' + ++db.bookings }, error: null }
  if (t !== 'booking_charges') return { data: [], error: null }
  if (db.refuse) return { data: null, error: { message: db.refuse } }
  if (kind === 'insert') { const made = arg.map((r) => ({ ...r, id: 'row' + ++db.n })); db.rows.push(...made); if (db.late) await db.late; return { data: made.map((r) => ({ id: r.id })), error: null } }
  if (db.slow) await db.slow
  const had = db.rows.filter((r) => r.id === id); db.rows = db.rows.filter((r) => r.id !== id); return { data: had.map((r) => ({ id: r.id })), error: null }
}
const o = new Proxy({}, { get: (_, k) => (k === 'then' ? (a, b) => run().then(a, b) : (...x) => { if (k === 'insert') { kind = k; arg = [x[0]].flat() } if (k === 'delete') kind = k; if (k === 'eq' && x[0] === 'id') id = x[1]; return o }) }); return o }
export const supabase = { from: q, rpc: async (f, p) => (f === 'allocate_booking_ref' ? { data: 'KLTEST' + (db.bookings + 1), error: null } : f === 'hide_record' ? (db.rows = db.rows.filter((r) => r.id !== p.p_id), { data: null, error: null }) : { data: null, error: null }),
  auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), getSession: async () => ({ data: { session: null } }) }, channel: () => ({ on() { return this }, subscribe() { return this } }) }
export const AUTH_STORAGE_KEY = 'x', SHARED_SESSION = false, supabaseUrl = '', supabaseConfigured = true
export default supabase`)
  const b = await rolldown({ input: file('../../src/store/useDataStore.ts'), platform: 'node', logLevel: 'silent', transform: { define: { 'import.meta.env': '{}' } }, plugins: [{ name: 'fake', resolveId: (id) => (/lib\/supabaseClient$|\/supabaseClient$/.test(id) ? fake : null) }] })
  await b.write({ file: out, format: 'esm', codeSplitting: false })
  const { useDataStore } = await import(pathToFileURL(out).href), st = () => useDataStore.getState()
  const tick = () => new Promise((r) => setTimeout(r, 5)), errors = console.error; console.error = () => {}
  const names = (id) => st().charges.filter((c) => c.bookingId === id).map((c) => c.chargeName)
  const line = (id, name) => ({ bookingId: id, chargeCodeId: 'x', chargeName: name, type: 'sell', amount: 1, currency: 'USD', vendorId: null })
  const row = (id, booking, name) => ({ id, booking_id: booking, charge_code_id: 'x', charge_name: name, type: 'sell', amount: 1, currency: 'USD', vendor_id: null })
  useDataStore.setState({ bookings: [{ id: 'A', bookingRef: 'A', dbId: 'db-a' }, { id: 'B', bookingRef: 'B', dbId: 'db-b' }, { id: 'S', bookingRef: 'S' }], charges: [{ ...line('S', 'seeded'), id: 's1' }] })

  db.rows = [row('a1', 'db-a', 'last one'), row('b1', 'db-b', 'freight'), row('b2', 'db-b', 'terminal')]
  await st().fetchCharges(); eq('the lines of both bookings', [names('A'), names('B')], [['last one'], ['freight', 'terminal']])
  db.rows = [row('b1', 'db-b', 'freight')]
  await st().fetchCharges(); eq('the last line of a booking was removed: gone here too, without a reload', names('A'), [])
  eq('one of two removed: the other stays', names('B'), ['freight']); eq('a seeded booking keeps its line', names('S'), ['seeded'])
  // not saved yet, and saved while the read ran
  let open; db.gate = new Promise((r) => { open = r }); const reading = st().fetchCharges(); await tick()
  st().addCharge(line('A', 'just added')); await tick(); open(); await reading; db.gate = null
  eq('saved while an older read ran: stays', names('A'), ['just added'])
  let land; db.late = new Promise((r) => { land = r }); st().addCharge(line('B', 'on its way')); await tick(); await st().fetchCharges(); land(); db.late = null; await tick()
  eq('the read brought it before its own answer came: once, not twice', names('B'), ['freight', 'on its way'])
  // two reads, the older one answers last
  db.gate = new Promise((r) => { open = r }); const old = st().fetchCharges(); await tick(); db.gate = null
  db.rows = db.rows.filter((r) => r.booking_id !== 'db-a'); await st().fetchCharges(); open(); await old
  eq('an older answer that comes last changes nothing', names('A'), [])
  // removed from Invoicing
  const b1 = st().charges.find((c) => c.chargeName === 'freight')
  db.rows = db.rows.filter((r) => r.id !== 'b1')
  eq('nothing was deleted: said, not counted as removed', await st().removeCharge(b1.id), 'Reload and try again.'); eq('and the line is shown until the next read', names('B').includes('freight'), true)
  await st().fetchCharges(); eq('which takes it off', names('B'), ['on its way'])
  eq('really deleted', [await st().removeCharge(st().charges.find((c) => c.bookingId === 'B').id), names('B'), db.rows.length], [null, [], 0])
  // removed while a read is still running: the read holds the line from before, and must not bring it back
  const held = async (during) => { let go; db.gate = new Promise((r) => { go = r }); const reading = st().fetchCharges(); await tick(); db.gate = null; const said = await during(); go(); await reading; return said }
  db.rows = [row('c1', 'db-a', 'taken off'), row('c2', 'db-a', 'stays')]; await st().fetchCharges()
  eq('removed while a read runs: gone in the database', [await held(() => st().removeCharge('c1')), db.rows.map((r) => r.id)], [null, ['c2']])
  eq('and it does not come back with that read', names('A'), ['stays'])
  db.refuse = 'Not allowed.'; eq('refused while a read runs: said', await held(() => st().removeCharge('c2')), 'Not allowed.'); db.refuse = null
  eq('and the line stands there once', names('A'), ['stays'])
  let free; db.slow = new Promise((r) => { free = r }); const off = st().removeCharge('c2'); await tick(); await st().fetchCharges(); eq('a read that answers before the removal does: not shown meanwhile', names('A'), []); free(); db.slow = null; await off
  await st().fetchCharges(); eq('gone', names('A'), [])
  db.rows = [row('c1', 'db-a', 'put back')]; await st().fetchCharges(); eq('put back later under the same id: the next read shows it', names('A'), ['put back'])
  db.rows = []; await st().fetchCharges()
  // refused: not shown as if it were there
  db.refuse = 'Not allowed.'; st().addCharge(line('B', 'refused')); await tick(); db.refuse = null
  eq('a line that was not saved is taken off', names('B'), [])
  // a new booking with its first lines, and a costing an Admin approves: the lines get their ids, so the next read does not double them, and removing the last one works
  const ref = await st().createBooking({}, [{ ...line('', 'one') }, { ...line('', 'two') }], { isAdmin: true }); await tick()
  await st().fetchCharges(); eq('a new booking: its lines once', names(ref).sort(), ['one', 'two'])
  db.rows = []; await st().fetchCharges(); eq('and gone once removed', names(ref), [])
  const src = readFileSync(file('../../src/store/useDataStore.ts'), 'utf8')
  eq('every line is saved the one way that keeps its id', src.split(".from('booking_charges')").length - 1, 1)
  console.error = errors
  // Salary: an action that ends after the month was changed must not bring the old month back
  const pay = readFileSync(file('../../src/components/admin/RksPeopleSalary.tsx'), 'utf8')
  const guard = pay.indexOf('if (month !== shownMonth.current) return'), count = pay.indexOf('const n = ++seq.current')
  eq('a reload for a month that is not open any more stops before it counts as the newest read', guard > 0 && guard < count && pay.includes('shownMonth.current = month'), true)
} finally { for (const f of [fake, out]) rmSync(f, { force: true }) }
process.exit(failed ? 1 : 0)
