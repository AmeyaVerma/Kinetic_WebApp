import { drawFedrexPdf, type FxAnyDoc } from './pdfDraw'

// Drawing a PDF takes a second or two of hard work; done here, the page stays free to scroll and type (fr/016, F44).
const me = self as unknown as { onmessage: (e: MessageEvent<{ id: number; doc: FxAnyDoc }>) => void; postMessage: (m: unknown) => void }
me.onmessage = (e) => {
  const { id, doc } = e.data
  drawFedrexPdf(doc).then((blob) => me.postMessage({ id, blob }), (x) => me.postMessage({ id, error: x instanceof Error ? x.message : 'failed' }))
}
