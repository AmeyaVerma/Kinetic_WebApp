// Our signature on a Kinetic House BL, put on by an Admin's approval instead of a PIN (S1 to S5).
//
// This function cannot read what a PDF says. So it never signs a file sent in by staff: it asks the database, as the person
// who calls, for that person's OWN approval of exactly this BL, still unchanged (kl_bl_sign_check, SQL 3720). The signed file goes
// into the private bucket `bl-signed`, which no browser session can read, and its place is written together with the line in the
// audit trail (_kl_bl_sign_keep, server only). It is not sent back here: the signed file is handed out by signed_copy, once the
// BL is issued and nothing holds it (kl_bl_signed_take). Answers are in plain words, because the screen shows them.

import { PDFDocument } from 'https://esm.sh/pdf-lib@1.17.1'

export const BUCKET = 'bl-signed'
export const MAX_PDF_BYTES = 10 * 1024 * 1024
export const MAX_PAGES = 60
/** Two PDFs as base64, and a little around them. */
export const MAX_BODY_BYTES = Math.ceil((2 * MAX_PDF_BYTES * 4) / 3) + 4096

// deno-lint-ignore no-explicit-any
type Client = any
export interface Mark { place: string; bytes: Uint8Array }
export interface Answer { status: number; body: Record<string, unknown> }
export interface Deps { /** the caller's own session */ asUser: Client; /** the service role */ admin: Client; userId: string }

const no = (status: number, error: string): Answer => ({ status, body: { error } })

/**
 * Embeds the artwork into the page content of the first `limit` pages -- not an annotation and not a form field, so the image
 * cannot be selected and lifted out of the finished PDF.
 */
export async function putMarks(pdf: PDFDocument, marks: Mark[], placement: Record<string, { x: number; y: number; width: number; height: number }>, limit: number): Promise<void> {
  const pages = pdf.getPages()
  for (const m of marks) {
    const img = await pdf.embedPng(m.bytes)
    const p = placement[m.place] ?? { x: 0, y: 0, width: 100, height: 50 }
    for (let i = 0; i < limit; i++) pages[i].drawImage(img, { x: p.x, y: p.y, width: p.width, height: p.height })
  }
}

