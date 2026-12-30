// The picture goes on the one spot the certificate leaves for it, in its own shape, and the spot goes away. Made-up picture, no network, no database.
//   node tests/kinetic/certificate-signed.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { PDFDocument, PDFName, PDFString } from 'pdf-lib'
// inside the repo, so that pdf-lib is found; not under node_modules, where Node reads no TypeScript
const dir = mkdtempSync('tests/kinetic/.cert-'), F = 'supabase/functions/sign-document/'
let n = 0; const ok = (c, what) => { assert.ok(c, what); n++ }
try {
  for (const f of ['approval', 'certificate']) writeFileSync(`${dir}/${f}.ts`, readFileSync(`${F}${f}.ts`, 'utf8').replace('https://esm.sh/pdf-lib@1.17.1', 'pdf-lib').replace(', type PDFPage', ''))
  const { SPOT, stampCertificate, signCertificate } = await import(`${process.cwd()}/${dir}/certificate.ts`)
  ok(readFileSync('src/lib/pdf/templates/FreightCertDocument.tsx', 'utf8').includes(`'${SPOT}'`), 'the certificate and the server name the same spot')
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1 } return ~c >>> 0 }
  const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(b)); return Buffer.concat([l, b, c]) }
  const png = (w, h) => { const i = Buffer.alloc(13); i.writeUInt32BE(w, 0); i.writeUInt32BE(h, 4); i[8] = 8; i[9] = 2; return new Uint8Array(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', i), part('IDAT', deflateSync(Buffer.alloc((w * 3 + 1) * h))), part('IEND', Buffer.alloc(0))])) }
  const pdf = async (...links) => { const d = await PDFDocument.create(), p = d.addPage([595, 842]); p.node.set(PDFName.of('Annots'), d.context.obj(links.map((u) => d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [400, 100, 500, 200], A: { S: 'URI', URI: PDFString.of(u) } })))); return d.save() }
  const links = async (b) => (await PDFDocument.load(b)).getPages()[0].node.Annots()?.size() ?? 0

  const one = await stampCertificate(await pdf('https://example.com', SPOT), [png(20, 40)])
  ok(typeof one !== 'string', 'signed'); ok(await links(one) === 1, 'the spot went, another link stays')
  ok((await PDFDocument.load(one)).getPages()[0].node.Resources().toString().includes('/XObject'), 'the picture is on the page')
  for (const [what, l] of [['no spot', []], ['two spots', [SPOT, SPOT]], ['another link', ['https://example.com']]]) ok(/no place for the signature/.test(await stampCertificate(await pdf(...l), [png(2, 2)])), `${what}: refused`)
  ok(/could not be read/.test(await stampCertificate(new Uint8Array(9), [])), 'not a PDF: refused')

  const run = async (o = {}) => {
    const was = await pdf(SPOT), log = { up: [], kept: 0, was }, set = { signature_path: 'co/s.png', stamp_path: null, ...o.set }
    const admin = { rpc: async () => { log.kept++; return { error: o.keep ?? null } }, from: () => ({ select: () => ({ eq: (_c, t) => ({ maybeSingle: async () => { log.tenant = t; return { data: set } } }) }) }),
      storage: { from: (b) => ({ download: async (p) => (o.lost === b ? { error: 1 } : { data: new Blob([b === 'company-assets' ? png(3, 3) : was]), p }), upload: async (p, d) => { log.up.push([b, p, d.size]); return { error: o.up ?? null } } }) } }
    return { ...(await signCertificate({ asUser: { rpc: async () => (o.no ? { error: o.no } : { data: { state: o.state ?? 'missing', tenant: 'co', bucket: 'ff-doc-files' } }) }, admin, userId: 'me' }, { path: 'a/b.pdf', ...o.body })), log }
  }
  let r = await run(); ok(r.status === 200 && r.body.state === 'on' && r.log.up.length === 1 && r.log.kept === 1 && r.log.tenant === 'co', 'signed, put back and written down')
  ok(r.log.up[0][0] === 'ff-doc-files' && r.log.up[0][1] === 'a/b.pdf', 'in the same place'); ok(JSON.stringify(r.body) === '{"state":"on"}', 'no picture and no file in the answer')
  r = await run({ state: 'on' }); ok(r.status === 200 && !r.log.up.length, 'a second ask changes nothing')
  r = await run({ no: { code: '42501', message: 'not yours' } }); ok(r.status === 403 && r.body.error === 'not yours' && !r.log.up.length, 'the database says no')
  r = await run({ set: { signature_path: null } }); ok(r.status === 409 && /Company settings/.test(r.body.error) && !r.log.up.length, 'no picture yet: said')
  r = await run({ lost: 'company-assets' }); ok(r.status === 500 && !r.log.up.length, 'picture not readable: nothing changed')
  r = await run({ keep: { code: 'x' } }); ok(r.status === 409 && r.log.up.length === 2 && r.log.up[1][2] === r.log.was.length, 'not written down: the unsigned file goes back')
  r = await run({ body: { path: '' } }); ok(r.status === 400, 'no path')
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log(`certificate signature: ${n} checks passed`)
