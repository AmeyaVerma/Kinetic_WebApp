import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Hand, SquareDashed, X, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '../ui/Button'
import { loadBlSource, pageCanvas, readBox, teachBl, type BlCheck, type BlSource } from '../../lib/blReader'
import { TEACH_LABEL, type Box, type TeachField } from '../../lib/blTeach'
import type { DocFile } from '../../lib/ffDocs'

/**
 * 19 Dec (Siddharth): "an option to solve it by showing the system where it exists should be there so the system gets smarter at matching
 * things". The BL's page is shown; the person drags a box around the value (our GST, the consignee's box, the voyage...). What is printed
 * inside is read (the PDF's text, else OCR of that part of the page), shown to check or correct, and saved: this booking's check is read
 * again with it, and the place is kept for the BL's layout, so the next HBL or MBL printed the same way is read there first.
 */
export function BlShowWhere({ file, check, slot, field, issue, ffId, onDone, onClose, label, docName, save: saveOther, onSkip, step, bookingBoxes }: {
  file: DocFile; check?: BlCheck | null; slot: 'HBL' | 'MBL' | 'SI' | 'HBL_DRAFT'; field: TeachField | string; issue: string; ffId: string; onDone: (c: BlCheck | null, msg: string) => void; onClose: () => void
  /** 19 Dec (Ameya): the same dialog for any field that could not be read. label/docName name it; save replaces the BL save (the SI against HBL draft check) */
  label?: string; docName?: string; save?: (page: number, box: Box, text: string, src: BlSource) => Promise<{ error?: string; msg?: string }>
  /** walking through the fields that could not be read: go to the next one without saving, and "2 of 5" */
  onSkip?: () => void; step?: string
  /** the booking's container numbers, to check a container table against (same count, no number twice) */
  bookingBoxes?: string[]
}) {
  const fieldName = label ?? TEACH_LABEL[field] ?? field
  const doc = docName ?? slot
  const [src, setSrc] = useState<BlSource | null>(null)
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(1)
  const [img, setImg] = useState('')
  const [box, setBox] = useState<Box | null>(null)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState('Opening the BL…')
  const [err, setErr] = useState('')
  const area = useRef<HTMLDivElement | null>(null)
  // 19 Dec (phones): the page can be zoomed (x1 to x4) and moved with a finger; "Draw" mode draws the box, "Move" mode scrolls the page
  const [zoom, setZoom] = useState(1)
  const [mode, setMode] = useState<'draw' | 'move'>('draw')
  const touch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches

  useEffect(() => { void loadBlSource(file).then((s) => { if (!s) { setErr('Could not open the BL file.'); setBusy(''); return } setSrc(s) }).catch(() => { setErr('Could not open the BL file.'); setBusy('') }) }, [file])
  // a new field (walking through the unread ones) starts with no box
  useEffect(() => { setBox(null); setText(null); setErr('') }, [field])
  useEffect(() => {
    if (!src) return
    setBusy('Drawing the page…'); setBox(null); setText(null)
    void pageCanvas(src, page, 2000).then(({ canvas, pages: n }) => { setImg(canvas.toDataURL('image/png')); setPages(n); setBusy('') }).catch(() => { setErr('Could not draw this page.'); setBusy('') })
  }, [src, page])

  const at = (e: React.PointerEvent) => {
    const r = area.current!.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  const down = (e: React.PointerEvent) => {
    if (busy || mode === 'move' || drag) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    const p = at(e); setDrag(p); setBox({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); setText(null)
  }
  // a second finger, a scroll the browser took over, or a call: the box drawn so far is dropped, nothing is read
  const cancel = () => { if (!drag) return; setDrag(null); setBox(null) }
  const move = (e: React.PointerEvent) => { if (!drag) return; const p = at(e); setBox({ x0: Math.min(drag.x, p.x), y0: Math.min(drag.y, p.y), x1: Math.max(drag.x, p.x), y1: Math.max(drag.y, p.y) }) }
  const up = async () => {
    if (!drag || !box || !src) return
    setDrag(null)
    if (box.x1 - box.x0 < 0.01 || box.y1 - box.y0 < 0.005) { setBox(null); return }
    setBusy('Reading the box…'); setErr('')
    try { setText(await readBox(src, page, box, (m) => setBusy(m))) } catch { setErr('Could not read that box. Draw it again a little larger.') }
    setBusy('')
  }
  const save = async () => {
    if (!src || !box || text == null) return
    if (!text.trim()) { setErr('Nothing to save: type what the box shows, or draw it again.'); return }
    setBusy('Saving…'); setErr('')
    if (saveOther) {
      const o = await saveOther(page, box, text, src)
      setBusy('')
      if (o.error && !o.msg) { setErr(o.error); return }
      onDone(null, o.error ?? o.msg ?? `Saved. The ${doc} now reads the ${fieldName} from the place you showed.`)
      return
    }
    if (!check || (slot !== 'HBL' && slot !== 'MBL')) { setBusy(''); setErr(`The ${doc} has not been read yet. Read it first.`); return }
    const r = await teachBl({ file, check, slot, field: field as TeachField, page, box, text, src, ffId })
    setBusy('')
    if (r.error && !r.check) { setErr(r.error); return }
    onDone(r.check ?? null, r.error ?? `Saved. The ${slot} now reads the ${fieldName} from the place you showed, and every ${slot} printed the same way will be read there first.`)
  }
  // 19 Dec: a container table is held to today's rules before it is used: the booking's number of containers, no number twice
  const boxNote = useMemo(() => {
    if (field !== 'containers' || text == null || !text.trim()) return ''
    const nos = (text.toUpperCase().replace(/[^A-Z0-9\n ]/g, ' ').match(/\b[A-Z]{4}\s?\d{6}\s?\d\b/g) ?? []).map((n) => n.replace(/\s/g, ''))
    const twice = [...new Set(nos.filter((n, i) => nos.indexOf(n) !== i))]
    const uniq = [...new Set(nos)]
    const want = bookingBoxes?.filter(Boolean).length ?? 0
    const parts: string[] = []
    if (!uniq.length) return 'No container number can be seen in this text. Draw the box around the container table, or type the numbers.'
    if (twice.length) parts.push(`${twice.join(', ')} ${twice.length === 1 ? 'is' : 'are'} in the box twice and will be counted once`)
    if (want && uniq.length !== want) parts.push(`the box holds ${uniq.length} container${uniq.length === 1 ? '' : 's'} and the booking has ${want}, so none are added to Container info until the counts agree`)
    return parts.length ? `${parts.join('; ')}.` : `${uniq.length} container${uniq.length === 1 ? '' : 's'}, the same count as the booking.`
  }, [field, text, bookingBoxes])

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3" role="dialog" aria-modal="true" data-testid="bl-show-where">
      <div className="w-full max-w-4xl space-y-3 rounded-card bg-surface p-4 shadow-xl">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-heading">Show where the {fieldName} is on the {doc}{step ? <span className="ml-2 text-[11.5px] font-normal text-muted">{step}</span> : null}</p>
            <p className="text-[12px] text-muted">{issue}</p>
            <p className="mt-1 text-[12px] text-body">{field === 'containers'
              ? 'Drag a box around the container table (numbers, seals, types, packages, weights). What is printed inside is read for you to check before it is saved.'
              : 'Drag a box around it on the page. What is printed inside is read for you to check before it is saved.'}{touch ? ' On a phone, zoom in, use Move to bring the value into view, then Draw and drag with one finger.' : ''}</p>
          </div>
          <button type="button" className="text-muted hover:text-heading" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          {pages > 1 && (<>
            <Button size="sm" variant="ghost" disabled={page <= 1 || !!busy} onClick={() => setPage(page - 1)}><ChevronLeft size={13} /> Page {page - 1}</Button>
            <span className="text-muted">Page {page} of {pages}</span>
            <Button size="sm" variant="ghost" disabled={page >= pages || !!busy} onClick={() => setPage(page + 1)}>Page {page + 1} <ChevronRight size={13} /></Button>
          </>)}
          <span className="ml-auto inline-flex items-center gap-1">
            <Button size="sm" variant="ghost" disabled={zoom <= 1} onClick={() => setZoom((z) => Math.max(1, z - 1))} aria-label="Zoom out"><ZoomOut size={13} /></Button>
            <span className="w-8 text-center text-muted">x{zoom}</span>
            <Button size="sm" variant="ghost" disabled={zoom >= 4} onClick={() => setZoom((z) => Math.min(4, z + 1))} aria-label="Zoom in"><ZoomIn size={13} /></Button>
            <Button size="sm" variant={mode === 'draw' ? 'primary' : 'ghost'} onClick={() => setMode('draw')} data-testid="bl-show-where-draw"><SquareDashed size={13} /> Draw</Button>
            <Button size="sm" variant={mode === 'move' ? 'primary' : 'ghost'} onClick={() => setMode('move')} data-testid="bl-show-where-move"><Hand size={13} /> Move</Button>
          </span>
        </div>
        {onSkip && <div className="text-[12px]"><Button size="sm" variant="ghost" disabled={!!busy} onClick={onSkip} data-testid="bl-show-where-skip">Skip this one</Button> <span className="text-muted">Leave it as could not read and go to the next.</span></div>}
        {busy && <p className="text-[12px] text-muted" role="status">{busy}</p>}
        {err && <p className="text-[12px] text-accent-coral">{err}</p>}
        {img && (
          <div className="max-h-[70vh] overflow-auto border border-line" style={{ touchAction: mode === 'move' ? 'pan-x pan-y' : 'none' }} data-testid="bl-show-where-scroll">
            <div ref={area} className="relative select-none" style={{ width: `${zoom * 100}%`, cursor: mode === 'move' ? 'grab' : 'crosshair', touchAction: mode === 'move' ? 'pan-x pan-y' : 'none' }}
              onPointerDown={down} onPointerMove={move} onPointerUp={() => void up()} onPointerCancel={cancel} data-testid="bl-show-where-page">
              <img src={img} alt={`${doc} page ${page}`} className="pointer-events-none block w-full" draggable={false} />
              {box && <div className="pointer-events-none absolute border-2 border-primary bg-primary/10" style={{ left: `${box.x0 * 100}%`, top: `${box.y0 * 100}%`, width: `${(box.x1 - box.x0) * 100}%`, height: `${(box.y1 - box.y0) * 100}%` }} />}
            </div>
          </div>
        )}
        {text != null && (
          <div className="space-y-2 rounded-btn border border-line p-3">
            <p className="text-[12px] font-medium text-heading">Read inside the box{text.trim() ? '' : ' (nothing could be read: type what it shows)'}</p>
            {boxNote && <p className={`text-[12px] ${/twice|until the counts|No container/.test(boxNote) ? 'text-wa' : 'text-ok'}`} data-testid="bl-show-where-boxes">{boxNote}</p>}
            <textarea className="w-full rounded-btn border border-line bg-surface p-2 font-mono text-[12px]" rows={Math.min(8, Math.max(2, text.split('\n').length + 1))} value={text} onChange={(e) => setText(e.target.value)} />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={!!busy} onClick={() => void save()} data-testid="bl-show-where-save">Use this</Button>
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => { setBox(null); setText(null) }}>Draw again</Button>
              <span className="text-[11px] text-muted">Correct the text if a letter was misread. The place is kept for every {doc} printed the same way.</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