/** Without identifying metadata, so the output carries no producer trail. */
export function finish(pdf: PDFDocument): Promise<Uint8Array> {
  pdf.setProducer('')
  pdf.setCreator('')
  return pdf.save({ useObjectStreams: false })
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function fromBase64(v: unknown): Uint8Array | null {
  if (typeof v !== 'string' || !v || v.length > Math.ceil(MAX_PDF_BYTES / 3) * 4) return null
  try {
    const bin = atob(v), out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** The database's refusal, as it says it; anything else is not shown word for word. */
function refused(e: { code?: string; message?: string }, otherwise: string): Answer {
  if (e.code === 'PGRST202' || /could not find the function/i.test(e.message ?? '')) return no(409, 'Our signature does not go on by itself yet. Use More, Signing.')
  if (e.code === '42501') return no(403, e.message ?? otherwise)
  if (e.code === '23001' || e.code === 'P0002' || e.code === '23514') return no(409, e.message ?? otherwise)
  return no(500, otherwise)
}

const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

interface Sheet { plain: string; signed: Uint8Array }
/** One PDF signed on its front sheets. Every BL that carries our signature ends with the backside page, so the last page is never one of them. */
async function signSheets(sent: unknown, front: number, marks: Mark[], placement: Record<string, { x: number; y: number; width: number; height: number }>): Promise<Sheet | string> {
  const bytes = fromBase64(sent)
  if (!bytes) return 'The BL that was sent is empty or too large.'
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') return 'What was sent is not a PDF.'
  let pdf: PDFDocument, pages: number
  try {
    pdf = await PDFDocument.load(bytes)
    pages = pdf.getPageCount()
  } catch {
    return 'What was sent is not a PDF.'
  }
  if (pages > MAX_PAGES) return 'The BL that was sent has too many pages.'
  if (pages !== front + 1) return 'The pages of the BL that was sent do not add up.'
  await putMarks(pdf, marks, placement, front)
  return { plain: await sha256(bytes), signed: await finish(pdf) }
}

/** { blId, signoffId, pdf, scanPdf (an Original only), frontSheets } */
export async function signApproved(d: Deps, body: Record<string, unknown>): Promise<Answer> {
  const { blId, signoffId } = body, front = Number(body.frontSheets)
  if (!isId(blId) || !isId(signoffId)) return no(400, 'The BL or its approval is missing.')
  if (!Number.isInteger(front) || front < 1 || front > MAX_PAGES) return no(400, 'The number of front sheets is missing.')

  const { data: ask, error: askErr } = await d.asUser.rpc('kl_bl_sign_check', { p_bl: blId, p_signoff: signoffId })
  if (askErr) return refused(askErr, 'The approval could not be checked just now.')
  const { state, tenant, type } = ask as { state: string; tenant: string; type: string }
  if (state === 'on') return { status: 200, body: { state: 'on' } }

  const { data: set } = await d.admin.from('company_settings').select('asset_placement, signature_path, signature_grey_path, stamp_path, stamp_grey_path').eq('tenant_id', tenant).maybeSingle()
  if (!set) return no(500, 'The company settings could not be read just now.')
  const original = type === 'Original'
  if (!set.signature_path || (original && !set.signature_grey_path)) {
    return no(409, `The picture of our signature${set.signature_path ? ' in grey, for the scan copy,' : ''} is not uploaded. Upload it in Company settings.`)
  }
  const art = async (sig: string, stamp: string | null): Promise<Mark[] | null> => {
    const out: Mark[] = []
    for (const [place, path] of [['signature', sig], ['stamp', stamp]] as const) {
      if (!path) continue
      const { data: file, error } = await d.admin.storage.from('company-assets').download(path)
      if (error || !file) return null
      out.push({ place, bytes: new Uint8Array(await file.arrayBuffer()) })
    }
    return out
  }
  const colour = await art(set.signature_path, set.stamp_path), grey = original ? await art(set.signature_grey_path, set.stamp_grey_path) : []
  if (!colour || !grey) return no(500, 'The picture of our signature could not be read just now.')

  const placement = set.asset_placement ?? {}
  const one = await signSheets(body.pdf, front, colour, placement)
  if (typeof one === 'string') return no(400, one)
  const scan = original ? await signSheets(body.scanPdf, front, grey, placement) : null
  if (typeof scan === 'string') return no(400, scan)

  const dir = `${tenant}/${blId}/`, name = crypto.randomUUID()
  const path = `${dir}${name}.pdf`, scanPath = scan ? `${dir}${name}_scan.pdf` : null
  const store = d.admin.storage.from(BUCKET), made: string[] = []
  // what is not written down in the audit trail is taken away again; without its place in the database nobody is given it either
  const drop = async () => { if (made.length) await store.remove(made).catch(() => null) }
  for (const [p, b] of [[path, one.signed], [scanPath, scan?.signed]] as const) {
    if (!p || !b) continue
    const { error } = await store.upload(p, new Blob([b as BlobPart], { type: 'application/pdf' }), { contentType: 'application/pdf', upsert: false })
    if (error) { await drop(); return no(500, 'The signed BL could not be kept just now.') }
    made.push(p)
  }
  const { data: kept, error: keepErr } = await d.admin.rpc('_kl_bl_sign_keep', {
    p_bl: blId, p_signoff: signoffId, p_user: d.userId,
    p_file: { path, sha256: await sha256(one.signed), plain: one.plain, front_sheets: front, ...(scan ? { scan_path: scanPath, scan_sha256: await sha256(scan.signed), scan_plain: scan.plain } : {}) },
  })
  if (keepErr || kept !== 'kept') await drop()
  if (keepErr) return refused(keepErr, 'Our signature could not be written in the audit trail, so it was not put on.')
  return { status: 200, body: { state: 'on' } }
}

/** { blId, scan } -> the signed file, for a person who may see the BL's documents, once it may go out. */
export async function signedCopy(d: Deps, body: Record<string, unknown>): Promise<Answer & { file?: Uint8Array }> {
  if (!isId(body.blId)) return no(400, 'The BL is missing.')
  const { data, error } = await d.asUser.rpc('kl_bl_signed_take', { p_bl: body.blId, p_scan: body.scan === true })
  if (error) return refused(error, 'The signed BL could not be opened just now.')
  const { path, sha256: want } = data as { path: string; sha256: string }
  const { data: file, error: readErr } = await d.admin.storage.from(BUCKET).download(path)
  if (readErr || !file) return no(500, 'The signed BL could not be opened just now.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if ((await sha256(bytes)) !== want) return no(500, 'The signed BL that is kept is not the one that was signed, so it is not given out. Tell an Admin.')
  return { status: 200, body: {}, file: bytes }
}
