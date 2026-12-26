// A CRO that stayed at a depot merged into another (3737) is read at the depot it was merged into, so its card and "Allocate boxes" show the containers that moved there.
// loadBookingBoxes with a made-up database.   node tests/kinetic/crodepot.run.mjs
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
const here = path.dirname(fileURLToPath(import.meta.url)), file = (n) => path.join(here, n)
const fake = file('_crodepot.fake.mjs'), entry = file('_crodepot.entry.mjs'), out = file('_crodepot.bundle.mjs')
const cro = (id, version, depot_id, more = {}) => ({ id, booking_id: 'b', cro_no: id, size_group: '20GP', qty: 2, depot_id, version, status: 'Issued', voided_at: null, ...more })
globalThis.__rows = {
  booking_containers: [], containers: [],
  cro_documents: [cro('newest', 4, 'gone'), cro('older', 3, 'keep'), cro('void', 2, 'gone', { voided_at: '2026-12-01' }), cro('plain', 1, 'other'), cro('none', 0, null), cro('unread', 0, 'half')],
  empty_depots: [{ id: 'gone', name: 'YARD GONE', merged_into: 'mid' }, { id: 'mid', name: 'YARD MID', merged_into: 'keep' }, { id: 'keep', name: 'YARD KEEP', merged_into: null }, { id: 'other', name: 'YARD OTHER', merged_into: null },
    { id: 'half', name: 'YARD HALF', merged_into: 'not readable' }],
}
let failed = 0
const eq = (what, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) return console.log('ok ', what); failed++; console.log('FAIL', what, 'got', got, 'wanted', want) }
try {
  writeFileSync(fake, `const q = (rows) => ({ select: () => q(rows), order: () => q(rows), eq: (k, v) => q(rows.filter((r) => r[k] === v)), in: (k, v) => q(rows.filter((r) => v.includes(r[k]))), then: (f, g) => Promise.resolve({ data: rows, error: null }).then(f, g) })
export const supabase = { from: (t) => q(globalThis.__rows[t]) }`)
  writeFileSync(entry, "export { loadBookingBoxes } from '../../src/pages/kinetic/klBookings.ts'\nexport { boxPickerFilter, currentCro } from '../../src/components/kinetic/klBookingRules.ts'")
  const b = await rolldown({ input: entry, platform: 'node', logLevel: 'silent', resolve: { alias: { '../../lib/supabaseClient': fake } } })
  await b.write({ file: out, format: 'esm' })
  const { loadBookingBoxes, boxPickerFilter, currentCro } = await import(pathToFileURL(out).href)
  const { cros } = await loadBookingBoxes('b'), at = (id) => { const c = cros.find((x) => x.id === id); return [c.depotId, c.depotNow, c.depotName] }
  eq('the newest CRO, two merges on: the depot it is now, its own kept', at('newest'), ['gone', 'keep', 'YARD KEEP'])
  eq('a void CRO keeps the name it was issued with', at('void'), ['gone', 'gone', 'YARD GONE'])
  eq('a depot that was not merged', at('plain'), ['other', 'other', 'YARD OTHER'])
  eq('no depot', at('none'), [null, null, null])
  eq('merged into one that cannot be read: its own', at('unread'), ['half', 'half', 'YARD HALF'])
  const box = (containerNo, depotId) => ({ id: containerNo, containerNo, size: '20', type: 'GP', fleetStatus: 'available', depotId, bookingId: null })
  eq('the containers that moved can be allocated', boxPickerFilter([box('A', 'keep'), box('B', 'keep'), box('C', 'other')], { depotId: currentCro(cros).depotNow, sizeGroup: '20GP' }).map((x) => x.containerNo), ['A', 'B'])
} finally { for (const f of [fake, entry, out]) rmSync(f, { force: true }) }
process.exit(failed ? 1 : 0)
