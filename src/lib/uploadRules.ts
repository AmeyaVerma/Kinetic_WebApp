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
  if (anyType) return null
  const typeOk = ALLOWED_TYPES.has(file.type)
  const extOk = !!file.name && ALLOWED_EXT.test(file.name)
  if (!typeOk && !extOk) return 'Only PDF, JPG, PNG, DOCX or XLSX files can be uploaded.'
  return null
}

/** Shipping lines and Customs send container lists as .IGM, .JSON (CSN) and plain text: a Fedrex job order may keep those next to the BL (Sandesh, Dec 2026). No other place in the app. */
export const isCfsEdiUpload = (url: string) => /\/object\/cfs-files\/[^?]*\.(igm|json|edi|txt|csv|xls|xml|dat|csn)(\?|$)/i.test(url)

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
