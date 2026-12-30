import { loadInvoiceFonts } from '../pdf/templates/InvoiceDocument'
import { rksPdfBlob, type RksDoc } from '../pdf/templates/RksDocument'
import { rksReceiptBlob, type RksReceipt } from '../pdf/templates/RksReceiptDocument'
import { fxPaperBlob, type FxPaper } from '../pdf/templates/FxPaperDocument'
import { fxLetterBlob, type FxLetter } from '../pdf/templates/FxLetterDocument'

export type FxAnyDoc = RksDoc | { receipt: RksReceipt } | { paper: FxPaper } | { letter: FxLetter }

/** Draws one Fedrex document as a PDF, Inter when the fonts are deployed. Runs in the background worker and, when that is not to be had, on the page. */
export async function drawFedrexPdf(d: FxAnyDoc): Promise<Blob> {
  const fonts = await loadInvoiceFonts()
  if ('receipt' in d) return rksReceiptBlob(d.receipt, fonts)
  if ('paper' in d) return fxPaperBlob(d.paper, fonts)
  if ('letter' in d) return fxLetterBlob(d.letter, fonts)
  return rksPdfBlob(d, fonts)
}
