// Our signature on an approved Kinetic House BL, through the API as real people: the real sign-document function (Deno), PostgREST and the storage
// rules on a COPY of the database, by gateway.mjs. Artwork is a made-up sample. It writes to that copy.
//   GW (gateway address), DB (the copy), FILES (its files), JWT_SECRET. Run: node tests/kinetic/bl-auto-sign/api.mjs
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'
import { PDFDocument, PDFName } from 'pdf-lib'
import { rolldown } from 'rolldown'
import { token } from './gateway.mjs'

const { GW, DB, FILES } = process.env
const KIN = '346b813c-572d-487a-ba55-e800f04753fd', RKS = '1aca8f16-a17c-4a99-96a9-a67302d0a430', FDX = '20a3e5df-6695-4991-9d50-5f7cadbd57f8'
const ID = { chitra: '0137b53c-1264-43df-82ca-938a564fc977', sudarshan: 'be7d3715-3883-4584-82d2-323e96d64cc8', dhananjay: '8b16fab2-7df4-442e-adf7-4275c75bc2cd', siddharth: '594349ec-eea9-40e1-82c9-3cf75ec36ac2', capt: '2aee237f-6dc4-4a4a-8fc6-4d77839cd579', seema: '75e73303-a118-4169-a636-e74549d5e03e', fedrexAdmin: '382a6c3e-8622-4176-918b-1bd65edb3c9b' }
const sql = (q) => execFileSync('psql', ['-h', '/var/run/postgresql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB, '-c', q]).toString().trim()
ID.portal = sql(`select p.id from profiles p join portal_accounts a on a.user_id = p.id where a.tenant_id = '${KIN}' and a.kind = 'customer' and p.status = 'Active' limit 1`)
ID.portalAgent = sql(`select p.id from profiles p join portal_accounts a on a.user_id = p.id where a.tenant_id = '${KIN}' and a.kind = 'agent' and p.status = 'Active' limit 1`) || undefined
ID.suspended = sql(`select id from profiles where role = 'admin' and status = 'Suspended' and tenant_id = '${KIN}' limit 1`)
let n = 0, bad = 0
const ok = (c, what) => { n++; if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', what) }
const head = (who) => ({ 'content-type': 'application/json', ...(who ? { authorization: `Bearer ${token({ sub: ID[who], role: 'authenticated', session_id: ID[who], aal: 'aal2' })}` } : {}) })
const rest = async (who, path, method = 'GET', body) => { const r = await fetch(`${GW}/rest/v1/${path}`, { method, headers: { ...head(who), prefer: 'return=representation' }, body: body && JSON.stringify(body) }); const t = await r.text(); return { s: r.status, d: t ? JSON.parse(t) : null } }
const rpc = (who, fn, args) => rest(who, `rpc/${fn}`, 'POST', args)
const fnRaw = async (who, body) => { const r = await fetch(`${GW}/functions/v1/sign-document`, { method: 'POST', headers: head(who), body: typeof body === 'string' ? body : JSON.stringify(body) }); const t = await r.text(); let d; try { d = JSON.parse(t) } catch { d = { error: t } } return { s: r.status, d } }
const pdf = async (pages = 2, note = '') => { const p = await PDFDocument.create(); for (let i = 0; i < pages; i++) p.addPage([595, 842]).drawText(`Sample ${note} sheet ${i + 1}`, { x: 60, y: 760, size: 18 }); return Buffer.from(await p.save()).toString('base64') }
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const imagesOn = async (b64) => (await PDFDocument.load(Buffer.from(b64, 'base64'))).getPages().map((p) => p.node.Resources()?.toString().includes('/Image') ?? false)
const kept = () => { try { return readdirSync(`${FILES}/bl-signed`, { recursive: true }).filter((f) => /pdf$/.test(f)) } catch { return [] } }

const BK = sql(`select id from bookings where booking_ref = 'KLNVO2627000064'`), bl = (i) => sql(`select id from bls where bl_number = 'KLSOHJEA00000${i}'`)
const A = bl(0), B = bl(1), S = bl(2), E = bl(3), R = bl(4), U = bl(5), M = bl(6)
const today = sql(`select (now() at time zone 'Asia/Kolkata')::date`)
const make = async (id, type) => { const a = await rest('chitra', `bls?id=eq.${id}`, 'PATCH', { bl_type: type }), b = await rpc('chitra', 'kl_bl_save', { p_bl: id, p_base: {}, p_patch: { shippedOnBoard: today } }); if (a.s >= 300 || b.s >= 300) console.log('make', a, b) }
const send = (id) => rpc('chitra', 'kl_bl_send_for_approval', { p_bl: id, p_note: null })
const approve = (who, id) => rest(who, `approvals?entity_type=eq.bl_draft_to_real&entity_id=eq.${id}&status=eq.Pending`, 'PATCH', { status: 'Approved' })
const start = async (who, id) => (await rpc(who, 'kl_bl_sign_start', { p_bl: id })).d
const issue = (who, id) => rest(who, `bls?id=eq.${id}`, 'PATCH', { status: 'Issued', issued_at: new Date().toISOString() })
const sign = async (who, id, signoffId, o = {}) => fnRaw(who, { action: 'sign_approved', blId: id, signoffId, frontSheets: 1, pdf: await pdf(), ...o })
const copy = (who, id, scan = false) => fnRaw(who, { action: 'signed_copy', blId: id, scan })
const PEOPLE = ['chitra', 'sudarshan', 'dhananjay', 'capt', 'seema', 'siddharth', 'portal', ...(ID.portalAgent ? ['portalAgent'] : []), 'suspended', 'fedrexAdmin', null]

// ---------- before any approval
await make(A, 'Original')
for (const w of PEOPLE) { const r = await sign(w, A, crypto.randomUUID(), { scanPdf: await pdf() }); ok(r.s >= 400 && !r.d.pdf && !r.d.state, `${w ?? 'no login'}: an own PDF with a made-up approval is refused (${r.s})`) }
ok((await send(A)).s === 200, 'Chitra sends the BL')
for (const w of ['chitra', 'sudarshan', 'dhananjay', 'portal', null]) { await approve(w, A).catch(() => null); ok(sql(`select status from approvals where entity_id = '${A}' order by requested_at desc limit 1`) === 'Pending', `${w ?? 'no login'} does not approve it`) }
ok((await approve('capt', A)).s === 200, 'Capt. Khurana approves it')
const s1 = (await start('capt', A)).signoff
ok(!!s1, 'and has the approval to sign on')
// ---------- his approval in other hands
for (const w of PEOPLE.filter((x) => x !== 'capt')) { const r = await sign(w, A, s1, { scanPdf: await pdf() }); ok(r.s >= 400, `${w ?? 'no login'}: his approval does not sign for them (${r.s})`) }
ok((await sign('capt', B, s1, { scanPdf: await pdf() })).s === 409, 'his approval on another BL: refused')
ok((await sign('capt', A, crypto.randomUUID(), { scanPdf: await pdf() })).s === 409, 'a made-up approval: refused')
ok((await sign('capt', A, `x' or 1=1`, {})).s === 400, 'something that is no approval at all: refused')
sql(`update profiles set active_tenant_id = '${RKS}' where id = '${ID.capt}'`)
ok((await sign('capt', A, s1, { scanPdf: await pdf() })).s === 409, 'the same Admin while RKS is open: refused')
sql(`update profiles set active_tenant_id = '${KIN}' where id = '${ID.capt}'`)
// ---------- what is sent
const bodies = [['nothing', { pdf: '' }, 400], ['a text file', { pdf: Buffer.from('hello').toString('base64') }, 400], ['a picture', { pdf: readFileSync(`${FILES}/company-assets/${KIN}/sig.png`).toString('base64') }, 400], ['a broken PDF', { pdf: Buffer.from('%PDF-1.7 rubbish').toString('base64') }, 400], ['not base64', { pdf: '%%%%' }, 400],
  ['no scan copy for an Original', {}, 400], ['one page, so the signature would land on the backside', { pdf: await pdf(1), scanPdf: await pdf(1) }, 400], ['more front sheets than there are', { frontSheets: 2, scanPdf: await pdf() }, 400], ['fewer front sheets than there are', { pdf: await pdf(4), scanPdf: await pdf(4), frontSheets: 2 }, 400], ['no number of front sheets', { frontSheets: 'many', scanPdf: await pdf() }, 400],
  ['61 pages', { pdf: await pdf(61), scanPdf: await pdf(61), frontSheets: 60 }, 400], ['11 MB', { pdf: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(11 * 1024 * 1024, 65)]).toString('base64'), scanPdf: await pdf() }, 400], ['30 MB', { pdf: 'A'.repeat(30 * 1024 * 1024) }, 413]]
for (const [what, o, s] of bodies) { const r = await sign('capt', A, s1, o); ok(r.s === s, `${what}: refused (${r.s}) ${r.d.error}`) }
ok(kept().length === 0 && sql(`select count(*) from audit_log where action = 'BL_SIGNED'`) === '0', 'nothing was signed or kept so far')
// ---------- what goes wrong on the server
sql(`create or replace function _t_bad() returns trigger language plpgsql as $$ begin if new.action = 'BL_SIGNED' then raise exception 'down'; end if; return new; end $$; create trigger t_bad before insert on audit_log for each row execute function _t_bad()`)
{ const r = await sign('capt', A, s1, { scanPdf: await pdf() }); ok(r.s === 500 && /audit trail/.test(r.d.error), 'the audit line cannot be written: not signed. ' + r.d.error); ok(kept().length === 0 && sql(`select signed_at is null from kl_bl_signoffs where id = '${s1}'`) === 't', 'and no signed file stays behind') }
sql('drop trigger t_bad on audit_log; drop function _t_bad()')
sql(`update company_settings set signature_path = null where tenant_id = '${KIN}'`)
{ const r = await sign('capt', A, s1, { scanPdf: await pdf() }); ok(r.s === 409 && /not uploaded/.test(r.d.error), 'the artwork is missing: ' + r.d.error) }
sql(`update company_settings set signature_path = tenant_id || '/sig.png' where tenant_id = '${KIN}'`)
ok((await rpc('chitra', 'kl_bl_signatures', { p_booking: BK })).d.bls.find((x) => x.bl_id === A).state === 'missing', 'the approval stands, and the BL says our signature is missing')
// ---------- signed, twice at once
const two = await Promise.all([sign('capt', A, s1, { scanPdf: await pdf(2, 'scan') }), sign('capt', A, s1, { scanPdf: await pdf(2, 'scan') })])
ok(two.every((r) => r.s === 200 && r.d.state === 'on' && !r.d.pdf), 'pressed twice at once: both say it is on, and no file comes back')
ok(kept().length === 2 && sql(`select count(*) from audit_log where action = 'BL_SIGNED' and new_data ->> 'bl_id' = '${A}'`) === '1', 'one signed file with its scan copy, one line in the audit trail')
ok((await sign('capt', A, s1, { scanPdf: await pdf() })).d.state === 'on' && kept().length === 2, 'and again later: nothing new')
// ---------- nobody gets it before the issue
for (const w of PEOPLE) { const r = await copy(w, A); ok(r.s >= 400 && !r.d.pdf, `${w ?? 'no login'}: not before the issue (${r.s})`) }
const PATH = kept().find((f) => !/scan/.test(f)), read = (who, how) => fetch(`${GW}/storage/v1/object/${how}bl-signed/${PATH}`, { headers: head(who) })
for (const w of PEOPLE) {
  const direct = await read(w, ''), auth = await read(w, 'authenticated/'), pub = await read(w, 'public/'), link = await fetch(`${GW}/storage/v1/object/sign/bl-signed/${PATH}`, { method: 'POST', headers: head(w), body: '{"expiresIn":60}' })
  const put = await fetch(`${GW}/storage/v1/object/bl-signed/${PATH}x.pdf`, { method: 'POST', headers: { ...head(w), 'content-type': 'application/pdf' }, body: 'x' }), del = await (await fetch(`${GW}/storage/v1/object/bl-signed`, { method: 'DELETE', headers: head(w), body: JSON.stringify({ prefixes: [PATH] }) })).json()
  ok([direct, auth, pub, link, put].every((r) => r.status >= 400) && !(del.length > 0), `${w ?? 'no login'}: the bucket gives nothing, no link, takes nothing and loses nothing`)
  const t = await rest(w, 'kl_bl_signoffs?select=signed_path,signed_sha256'), k = await rpc(w, '_kl_bl_sign_keep', { p_bl: A, p_signoff: s1, p_user: ID.capt, p_file: {} }), f = await rpc(w, '_kl_bl_sign_facts', { p_bl: A })
  ok([t, k, f].every((r) => r.s >= 400), `${w ?? 'no login'}: neither the approvals' table nor the server's own steps`)
}
ok(kept().length === 2, 'the file is still there')
// ---------- changed after the approval, then issued as approved
await rpc('chitra', 'kl_bl_save', { p_bl: A, p_base: {}, p_patch: { netWeight: '7' } })
ok((await copy('chitra', A)).s === 409 && (await sign('capt', A, s1, { scanPdf: await pdf() })).s === 409, 'changed after the approval: neither given nor signed again on it')
ok((await issue('chitra', A)).s >= 400, 'and Chitra cannot issue it')
await rpc('chitra', 'kl_bl_save', { p_bl: A, p_base: { netWeight: '7' }, p_patch: { netWeight: null } })
ok((await issue('chitra', A)).s === 200, 'put back as approved: Chitra issues it')
for (const [w, s] of [['chitra', 200], ['capt', 200], ['seema', 200], ['siddharth', 200], ['portal', 403], ['suspended', 403], [null, 401]]) { const r = await copy(w, A); ok(r.s === s && !!r.d.pdf === (s === 200), `${w ?? 'no login'}: the signed copy after the issue (${r.s})`) }
for (const w of ['sudarshan', 'dhananjay']) { const r = await copy(w, A), may = (await rpc(w, 'can', { p_key: 'kb.documents.view' })).d; ok((r.s === 200) === may, `${w}: ${may ? 'sees BL documents, so gets it' : 'does not see BL documents, so does not get it'} (${r.s})`) }
{ const r = await copy('fedrexAdmin', A); ok(r.s >= 400, `an Admin of another company: refused (${r.s})`) }
sql(`update profiles set active_tenant_id = '${RKS}' where id = '${ID.siddharth}'`); ok((await copy('siddharth', A)).s === 409, 'with RKS open a Kinetic BL is not given'); sql(`update profiles set active_tenant_id = '${KIN}' where id = '${ID.siddharth}'`)
const got = await copy('chitra', A), scan = await copy('chitra', A, true)
ok(JSON.stringify(await imagesOn(got.d.pdf)) === '[true,false]' && JSON.stringify(await imagesOn(scan.d.pdf)) === '[true,false]', 'the signature is on the front sheet and not on the last page, on both')
{ const [f, p, sf, by] = sql(`select signed_sha256, plain_sha256, scan_signed_sha256, approved_by from kl_bl_signoffs where id = '${s1}'`).split('|'); ok(f === sha(Buffer.from(got.d.pdf, 'base64')) && p.length === 64 && p !== f && sf === sha(Buffer.from(scan.d.pdf, 'base64')) && by === ID.capt, 'what is given has the fingerprint that was kept with his approval') }
ok(+sql(`select count(*) from audit_log where action = 'DOCUMENT_DOWNLOADED' and new_data ->> 'bl_id' = '${A}'`) >= 6 && sql(`select count(distinct actor_id) from audit_log where action = 'DOCUMENT_DOWNLOADED' and new_data ->> 'bl_id' = '${A}'`) >= '4', 'every copy given is logged with who took it')
{ const l = JSON.parse(sql(`select row_to_json(a) from audit_log a where action = 'BL_SIGNED' and new_data ->> 'bl_id' = '${A}'`)); ok(l.actor_id === ID.capt && l.new_data.how === 'by approval' && l.new_data.bl_type === 'Original' && l.new_data.bl_number === 'KLSOHJEA000000' && !!l.new_data.signed_by, 'the signing is logged: who, BL number, type, by approval') }
// ---------- payment, a file that was exchanged
const pass = sql(`select row_to_json(o) from release_overrides o where booking_id = '${BK}' limit 1`); sql(`delete from release_overrides where booking_id = '${BK}'`)
{ const r = await copy('chitra', A); ok(r.s === 409 && !!r.d.error, `not paid and not passed: the file waits. ${r.d.error}`); ok((await copy('siddharth', A)).s === 409, 'for an Admin too') }
sql(`insert into release_overrides select * from json_populate_record(null::release_overrides, '${pass.replaceAll("'", "''")}')`)
{ const f = `${FILES}/bl-signed/${PATH}`, was = readFileSync(f); writeFileSync(f, Buffer.from(await pdf(2, 'exchanged'), 'base64')); const r = await copy('chitra', A); ok(r.s === 500 && /not the one that was signed/.test(r.d.error), 'a file exchanged behind our back is not given out'); writeFileSync(f, was); ok((await copy('chitra', A)).s === 200, 'the right one is') }
// ---------- an Admin issues directly; the other kinds
for (const [id, type, who] of [[B, 'Seaway', 'siddharth'], [S, 'Surrender', 'seema'], [E, 'Express', 'capt']]) {
  await make(id, type); await issue(who, id); const st = await start(who, id), r = await sign(who, id, st.signoff, { pdf: await pdf(4), frontSheets: 3 }), c = await copy('chitra', id)
  ok(r.s === 200 && JSON.stringify(await imagesOn(c.d.pdf)) === '[true,true,true,false]', `${type}: issued by an Admin, signed on all three front sheets, not on the backside`)
  ok((await copy('chitra', id, true)).s === 409, `${type}: has no scan copy`)
}
// ---------- two Admins at once
await make(R, 'Seaway'); await send(R); await Promise.all([approve('capt', R), approve('siddharth', R)])
{ const [a, b] = await Promise.all([start('capt', R), start('siddharth', R)]), before = kept().length
  const r = await Promise.all([sign('capt', R, a.signoff), sign('siddharth', R, b.signoff)])
  ok(r.every((x) => x.s === 200) && kept().length === before + 1 && sql(`select count(*) from audit_log where action = 'BL_SIGNED' and new_data ->> 'bl_id' = '${R}'`) === '1', 'two Admins at once: one signed file, one line') }
// ---------- a Draft, a Master, not approved
await rpc('chitra', 'kl_bl_save', { p_bl: U, p_base: {}, p_patch: { shippedOnBoard: today } })
{ const r = await rpc('siddharth', 'kl_bl_sign_start', { p_bl: U }); ok(r.d?.state === 'off', 'a Draft BL carries nothing') }
{ const r = await rpc('siddharth', 'kl_bl_sign_check', { p_bl: U, p_signoff: s1 }); ok(r.s >= 400, 'nor with another BL\'s approval') }
await make(M, 'Seaway'); sql(`set session_replication_role = replica; update bls set role = 'Master' where id = '${M}'`)
{ const r = await rpc('siddharth', 'kl_bl_sign_start', { p_bl: M }); ok(r.d?.state === 'off', 'a Master BL is not signed by itself') }
// ---------- the audit trail names the file that came in and the file that went out, by approval as with the PIN
{ const [i, o, si, so] = sql(`select new_data ->> 'sha256_in', new_data ->> 'sha256_out', new_data ->> 'scan_sha256_in', new_data ->> 'scan_sha256_out' from audit_log where action = 'BL_SIGNED' and new_data ->> 'signoff' = '${s1}'`).split('|')
  ok([i, o, si, so].join('|') === sql(`select plain_sha256, signed_sha256, scan_plain_sha256, scan_signed_sha256 from kl_bl_signoffs where id = '${s1}'`), 'the audit line of an approval holds all four fingerprints') }
// ---------- the PIN: tries sent at the same moment are all counted (3450), and the lock holds for the right PIN too
sql(`delete from signing_pins where user_id = '${ID.siddharth}'; update profiles set active_tenant_id = '${KIN}', tenant_id = '${KIN}' where id = '${ID.siddharth}'`)
ok((await fnRaw('siddharth', { action: 'set_pin', pin: '482913' })).s === 200, 'an Admin sets a PIN')
const pin = async (p) => fnRaw('siddharth', { action: 'sign', option: 'signed', pin: p, pdf: await pdf(3), frontSheets: 2, blNumber: 'KLSOHJEA000000', bookingId: BK })
{ const many = await Promise.all(Array.from({ length: 12 }, () => pin('0000'))), c = (s) => many.filter((r) => r.s === s).length
  ok(c(401) === 5 && c(429) === 7, `12 wrong PINs at once: 5 are looked at, the others refused (${c(401)} and ${c(429)})`) }
ok((await pin('482913')).s === 429, 'locked: the right PIN is refused too')
sql(`update signing_pins set locked_until = now() - interval '1 minute' where user_id = '${ID.siddharth}'`)
{ const w = await pin('0000'), r = await pin('482913'); ok(w.s === 401 && r.s !== 401 && r.s !== 429, `after the 15 minutes it counts from one again, and the right PIN goes through (${r.s})`)
  ok(sql(`select failed_attempts || ' ' || coalesce(locked_until::text, 'open') from signing_pins where user_id = '${ID.siddharth}'`) === '0 open', 'and sets the count back') }
// ---------- a person at home in one company with another one open: the signature, the rule and the audit line are those of the BL's own company
const png = (w, h) => { // a plain picture of its own width for each company, so the signed page tells whose artwork is on it
  const table = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 }), crc = (b) => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0 }
  const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o }, head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.alloc((w * 3 + 1) * h, 90))), part('IEND', Buffer.alloc(0))])
}
const COS = { kinetic: KIN, rks: RKS, fedrex: FDX }, WIDTH = { kinetic: 21, rks: 31, fedrex: 41 }, SIDD = ID.siddharth
for (const [c, t] of Object.entries(COS)) for (const [f, add] of [['sig', 0], ['sig_grey', 1], ['sur', 2], ['sur_grey', 3]]) writeFileSync(`${FILES}/company-assets/${t}/${f}.png`, png(WIDTH[c] + add, 9))
const widths = async (b64) => { const d = await PDFDocument.load(Buffer.from(b64, 'base64')); return d.context.enumerateIndirectObjects().map(([, o]) => o.dict).filter((x) => x && String(x.get(PDFName.of('Subtype'))) === '/Image' && !/Gray/.test(String(x.get(PDFName.of('ColorSpace'))))).map((x) => +String(x.get(PDFName.of('Width')))).sort().join(' ') }
const at = (who, home, open) => sql(`set session_replication_role = replica; update profiles set tenant_id = '${COS[home]}', active_tenant_id = '${COS[open]}' where id = '${ID[who]}'`)
const role = (who, company, r) => sql(`set session_replication_role = replica; insert into memberships (user_id, tenant_id, role) values ('${ID[who]}', '${COS[company]}', '${r}') on conflict (user_id, tenant_id) do update set role = excluded.role`)
const signedIn = () => sql(`select coalesce(string_agg(t || ' ' || n, ', ' order by t), '') from (select (select portal_code from tenants where id = tenant_id) t, count(*) n from audit_log where action = 'BL_SIGNED' group by 1) x`)
const company = async (who, body, x) => { const r = await fetch(`${GW}/functions/v1/sign-document`, { method: 'POST', headers: { ...head(who), ...(x ? { 'x-sd-company': x } : {}) }, body: JSON.stringify(body) }); return { s: r.status, d: await r.json() } }
/** The site's own call to the function; the client is the real one, with the headers the site gives it. show() opens a company on its own address, or on one without a company name (www, vercel.app, localhost). */
const sitePage = async (who) => {
  const here = import.meta.dirname, f = ['entry', 'client', 'bundle'].map((x) => `${here}/_site.${x}.mjs`), clean = () => f.forEach((x) => rmSync(x, { force: true }))
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} }
  try {
    writeFileSync(f[1], `import { createClient } from '@supabase/supabase-js'\nimport { withCompanyHeader } from '../../../src/lib/portalHost'\nexport const supabase = createClient(${JSON.stringify(GW)}, 'anon', { auth: { persistSession: false }, global: { headers: { Authorization: ${JSON.stringify(head(who).authorization)} }, fetch: (u, i) => fetch(u, withCompanyHeader(String(u), i)) } })\nexport const AUTH_STORAGE_KEY = 'x', SHARED_SESSION = false`)
    writeFileSync(f[0], `export { callSignDocument } from '../../../src/lib/signDocument'\nexport { setTabCompany } from '../../../src/lib/portalHost'\nexport { useAuthStore } from '../../../src/store/useAuthStore'`)
    const b = await rolldown({ input: f[0], platform: 'node', logLevel: 'silent', transform: { define: { 'import.meta.env': '{}' } }, plugins: [{ name: 'client', resolveId: (id) => (/\/supabaseClient$/.test(id) ? f[1] : null) }] })
    await b.write({ file: f[2], format: 'esm', codeSplitting: false })
    const page = await import(pathToFileURL(f[2]).href); const companies = Object.entries(COS).map(([kind, id]) => ({ id, kind, name: kind, role: 'admin' }))
    const show = (co, own) => { page.useAuthStore.setState({ session: { user: { id: ID[who] } }, companies, activeCompanyId: COS[co] }); page.setTabCompany(own ? co : null) }
    return { page, show, clean }
  } catch (e) { clean(); throw e }
}
sql(`insert into bookings (tenant_id, booking_ref, module, direction) select id, 'HOMETEST' || portal_code, 'nvocc', 'Export' from tenants where id <> '${KIN}'`)
sql(`insert into bls (tenant_id, booking_id, role, bl_type, bl_number, status, lifecycle, current_fields) select tenant_id, booking_id, 'House', 'Draft', 'KLSOHJEA00000' || n, 'Draft', 'Draft', '{}' from bls, generate_series(7, 9) n where bl_number = 'KLSOHJEA000000' and not exists (select 1 from bls x where x.bl_number = 'KLSOHJEA00000' || n)`)
const BOOK = { kinetic: BK, rks: sql(`select id from bookings where booking_ref = 'HOMETESTrks'`), fedrex: sql(`select id from bookings where booking_ref = 'HOMETESTfedrex'`) }
const by = async (who, co, o = {}, x) => company(who, { action: 'sign', option: 'signed', pin: '482913', pdf: PDF3, frontSheets: 2, blNumber: 'KLSOHJEA000000', bookingId: BOOK[co], ...o }, x), PDF3 = await pdf(3)
for (const home of Object.keys(COS)) for (const open of Object.keys(COS)) for (const co of Object.keys(COS)) {
  at('siddharth', home, open); const before = signedIn(), r = await by('siddharth', co)
  if (open !== co) ok(r.s === 409 && !r.d.pdf && signedIn() === before, `at home in ${home}, ${open} open, BL of ${co}: refused. ${r.d.error}`)
  else { const w = r.d.pdf && await widths(r.d.pdf), l = sql(`select tenant_id from audit_log where action = 'BL_SIGNED' order by changed_at desc limit 1`); ok(r.s === 200 && w === `${WIDTH[co]}` && l === COS[co], `at home in ${home}, ${open} open: a BL of ${co} gets the signature and the audit line of ${co} (${r.s} ${w})`) }
}
for (const co of Object.keys(COS)) { at('siddharth', co === 'kinetic' ? 'rks' : 'kinetic', co)
  if (co === 'kinetic') { await make(bl(8), 'Surrender'); await issue('siddharth', bl(8)) }
  const n = co === 'kinetic' ? { blNumber: 'KLSOHJEA000008' } : {}, w = WIDTH[co], g = await by('siddharth', co, { ...n, scan: true }), u = await by('siddharth', co, { ...n, option: 'surrender' }), ug = await by('siddharth', co, { ...n, option: 'surrender', scan: true })
  ok(await widths(g.d.pdf) === `${w + 1}` && await widths(u.d.pdf) === `${w} ${w + 2}` && await widths(ug.d.pdf) === `${w + 1} ${w + 3}`, `${co}, at home elsewhere: the scan copy, the surrender stamp and its scan copy are ${co}'s`) }
{ at('siddharth', 'kinetic', 'kinetic'); const a = await by('siddharth', 'rks', {}, 'rks'), b = await by('siddharth', 'kinetic', {}, 'rks'); ok(a.s === 200 && await widths(a.d.pdf) === '31' && b.s === 409, 'the address of RKS (x-sd-company) counts as the open company, whatever is saved') }
const FF = { rks: sql(`select id from ff_shipments where tenant_id = '${RKS}' and booking_type = 'Export' limit 1`), kinetic: sql(`select id from ff_shipments where tenant_id = '${KIN}' limit 1`) }
{ at('siddharth', 'kinetic', 'rks'); const own = { blNumber: 'SAMPLEHBL1' }, a = await by('siddharth', 'rks', { bookingId: FF.rks, ...own }), b = await by('siddharth', 'rks', { bookingId: FF.kinetic, ...own }); ok(a.s === 200 && await widths(a.d.pdf) === '31' && b.s === 409, 'a freight shipment: by its own company too') }
// the number of a booking's own BL with the id of a freight shipment: the rule of that BL must not be got round
sql(`insert into bls (tenant_id, booking_id, role, bl_type, bl_number, status, lifecycle, current_fields) select tenant_id, booking_id, 'House', 'Draft', 'KLSOHJEA000010', 'Draft', 'Draft', '{}' from bls where bl_number = 'KLSOHJEA000000' and not exists (select 1 from bls x where x.bl_number = 'KLSOHJEA000010')`)
{ at('siddharth', 'kinetic', 'kinetic'); const n = { blNumber: 'KLSOHJEA000010' }, before = signedIn(), a = await by('siddharth', 'kinetic', n), b = await by('siddharth', 'kinetic', { ...n, bookingId: FF.kinetic }), c = await by('siddharth', 'kinetic', { blNumber: ' klsohjea000010 ', bookingId: FF.kinetic })
  ok(a.s === 409 && /Issue the BL/.test(a.d.error), `a House BL not issued, with its own booking: ${a.d.error}`); ok([b, c].every((r) => r.s === 409 && /another booking/.test(r.d.error) && !r.d.pdf) && signedIn() === before, `and with a freight shipment: ${b.d.error}`)
  at('siddharth', 'kinetic', 'rks'); const d = await by('siddharth', 'rks', { ...n, bookingId: FF.rks }); ok(d.s === 409 && /another booking/.test(d.d.error), 'also with a shipment of another company') }
