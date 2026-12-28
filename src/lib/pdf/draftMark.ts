export const DRAFT_MARK = 'DRAFT, NOT APPROVED'

/** The same PDF with DRAFT, NOT APPROVED across every page, so a page that is passed on is never taken for the approved invoice. */
export async function stampDraft(blob: Blob): Promise<Blob> {
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.load(await blob.arrayBuffer())
  const font = await doc.embedFont(StandardFonts.HelveticaBold)
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize()
    const turn = Math.atan2(height, width), size = (Math.hypot(width, height) * 0.62) / font.widthOfTextAtSize(DRAFT_MARK, 1), long = font.widthOfTextAtSize(DRAFT_MARK, size)
    page.drawText(DRAFT_MARK, {
      x: width / 2 - (Math.cos(turn) * long) / 2 + (Math.sin(turn) * size) / 3, y: height / 2 - (Math.sin(turn) * long) / 2 - (Math.cos(turn) * size) / 3,
      size, font, color: rgb(0.75, 0.1, 0.1), opacity: 0.16, rotate: degrees((turn * 180) / Math.PI),
    })
  }
  return new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' })
}
