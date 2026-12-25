import { pdf } from '@react-pdf/renderer'
import type { BlSnapshot } from './blSnapshot'
import { printsBackside } from './strings/bl'
import { BlDocument } from './templates/BlFrontSheet'
import klBacksideUrl from './kinetic/blform/kl-bl-backside.pdf?url'

/**
 * The backside of the Kinetic BL is Siddharth's own PDF (26 Dec: "use only the one i sent pls do not change it at any cost").
 * It is never drawn again: its page is copied into the BL as it is, and only when the file is byte for byte the one he sent.
 */
export const KL_BACKSIDE_SHA256 = '2017bb58f4cce844112f1ae88bf7045725f46515c31566616e3d0ff29f384bb5'

let loaded: Promise<ArrayBuffer> | null = null

async function fetchBackside(): Promise<ArrayBuffer> {
  const failed = 'Could not load the BL backside, so the BL was not made. Check the connection and try again.'
  const res = await fetch(klBacksideUrl).catch(() => null)
  if (!res?.ok) throw new Error(failed)
  const bytes = await res.arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if ([...hash].map((b) => b.toString(16).padStart(2, '0')).join('') !== KL_BACKSIDE_SHA256) throw new Error(failed)
  return bytes
}

/** The backside file, read once. A failed read is tried again the next time. */
export function klBacksideBytes(): Promise<ArrayBuffer> {
  loaded ??= fetchBackside().catch((e) => {
    loaded = null
    throw e
  })
  return loaded
}

export async function klBacksideBlob(): Promise<Blob> {
  return new Blob([await klBacksideBytes()], { type: 'application/pdf' })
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
  const whole = await appendPage(await front.arrayBuffer(), await klBacksideBytes())
  return new Blob([whole as BlobPart], { type: 'application/pdf' })
}