// two companies in two windows: the call names the company on screen, and the saved one, which the other window goes by, is not touched
{ const { page, show, clean } = await sitePage('siddharth'), saved = () => sql(`select active_tenant_id from profiles where id = '${SIDD}'`)
  for (const [co, other] of [['rks', 'kinetic'], ['kinetic', 'rks'], ['fedrex', 'kinetic']]) for (const own of [false, true]) {
    const where = `${co} on screen ${own ? 'on its own address' : 'on www, vercel.app or localhost'}, ${other} saved by another window`; at('siddharth', 'kinetic', other); show(co, own)
    const st = await page.callSignDocument({ action: 'pin_status' }); ok(!st.error && st.data.hasPin === true && saved() === COS[other], `${where}: opening Signing works and leaves the saved company alone`)
    const body = { action: 'sign', option: 'signed', pin: '482913', pdf: PDF3, frontSheets: 2, blNumber: 'KLSOHJEA000000', bookingId: BOOK[co] }, plain = await company('siddharth', body), r = await page.callSignDocument(body)
    ok(plain.s === 409 && !r.error && await widths(r.data.pdf) === `${WIDTH[co]}` && saved() === COS[other], `${where}: its BL gets the signature of ${co}; still saved: ${other}`)
    await page.callSignDocument({ action: 'set_pin', pin: '482913', currentPin: '482913' }); ok(sql(`select tenant_id from audit_log where action = 'SIGNING_PIN_SET' order by changed_at desc limit 1`) === COS[co] && saved() === COS[other], `${where}: a new PIN is noted at ${co}`) }
  clean() }
