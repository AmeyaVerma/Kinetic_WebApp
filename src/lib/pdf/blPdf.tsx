import { pdf } from '@react-pdf/renderer'
import { supabase } from '../supabaseClient'
import type { BlSnapshot, KlBacksideFile } from './blSnapshot'
import { printsBackside } from './strings/bl'
import { BlDocument } from './templates/BlFrontSheet'
import klBacksideUrl from './kinetic/blform/kl-bl-backside.pdf?url'

/**
 * The backside of the Kinetic BL is Siddharth's own PDF (26 Dec: "use only the one i sent pls do not change it at any cost").
 * It is never drawn again: its page is copied into the BL as it is, and only when the file is byte for byte the one he sent.
 * No other page can be put in its place (SQL 3636). A BL that was issued while that was possible keeps the page it was issued with, checked by that file's own fingerprint.
 */
export const KL_BACKSIDE_SHA256 = '2017bb58f4cce844112f1ae88bf7045725f46515c31566616e3d0ff29f384bb5'

const loaded = new Map<string, Promise<ArrayBuffer>>()

export async function sha256Of(bytes: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function fetchBackside(own?: KlBacksideFile): Promise<ArrayBuffer> {
  const failed = 'Could not load the BL backside, so the BL was not made. Check the connection and try again.'
  let bytes: ArrayBuffer | undefined
  if (own) bytes = await (await supabase.storage.from('company-assets').download(own.path)).data?.arrayBuffer()
  else {
    const res = await fetch(klBacksideUrl).catch(() => null)
    if (res?.ok) bytes = await res.arrayBuffer()
  }
  if (!bytes || (await sha256Of(bytes)) !== (own?.sha256 ?? KL_BACKSIDE_SHA256)) throw new Error(failed)
  return bytes
}

/** The backside file, read once. A failed read is tried again the next time. */
export function klBacksideBytes(own?: KlBacksideFile): Promise<ArrayBuffer> {
  const key = own?.sha256 ?? KL_BACKSIDE_SHA256
  const had = loaded.get(key)
  if (had) return had
  const made = fetchBackside(own).catch((e) => {
    loaded.delete(key)
    throw e
  })
  loaded.set(key, made)
  return made
}

export async function klBacksideBlob(own?: KlBacksideFile): Promise<Blob> {
  return new Blob([await klBacksideBytes(own)], { type: 'application/pdf' })
}

/** Puts the backside page after the last page of a finished PDF. */
export async function appendPage(front: ArrayBuffer, back: ArrayBuffer): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib')
  const doc = await PDFDocument.load(front)
  const [page] = await doc.copyPages(await PDFDocument.load(back), [0])
  doc.addPage(page)
  return doc.save()
}

/** The complete BL as a file. Every BL that is printed, issued, signed or shown is made here. */
export async function blPdfBlob(snapshot: BlSnapshot, backsideSrc?: string): Promise<Blob> {
  const front = await pdf(<BlDocument snapshot={snapshot} backsideSrc={backsideSrc} />).toBlob()
  if (!snapshot.kl || !printsBackside(snapshot.blType)) return front
  const whole = await appendPage(await front.arrayBuffer(), await klBacksideBytes(snapshot.backside))
  return new Blob([whole as BlobPart], { type: 'application/pdf' })
}
