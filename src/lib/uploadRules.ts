/**
 * One rule for every file the app sends to storage (REQ-037): at most 15 MB, and
 * only PDF, JPG, PNG, DOCX or XLSX. It runs inside the Supabase client's fetch (see
 * supabaseClient.ts), so every upload slot in the app is covered at once, the
 * generated PDFs included, and a slot added later cannot forget it. The same
 * limits should also be set on the storage buckets themselves in the Supabase
 * dashboard, which is the check a direct API call meets.
 */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024

const ALLOWED_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
])
const ALLOWED_EXT = /\.(pdf|jpe?g|png|xlsx|docx)$/i

/** What is wrong with this file, or null when it may be uploaded. */
export function uploadProblem(file: Blob & { name?: string }, anyType = false): string | null {
  if (file.size > MAX_UPLOAD_BYTES) {
    return `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 15 MB.`
  }
  if (file.size === 0) return 'This file is empty.'
  if (anyType) return null
  const typeOk = ALLOWED_TYPES.has(file.type)
  const extOk = !!file.name && ALLOWED_EXT.test(file.name)
  if (!typeOk && !extOk) return 'Only PDF, JPG, PNG, DOCX or XLSX files can be uploaded.'
  return null
}

/** The first bytes a file of this kind starts with; a renamed photo (JPG, PNG, WEBP, HEIC) is still a photo, and a Word or Excel file with a password starts like the older ones. */
const STARTS: { is: RegExp; say: string; ok: (b: Uint8Array, text: string) => boolean }[] = (() => {
  const at = (b: Uint8Array, ...x: number[]) => x.every((v, i) => b[i] === v)
  const pic = (b: Uint8Array, t: string) => at(b, 0xff, 0xd8) || at(b, 0x89, 0x50, 0x4e, 0x47) || t.startsWith('RIFF') || t.slice(4, 8) === 'ftyp', pdf = (t: string) => t.includes('%PDF')
  return [
    { is: /pdf$/i, say: 'a PDF', ok: (b, t) => pdf(t) || pic(b, t) },
    { is: /(jpe?g|png)$/i, say: 'a picture', ok: (b, t) => pic(b, t) || pdf(t) },
    { is: /(docx|document)$/i, say: 'a Word file', ok: (b) => at(b, 0x50, 0x4b) || at(b, 0xd0, 0xcf) },
    { is: /(xlsx|sheet)$/i, say: 'an Excel file', ok: (b) => at(b, 0x50, 0x4b) || at(b, 0xd0, 0xcf) },
  ]
})()
/** A file that is not what its name or type says (a text file named .pdf), in words; null when it is fine. */
export async function fakeProblem(file: Blob & { name?: string }): Promise<string | null> {
  const kind = STARTS.find((s) => s.is.test(file.type)) ?? STARTS.find((s) => s.is.test(file.name ?? ''))
  if (!kind || !file.size) return null
  const b = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  return kind.ok(b, String.fromCharCode(...b)) ? null : `This is not ${kind.say} that can be opened. Save it again and try once more.`
}
/** The same for the files a storage request carries. */
export async function fakeBodyProblem(body: unknown): Promise<string | null> {
  for (const v of body instanceof FormData ? [...body.values()] : [body]) if (v instanceof Blob) { const p = await fakeProblem(v); if (p) return p }
  return null
}

/** Shipping lines and Customs send container lists as .IGM, .JSON (CSN) and plain text: a Fedrex job order may keep those next to the BL (Sandesh, Dec 2026). No other place in the app. */
export const isCfsEdiUpload = (url: string) => /\/object\/cfs-files\/[^?]*\.(igm|json|edi|txt|csv|xls|xml|dat|csn)(\?|$)/i.test(url)

/** A customer's ledger at the year end (kr/110) often comes from Tally as .xls or .csv. Only that store. */
export const isLedgerUpload = (url: string) => /\/object\/year-ledgers\/[^?]*\.(xls|csv)(\?|$)/i.test(url)

/** The first problem among the files a storage request carries, or null. */
export function uploadBodyProblem(body: unknown, anyType = false): string | null {
  if (body instanceof FormData) {
    for (const v of body.values()) {
      if (typeof v !== 'string') {
        const p = uploadProblem(v as File, anyType)
        if (p) return p
      }
    }
    return null
  }
  if (body instanceof Blob) return uploadProblem(body, anyType)
  return null
}
