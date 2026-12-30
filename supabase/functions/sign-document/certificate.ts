// The signature and stamp of the company on a freight certificate (siddharth, 30 Dec 2026; SQL 4065), RKS and Kinetic.
//
// Nothing is sent in but the place of a certificate that was issued. The database says, asked as the caller, whether it is theirs and the latest one
// (cert_sign_start). The file kept there is read, the picture goes on the spot the certificate leaves for it, and it is put back in the same place.
// The spot is a link to SPOT in the PDF, which goes away; without exactly one such spot nothing is signed.

import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, type PDFPage } from 'https://esm.sh/pdf-lib@1.17.1'
import { finish, sha256, type Answer, type Deps } from './approval.ts'

export const SPOT = 'https://sign.invalid/certificate'
const no = (status: number, error: string): Answer => ({ status, body: { error } })

/** Where the picture goes; the link itself is taken out of the page. null: not exactly one. */
export function takeSpot(pdf: PDFDocument): { page: PDFPage; x: number; y: number; width: number; height: number } | null {
  const found: { page: PDFPage; x: number; y: number; width: number; height: number }[] = []
  for (const page of pdf.getPages()) {
    const list = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
    if (!list) continue
    for (let i = list.size() - 1; i >= 0; i--) {
      const a = list.lookupMaybe(i, PDFDict)?.lookupMaybe(PDFName.of('A'), PDFDict)?.lookup(PDFName.of('URI'))
      if (!(a instanceof PDFString || a instanceof PDFHexString) || a.decodeText() !== SPOT) continue
      const r = list.lookup(i, PDFDict).lookup(PDFName.of('Rect'), PDFArray), [x1, y1, x2, y2] = [0, 1, 2, 3].map((n) => r.lookup(n, PDFNumber).asNumber())
      found.push({ page, x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) })
      list.remove(i)
    }
  }
  return found.length === 1 ? found[0] : null
}

/** The pictures inside the spot, each in its own shape, in the middle. */
export async function stampCertificate(bytes: Uint8Array, pictures: Uint8Array[]): Promise<Uint8Array | string> {
  let pdf: PDFDocument
  try { pdf = await PDFDocument.load(bytes) } catch { return 'The certificate could not be read.' }
  const at = takeSpot(pdf)
  if (!at) return 'This certificate has no place for the signature. Re-issue it.'
  for (const b of pictures) {
    const img = await pdf.embedPng(b), k = Math.min(at.width / img.width, at.height / img.height), w = img.width * k, h = img.height * k
    at.page.drawImage(img, { x: at.x + (at.width - w) / 2, y: at.y + (at.height - h) / 2, width: w, height: h })
  }
  return finish(pdf)
}

/** { path } */
export async function signCertificate(d: Deps, body: Record<string, unknown>): Promise<Answer> {
  const path = body.path
  if (typeof path !== 'string' || !path || path.length > 500) return no(400, 'The certificate is missing.')
  const { data: ask, error } = await d.asUser.rpc('cert_sign_start', { p_path: path })
  if (error) return no(error.code === '42501' ? 403 : error.code === 'P0002' ? 409 : 500, ['42501', 'P0002'].includes(error.code) ? error.message : 'The certificate could not be checked just now.')
  const { state, tenant, bucket } = ask as { state: string; tenant: string; bucket: string }
  if (state === 'on') return { status: 200, body: { state: 'on' } }

  const { data: set } = await d.admin.from('company_settings').select('signature_path, stamp_path').eq('tenant_id', tenant).maybeSingle()
  if (!set) return no(500, 'The company settings could not be read just now.')
  if (!set.signature_path) return no(409, 'The picture of our signature is not uploaded. An Admin uploads it in Company settings.')
  const get = async (b: string, p: string) => { const { data, error: e } = await d.admin.storage.from(b).download(p); return e || !data ? null : new Uint8Array(await data.arrayBuffer()) }
  const pictures = await Promise.all([set.signature_path, set.stamp_path].filter(Boolean).map((p: string) => get('company-assets', p)))
  if (pictures.some((p) => !p)) return no(500, 'The picture of our signature could not be read just now.')
  const was = await get(bucket, path)
  if (!was) return no(500, 'The certificate could not be opened just now.')
  const signed = await stampCertificate(was, pictures as Uint8Array[])
  if (typeof signed === 'string') return no(409, signed)

  const put = (b: Uint8Array) => d.admin.storage.from(bucket).upload(path, new Blob([b as BlobPart], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: true })
  const { error: upErr } = await put(signed)
  if (upErr) return no(500, 'The signed certificate could not be kept just now.')
  const { error: keepErr } = await d.admin.rpc('_cert_sign_keep', { p_path: path, p_user: d.userId, p_in: await sha256(was), p_out: await sha256(signed) })
  // what is not written down does not stay signed
  if (keepErr) { await put(was); return no(409, 'The signature could not be written in the audit trail, so it was not put on.') }
  return { status: 200, body: { state: 'on' } }
}
