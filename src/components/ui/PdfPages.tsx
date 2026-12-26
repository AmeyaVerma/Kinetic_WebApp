import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, Minus, Plus } from 'lucide-react'
import { Loading } from './Loading'

/**
 * A PDF drawn page by page inside the screen (22 Dec, invoice approvals). A PDF in a frame shows only its first page on an iPhone and does
 * not scroll there, so the pages are drawn here instead: sharp on a phone, all pages one under the other, bigger or smaller with the
 * buttons. "Open" hands the same file to the phone's own PDF viewer.
 */
type Page = { getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number }; canvas?: HTMLCanvasElement }) => { promise: Promise<void>; cancel: () => void } }
type Doc = { numPages: number; getPage: (n: number) => Promise<Page>; destroy?: () => Promise<void> }

async function open(blob: Blob): Promise<Doc> {
  // the "legacy" build also runs on older iPhones
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return (await pdfjs.getDocument({ data: await blob.arrayBuffer(), isEvalSupported: false }).promise) as unknown as Doc
}

const STEPS = [1, 1.5, 2, 3]

export function PdfPages({ blob, name, className = '', lead }: { blob: Blob | null; name: string; className?: string; /** What stands on the left of the bar in place of the page count, e.g. tabs. */ lead?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [doc, setDoc] = useState<Doc | null>(null)
  const [failed, setFailed] = useState(false)
  const [zoom, setZoom] = useState(0)
  const [width, setWidth] = useState(0)
  const [url, setUrl] = useState('')

  useEffect(() => {
    setDoc(null); setFailed(false); setZoom(0)
    if (!blob) { setUrl(''); return }
    let live = true
    let made: Doc | null = null
    const u = URL.createObjectURL(blob)
    setUrl(u)
    open(blob).then((d) => { made = d; if (live) setDoc(d); else void d.destroy?.() }, () => { if (live) setFailed(true) })
    return () => { live = false; URL.revokeObjectURL(u); void made?.destroy?.() }
  }, [blob])

  // the page is as wide as the space it has, up to a comfortable reading width on a laptop
  useEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setWidth(Math.min(el.clientWidth - 16, 860))
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const w = Math.round(width * STEPS[zoom])
  const tool = 'flex h-11 w-11 items-center justify-center rounded-btn text-text hover:bg-accent-tint disabled:opacity-35'
  return (
    <div className={`flex min-h-0 flex-col ${className}`}>
      <div className="flex items-center justify-between gap-2 border-b border-border px-2">
        {lead ?? <p className="min-w-0 truncate pl-2 text-fs-caption text-text-muted">{doc ? `${doc.numPages} page${doc.numPages === 1 ? '' : 's'}` : ''}</p>}
        <div className="flex shrink-0 items-center">
          <button type="button" className={tool} aria-label="Smaller" disabled={!doc || zoom === 0} onClick={() => setZoom((z) => z - 1)}><Minus size={17} /></button>
          <button type="button" className={tool} aria-label="Bigger" disabled={!doc || zoom === STEPS.length - 1} onClick={() => setZoom((z) => z + 1)}><Plus size={17} /></button>
          {url && <a href={url} target="_blank" rel="noreferrer" aria-label={`Open ${name} in the PDF viewer`} title="Open in the PDF viewer" className={tool}><ExternalLink size={16} /></a>}
        </div>
      </div>
      <div ref={box} tabIndex={0} role="region" aria-label={`Pages of ${name}`} data-testid="pdf-pages" className="min-h-0 flex-1 overflow-auto overscroll-contain bg-surface-head px-2 py-2 [-webkit-overflow-scrolling:touch]">
        {failed ? <p className="px-4 py-10 text-center text-fs-body text-text-muted">The pages could not be drawn here. Use the open button above to see the PDF.</p>
          : !doc || !width ? <div className="py-16"><Loading /></div>
            : Array.from({ length: doc.numPages }, (_, i) => <PdfPage key={i} doc={doc} n={i + 1} width={w} name={name} />)}
      </div>
    </div>
  )
}

function PdfPage({ doc, n, width, name }: { doc: Doc; n: number; width: number; name: string }) {
  const cv = useRef<HTMLCanvasElement>(null)
  const [ratio, setRatio] = useState(1.4142) // A4 until the page says otherwise, so nothing jumps
  useEffect(() => {
    let live = true
    let task: { promise: Promise<void>; cancel: () => void } | null = null
    void (async () => {
      const page = await doc.getPage(n)
      if (!live || !cv.current) return
      const base = page.getViewport({ scale: 1 })
      setRatio(base.height / base.width)
      // sharp on a phone's screen, but never a picture so big that an iPhone refuses to draw it
      const px = Math.min(Math.max(width * Math.min(window.devicePixelRatio || 1, 3), 1000), 2600)
      const vp = page.getViewport({ scale: px / base.width })
      const off = document.createElement('canvas')
      off.width = Math.round(vp.width); off.height = Math.round(vp.height)
      const ctx = off.getContext('2d')
      if (!ctx) return
      task = page.render({ canvasContext: ctx, viewport: vp, canvas: off })
      await task.promise
      const c = cv.current
      if (!live || !c) return
      c.width = off.width; c.height = off.height
      c.getContext('2d')?.drawImage(off, 0, 0)
    })().catch(() => undefined)
    return () => { live = false; task?.cancel() }
  }, [doc, n, width])
  return <canvas ref={cv} role="img" aria-label={`${name}, page ${n}`} className="mx-auto mb-2 block max-w-none bg-white shadow-card last:mb-0" style={{ width, height: Math.round(width * ratio) }} />
}