// the browser asks first whether the header may go along, and reads a refusal only when that answer lets it: both from the function itself
{ const f = `${GW}/functions/v1/sign-document`, pre = await fetch(f, { method: 'OPTIONS', headers: { origin: 'https://www.example.com', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type,x-sd-company' } }), takes = (pre.headers.get('access-control-allow-headers') ?? '').split(/, */)
  ok(pre.status === 200 && ['authorization', 'apikey', 'content-type', 'x-client-info', 'x-sd-company'].every((h) => takes.includes(h)) && pre.headers.get('access-control-allow-origin') === '*', 'the preflight takes the company header, from every address')
  at('siddharth', 'kinetic', 'kinetic'); const no = [[null, '{}'], ['chitra', '{"action":"sign"}'], ['siddharth', '{"action":"x"}'], ['siddharth', JSON.stringify({ action: 'sign', option: 'signed', pin: '482913', bookingId: BOOK.rks })], ['siddharth', '{oops']], got = []
  for (const [who, b] of no) { const r = await fetch(f, { method: 'POST', headers: { ...head(who), 'x-sd-company': 'kinetic' }, body: b }); got.push([r.status, r.headers.get('access-control-allow-origin'), !!(await r.json()).error]) }
  ok(JSON.stringify(got) === JSON.stringify([401, 403, 400, 409, 500].map((x) => [x, '*', true])), `and every refusal can be read there (${got.map((x) => x[0]).join(' ')})`)
  const wrong = await company('chitra', { action: 'pin_status' }, 'fedrex'); ok(wrong.s === 403, 'the header of a company the person is no member of opens nothing') }
// the saved company is moved while the request runs (here: the moment the PIN is counted): the unpaid invoice is still looked for at RKS
{ sql(`set session_replication_role = replica; insert into invoices (series, tenant_id, booking_id, type, doc_kind, made_in_erp, status, erp_ref) select 'SAMPLE', '${RKS}', '${BOOK.rks}', 'AR', 'Tax Invoice', true, 'Approved', 'SAMPLE-INV-1'`)
  sql(`create function public._test_move() returns trigger language plpgsql security definer as $f$ begin update public.profiles set active_tenant_id = '${KIN}' where id = new.user_id; return new; end $f$; create trigger _test_move after update on public.signing_pins for each row execute function public._test_move()`)
  const before = signedIn(), got = []; for (const x of [undefined, 'rks']) { at('siddharth', 'kinetic', 'rks'); got.push(await by('siddharth', 'rks', {}, x)) }
  const moved = sql(`select active_tenant_id from profiles where id = '${SIDD}'`) === KIN; sql(`drop trigger _test_move on public.signing_pins; drop function public._test_move()`)
  ok(moved && got.every((r) => r.s === 409 && /not paid/.test(r.d.error) && !r.d.pdf) && signedIn() === before, `another window moves the saved company while the request runs: the unpaid invoice still holds the BL. ${got[0].d.error}`)
  sql(`set session_replication_role = replica; delete from invoices where erp_ref = 'SAMPLE-INV-1' and booking_id = '${BOOK.rks}'`); at('siddharth', 'kinetic', 'rks'); ok((await by('siddharth', 'rks')).s === 200, 'and without it the BL is signed') }
// a freight shipment without a House BL number: the check for another booking's BL has nothing to go by
{ const before = signedIn(), got = []; for (const blNumber of [undefined, null, '', '  ']) got.push(await by('siddharth', 'rks', { bookingId: FF.rks, blNumber })); ok(got.every((r) => r.s === 409 && /no House BL number yet/.test(r.d.error) && !r.d.pdf) && signedIn() === before, `a freight shipment without a number: ${got[0].d.error}`) }
// a stamp but no signature: the signatory box would be empty
{ const set = (a, b) => sql(`update company_settings set signature_path = ${a ? `tenant_id || '/sig.png'` : 'null'}, signature_grey_path = ${b ? `tenant_id || '/sig_grey.png'` : 'null'}, stamp_path = tenant_id || '/sur.png', stamp_grey_path = tenant_id || '/sur_grey.png' where tenant_id = '${RKS}'`), before = signedIn(); at('siddharth', 'kinetic', 'rks')
  set(false, true); const a = await by('siddharth', 'rks', { option: 'surrender' }), a2 = await by('siddharth', 'rks'); set(true, false); const b = await by('siddharth', 'rks', { option: 'surrender', scan: true }), b2 = await by('siddharth', 'rks', { scan: true })
  ok([a, a2].every((r) => r.s === 409 && /signature is not uploaded/.test(r.d.error) && !r.d.pdf) && signedIn() === before, `stamps but no signature: neither surrendered nor signed. ${a.d.error}`)
  ok([b, b2].every((r) => r.s === 409 && /in grey, for the scan copy/.test(r.d.error) && !r.d.pdf) && signedIn() === before, `the scan copy too, when the grey signature is missing. ${b.d.error}`)
  sql(`update company_settings set signature_path = tenant_id || '/sig.png', signature_grey_path = tenant_id || '/sig_grey.png', stamp_path = null, stamp_grey_path = null where tenant_id = '${RKS}'`); ok((await by('siddharth', 'rks', { option: 'surrender' })).s === 200, 'with it the surrender goes through') }
{ const c = [await by('siddharth', 'rks', { bookingId: null }), await by('siddharth', 'rks', { bookingId: crypto.randomUUID() }), await by('siddharth', 'rks', { bookingId: 'x' }), await by('siddharth', 'rks', { bookingId: { id: BOOK.rks } }), await by('siddharth', 'rks', { bookingId: BOOK.kinetic, tenant: RKS, tenant_id: RKS })]; ok(c.map((r) => r.s).join(' ') === '400 409 409 409 409' && c.every((r) => !r.d.pdf), 'no booking, one that does not exist, and a company named in what is sent: refused') }
{ sql(`update company_settings set signature_path = null, stamp_path = null where tenant_id = '${RKS}'`); const r = await by('siddharth', 'rks'); ok(r.s === 409 && /No artwork uploaded/.test(r.d.error), `RKS has no artwork: refused, Kinetic's is not taken. ${r.d.error}`); sql(`update company_settings set signature_path = tenant_id || '/sig.png' where tenant_id = '${RKS}'`) }
// Admin by membership only, and Admin only elsewhere
at('sudarshan', 'kinetic', 'rks'); role('sudarshan', 'rks', 'admin'); role('sudarshan', 'kinetic', 'staff')
ok(sql(`select role from profiles where id = '${ID.sudarshan}'`) === 'staff' && (await company('sudarshan', { action: 'set_pin', pin: '482913' })).s === 200, 'Admin of RKS by membership, staff at home: sets a PIN')
{ const a = await by('sudarshan', 'rks'); ok(a.s === 200 && await widths(a.d.pdf) === '31', 'and signs a BL of RKS'); at('sudarshan', 'kinetic', 'kinetic'); const b = await by('sudarshan', 'kinetic'), c = await company('sudarshan', { action: 'pin_status' }); ok(b.s === 403 && c.s === 403, 'but none of Kinetic, where he is staff') }
at('capt', 'kinetic', 'rks'); role('capt', 'rks', 'staff'); await company('capt', { action: 'set_pin', pin: '482913' })
{ const a = await by('capt', 'rks'), b = await company('capt', { action: 'set_pin', pin: '482913' }), c = await company('capt', { action: 'pin_status' }); ok([a, b, c].every((r) => r.s === 403), 'Admin at home, staff of RKS: neither signs nor sets a PIN with RKS open') }
ok((await by('fedrexAdmin', 'kinetic')).s === 401 || (await by('fedrexAdmin', 'kinetic')).s >= 400, 'an Admin of Fedrex alone: nothing of Kinetic')
// the same by approval (approval.ts)
at('capt', 'rks', 'kinetic'); await make(U, 'Seaway'); await issue('capt', U)
{ const s = (await start('capt', U)).signoff; sql(`update profiles set active_tenant_id = '${RKS}' where id = '${ID.capt}'`); const no = await sign('capt', U, s); sql(`update profiles set active_tenant_id = '${KIN}' where id = '${ID.capt}'`); const yes = await sign('capt', U, s), c = await copy('capt', U)
  ok(no.s >= 400 && yes.s === 200 && await widths(c.d.pdf) === '21' && sql(`select tenant_id from audit_log where action = 'BL_SIGNED' and new_data ->> 'bl_id' = '${U}'`) === KIN, `by approval, at home in RKS: signed with Kinetic open and Kinetic's signature, refused with RKS open (${no.s})`) }
role('sudarshan', 'kinetic', 'admin'); at('sudarshan', 'rks', 'kinetic'); await make(bl(7), 'Express'); await issue('sudarshan', bl(7))
{ const s = (await start('sudarshan', bl(7))).signoff, r = await sign('sudarshan', bl(7), s), c = await copy('sudarshan', bl(7)); ok(r.s === 200 && await widths(c.d.pdf) === '21', 'by approval, Admin of Kinetic by membership only: signed') }
await make(bl(9), 'Seaway'); await issue('sudarshan', bl(9)); { const s = (await start('sudarshan', bl(9))).signoff; role('sudarshan', 'kinetic', 'staff'); role('sudarshan', 'rks', 'admin'); const r = await sign('sudarshan', bl(9), s); ok(r.s === 403, `by approval, Admin only at RKS by then: refused (${r.s})`) }
// ---------- a PIN that cannot be read is not "no PIN yet"
at('siddharth', 'kinetic', 'kinetic'); sql(`update signing_pins set failed_attempts = 0, locked_until = null`)
{ const was = sql(`select pin_hash from signing_pins where user_id = '${SIDD}'`); sql('revoke select on signing_pins from service_role')
  const r = [await company('siddharth', { action: 'set_pin', pin: '1111' }), await by('siddharth', 'kinetic'), await company('siddharth', { action: 'pin_status' })]; sql('grant select on signing_pins to service_role')
  ok(r.every((x) => x.s === 500 && /could not be checked/.test(x.d.error)) && sql(`select pin_hash from signing_pins where user_id = '${SIDD}'`) === was, `the PIN cannot be read: no new one is set, nothing is signed. ${r[0].d.error}`) }
if (sql(`select count(*) from audit_log where action = 'BL_SIGNED' and not (new_data ? 'sha256_in' and new_data ? 'sha256_out')`) !== '0') ok(false, 'every signature has both fingerprints')

console.log(`${n - bad} of ${n} passed`); process.exit(bad ? 1 : 0)
