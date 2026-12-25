import { useEffect, useRef, useState } from 'react'
import { pdf } from '@react-pdf/renderer'
import type { BlSnapshot } from '../../../lib/pdf/blSnapshot'
import { KlBlDocument, klFrontSheetCount } from '../../../lib/pdf/templates/KlBlDocument'
import { PdfPages } from '../../ui/PdfPages'
import { BlPop } from './parts'

/** The BL as a file, exactly as it is printed. */
export const blPdf = (s: BlSnapshot): Promise<Blob> => pdf(<KlBlDocument snapshot={s} />).toBlob()

type PdfDoc = { getPage: (n: number) => Promise<{ getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown; canvas: HTMLCanvasElement }) => { promise: Promise<void> } }>; destroy?: () => Promise<void> }

/** The front sheets drawn out of sight. */
async function draw(blob: Blob, sheets: number): Promise<HTMLCanvasElement[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const doc = (await pdfjs.getDocument({ data: await blob.arrayBuffer() }).promise) as unknown as PdfDoc
  const out: HTMLCanvasElement[] = []
  for (let n = 1; n <= sheets; n++) {
    const page = await doc.getPage(n), base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: 1500 / base.width })
    const c = document.createElement('canvas'); c.width = Math.round(viewport.width); c.height = Math.round(viewport.height)
    const ctx = c.getContext('2d'); if (!ctx) break
    await page.render({ canvasContext: ctx, viewport, canvas: c }).promise
    out.push(c)
  }
  void doc.destroy?.()
  return out
}

/**
 * The real BL, drawn again a moment after the last key. The new page is made out of sight and put in the place of the old one when it is
 * ready, so nothing flickers; only the newest text is ever shown.
 */
export function BlPreview({ snapshot, label, bare }: { snapshot: BlSnapshot | null; label: string; bare?: boolean }) {
  const [blob, setBlob] = useState<Blob | null>(null), [pages, setPages] = useState(0), [failed, setFailed] = useState(false), [zoom, setZoom] = useState(1), [big, setBig] = useState(false)
  const box = useRef<HTMLDivElement>(null), turn = useRef(0)
  const key = snapshot ? JSON.stringify(snapshot) : ''
  useEffect(() => {
    if (!key) return
    const mine = ++turn.current, first = !box.current?.childElementCount
    const t = window.setTimeout(() => { void (async () => {
      try {
        const s = JSON.parse(key) as BlSnapshot, b = await blPdf(s)
        if (mine !== turn.current) return
        const made = await draw(b, klFrontSheetCount(s))
        if (mine !== turn.current || !box.current) return
        made.forEach((c, i) => { c.setAttribute('role', 'img'); c.setAttribute('aria-label', `The BL as it will print, sheet ${i + 1} of ${made.length}`); c.style.width = '100%'; if (i) c.style.marginTop = '10px' })
        box.current.replaceChildren(...made)
        setBlob(b); setPages(made.length); setFailed(false)
      } catch { if (mine === turn.current) setFailed(true) }
    })() }, first ? 0 : 450)
    return () => window.clearTimeout(t)
  }, [key])
  useEffect(() => () => { turn.current++ }, [])
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {!bare && <h2 className="text-[15px] font-semibold text-text">What will print</h2>}
        <p className="flex items-center gap-4 text-[13px] text-text-muted"><span>{label}</span>
          <button type="button" className="blm-link" aria-label={zoom === 1 ? 'Zoom in' : 'Fit the whole width'} onClick={() => setZoom(zoom === 1 ? 1.75 : 1)}>{zoom === 1 ? 'Zoom in' : 'Fit'}</button>
          {!bare && <button type="button" className="blm-link" disabled={!blob} onClick={() => setBig(true)}>Open big</button>}</p>
      </div>
      <div className="blm-paper" tabIndex={0} role="region" aria-label="The BL as it will print" data-testid="bl-preview" data-pages={pages}>
        {!pages && !failed && <div className="shimmer w-full" style={{ aspectRatio: '1 / 1.414' }} role="status"><span className="sr-only">Drawing the BL</span></div>}
        <div ref={box} style={{ width: `${zoom * 100}%` }} />
      </div>
      {failed && <p role="alert" className="mt-2 text-[13px] text-danger">The page could not be drawn just now. What you type is still saved.</p>}
      <BlPop open={big} onClose={() => setBig(false)} wide title="What will print"><PdfPages blob={blob} name="the BL" className="h-[70vh]" /></BlPop>
    </div>
  )
}
