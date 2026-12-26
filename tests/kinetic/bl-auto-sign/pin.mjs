// The PIN path of sign-document, for RKS, Fedrex and Kinetic: prints every answer, so that two versions of the function can be compared (diff of two runs).
// Same surroundings as api.mjs, on a fresh copy each time. Signed PDFs are compared as pictures (pdftoppm), because a PDF carries the time it was made.
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { token } from './gateway.mjs'
const { GW, DB, OUT } = process.env
const T = { rks: '1aca8f16-a17c-4a99-96a9-a67302d0a430', fedrex: '20a3e5df-6695-4991-9d50-5f7cadbd57f8', kinetic: '346b813c-572d-487a-ba55-e800f04753fd' }
const SID = '594349ec-eea9-40e1-82c9-3cf75ec36ac2', CHI = '0137b53c-1264-43df-82ca-938a564fc977', FDX = '382a6c3e-8622-4176-918b-1bd65edb3c9b'
const sql = (q) => execFileSync('psql', ['-h', '/var/run/postgresql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB, '-c', q]).toString().trim()
const pages = (b64) => { const d = mkdtempSync(join(OUT, 'p')); writeFileSync(join(d, 'a.pdf'), Buffer.from(b64, 'base64')); execFileSync('pdftoppm', ['-r', '60', join(d, 'a.pdf'), join(d, 'p')]); return readdirSync(d).filter((f) => /ppm$/.test(f)).sort().map((f) => crypto.createHash('sha256').update(readFileSync(join(d, f))).digest('hex').slice(0, 16)).join(' ') }
const call = async (who, what, body, company) => {
  const h = { 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${token({ sub: who, role: 'authenticated' })}` } : {}), ...(company ? { 'x-sd-company': company } : {}) }
  const r = await fetch(`${GW}/functions/v1/sign-document`, { method: 'POST', headers: h, body: typeof body === 'string' ? body : JSON.stringify(body) }), t = await r.text(); let d; try { d = JSON.parse(t) } catch { d = t }
  console.log(what, r.status, d?.pdf ? `pages ${pages(d.pdf)}` : JSON.stringify(d).replace(/\d{4}-\d\d-\d\dT[\d:.+Z-]+/g, '<time>'))
}
const doc = await PDFDocument.create(); for (let i = 0; i < 3; i++) doc.addPage([595, 842]).drawText(`Sample sheet ${i + 1}`, { x: 60, y: 760 }); const pdf = Buffer.from(await doc.save()).toString('base64')
sql(`insert into bookings (tenant_id, booking_ref, module, direction) select id, 'PINTEST' || left(id::text, 4), 'nvocc', 'Export' from tenants where id <> '${T.kinetic}' on conflict do nothing`)
await call(null, 'no login', { action: 'sign' }); await call(CHI, 'staff', { action: 'sign' }); await call(CHI, 'staff, no body', ''); await call(CHI, 'staff, a long body', { action: 'sign', pdf: 'A'.repeat(9000) }); await call(CHI, 'staff, pin_status', { action: 'pin_status' })
await call(SID, 'not JSON', '{oops'); await call(SID, 'no body', ''); await call(SID, 'null', 'null'); await call(SID, 'unknown action', { action: 'x' }); await call(SID, 'no action', {})
for (const [co, tenant] of Object.entries(T)) {
  // at home in another company than the open one, as people are: alike in both would hide a signature taken from the home company
  sql(`update profiles set active_tenant_id = '${tenant}', tenant_id = '${co === 'kinetic' ? T.rks : T.kinetic}' where id = '${SID}'; delete from signing_pins`)
  const booking = co === 'kinetic' ? sql(`select id from bookings where booking_ref = 'KLNVO2627000064'`) : sql(`select id from bookings where tenant_id = '${tenant}' and booking_ref like 'PINTEST%' limit 1`)
  const s = (what, o = {}) => call(SID, `${co}: ${what}`, { action: 'sign', option: 'signed', pin: '482913', pdf, scan: false, frontSheets: 2, blNumber: 'KLSOHJEA000000', bookingId: booking, ...o })
  await call(SID, `${co}: status`, { action: 'pin_status' }); await s('no PIN set'); await call(SID, `${co}: short PIN`, { action: 'set_pin', pin: '1' }); await call(SID, `${co}: set PIN`, { action: 'set_pin', pin: '482913' }); await call(SID, `${co}: status`, { action: 'pin_status' })
  await call(SID, `${co}: change without the current one`, { action: 'set_pin', pin: '5555' }); await s('wrong PIN', { pin: '0000' }); await s('no booking', { bookingId: null }); await s('not issued or not allowed')
  if (co === 'kinetic') { sql(`update bls set bl_type = 'Surrender', current_fields = jsonb_build_object('bl_edits', jsonb_build_object('shippedOnBoard', (now() at time zone 'Asia/Kolkata')::date)) where bl_number = 'KLSOHJEA000000'`); sql(`set session_replication_role = replica; update bls set status = 'Issued', issued_at = now() where bl_number = 'KLSOHJEA000000'`) }
  await s('signed'); await s('signed, grey', { scan: true }); await s('surrender', { option: 'surrender' }); await s('surrender, grey', { option: 'surrender', scan: true }); await s('all pages', { frontSheets: 0 }); await s('more sheets than pages', { frontSheets: 9 }); await s('no document', { pdf: '' }); await s('odd option', { option: 'x' })
  sql(`update company_settings set surrender_stamp_path = null where tenant_id = '${tenant}'`); await s('no surrender stamp', { option: 'surrender' }); sql(`update company_settings set signature_path = null where tenant_id = '${tenant}'`); await s('no artwork'); await s('no artwork, surrender', { option: 'surrender' })
  for (let i = 0; i < 6; i++) await s(`wrong ${i + 1}`, { pin: '0000' })
  await call(SID, `${co}: locked, change PIN`, { action: 'set_pin', pin: '1234', currentPin: '482913' }); await call(SID, `${co}: locked, status`, { action: 'pin_status' })
}
await call(FDX, 'a Fedrex Admin on a Kinetic booking', { action: 'sign', option: 'signed', pin: '1', pdf, bookingId: sql(`select id from bookings where booking_ref = 'KLNVO2627000064'`) })
console.log(sql(`select string_agg((select portal_code from tenants where id = tenant_id) || ' ' || action || ' ' || (new_data - 'booking_id')::text, E'\\n' order by changed_at, id) from audit_log where action like 'SIGNING%' or action = 'BL_SIGNED'`))
