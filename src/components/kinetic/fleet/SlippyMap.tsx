import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import { fitView, latToV, lngToU, MAX_Z, MIN_Z, TILE, type LatLng } from './mapMath'

/**
 * A small map made of OpenStreetMap tiles (no map library: plain <img> tiles placed with the standard Web Mercator tile maths).
 * Drag to move, + and − (or Ctrl and the mouse wheel, or a double click) to zoom, arrow keys when the map has focus.
 * Whatever sits on the map (pins) is drawn by the caller through `children`, with `project` to place it.
 * If the tiles cannot load (no internet, blocked), the pins still show on a plain background with a one-line note.
 * Tiles: © OpenStreetMap contributors (attribution kept in the corner, as the tile licence asks).
 */
export type { LatLng }
export interface MapView {
  zoom: number
  width: number
  height: number
  /** Screen position (pixels from the map's top-left) of a place. */
  project: (p: LatLng) => { x: number; y: number }
  /** Zoom in or out by `dz` steps keeping the screen point (x, y) still. */
  zoomAt: (x: number, y: number, dz: number) => void
  /** Show these places as large as fits. */
  fit: (points: LatLng[]) => void
  /** True for a moment after a drag, so a pin under the pointer does not take the drag's end as a click. */
  wasDrag: () => boolean
}

const TILE_URL = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`

export function SlippyMap({ fitTo, fitKey, height = 420, children, onBackground, ariaLabel = 'Map' }: {
  fitTo: LatLng[]
  /** When this changes the map refits to `fitTo`. */
  fitKey: string
  height?: number
  children: (view: MapView) => ReactNode
  onBackground?: () => void
  ariaLabel?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [view, setView] = useState<{ zoom: number; u: number; v: number } | null>(null)
  const [tiles, setTiles] = useState<{ ok: number; failed: number }>({ ok: 0, failed: 0 })
  const drag = useRef<{ x: number; y: number; u: number; v: number; id: number; moved: boolean } | null>(null)
  const dragEndedAt = useRef(0)
  const [dragging, setDragging] = useState(false)
  const fitted = useRef<string | null>(null)

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    setWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fit = useCallback((pts: LatLng[]) => { if (width > 0) setView(fitView(pts, width, height)) }, [width, height])
  useEffect(() => {
    if (width <= 0 || fitted.current === fitKey) return
    fitted.current = fitKey
    setView(fitView(fitTo, width, height))
  }, [fitKey, fitTo, width, height])

  const v = view ?? fitView(fitTo, width, height)
  const S = TILE * 2 ** v.zoom
  const left = v.u * S - width / 2
  const top = v.v * S - height / 2

  const zoomAt = useCallback((x: number, y: number, dz: number) => {
    setView((cur) => {
      const c = cur ?? fitView(fitTo, width, height)
      const z = Math.max(MIN_Z, Math.min(MAX_Z, c.zoom + dz))
      if (z === c.zoom) return c
      const s0 = TILE * 2 ** c.zoom; const s1 = TILE * 2 ** z
      const pu = (c.u * s0 - width / 2 + x) / s0; const pv = (c.v * s0 - height / 2 + y) / s0
      return { zoom: z, u: (pu * s1 - x + width / 2) / s1, v: Math.max(0, Math.min(1, (pv * s1 - y + height / 2) / s1)) }
    })
  }, [fitTo, width, height])

  const pan = useCallback((dx: number, dy: number) => {
    setView((cur) => {
      const c = cur ?? fitView(fitTo, width, height)
      const s = TILE * 2 ** c.zoom
      return { ...c, u: (((c.u - dx / s) % 1) + 1) % 1, v: Math.max(0, Math.min(1, c.v - dy / s)) }
    })
  }, [fitTo, width, height])

  const project = useCallback((p: LatLng) => {
    let x = lngToU(p.lng) * S - left
    if (x < -S / 2 + width / 2) x += S
    else if (x > S / 2 + width / 2) x -= S
    return { x, y: latToV(p.lat) * S - top }
  }, [S, left, top, width])

  const tileImgs = useMemo(() => {
    if (width <= 0) return []
    const n = 2 ** v.zoom
    const out: { key: string; src: string; x: number; y: number }[] = []
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width) / TILE); tx++) {
      for (let ty = Math.max(0, Math.floor(top / TILE)); ty <= Math.min(n - 1, Math.floor((top + height) / TILE)); ty++) {
        const wx = ((tx % n) + n) % n
        out.push({ key: `${v.zoom}/${tx}/${ty}`, src: TILE_URL(v.zoom, wx, ty), x: tx * TILE - left, y: ty * TILE - top })
      }
    }
    return out
  }, [v.zoom, left, top, width, height])

  const mapView: MapView = { zoom: v.zoom, width, height, project, zoomAt, fit, wasDrag: () => Date.now() - dragEndedAt.current < 250 }
  const tilesDown = tiles.ok === 0 && tiles.failed >= 2

  return (
    <div
      ref={box}
      role="application"
      aria-label={ariaLabel}
      tabIndex={0}
      className="relative w-full touch-none select-none overflow-hidden rounded-card border border-border bg-surface-head outline-none focus-visible:ring-2 focus-visible:ring-accent"
      style={{ height, cursor: dragging ? 'grabbing' : 'grab' }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        drag.current = { x: e.clientX, y: e.clientY, u: v.u, v: v.v, id: e.pointerId, moved: false }
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (!d || d.id !== e.pointerId) return
        const dx = e.clientX - d.x; const dy = e.clientY - d.y
        if (!d.moved && Math.hypot(dx, dy) < 4) return
        if (!d.moved) { d.moved = true; setDragging(true); box.current?.setPointerCapture(e.pointerId) }
        const s = TILE * 2 ** v.zoom
        setView({ zoom: v.zoom, u: (((d.u - dx / s) % 1) + 1) % 1, v: Math.max(0, Math.min(1, d.v - dy / s)) })
      }}
      onPointerUp={(e) => {
        const d = drag.current
        drag.current = null
        if (d?.moved) { dragEndedAt.current = Date.now(); setDragging(false); box.current?.releasePointerCapture(e.pointerId) }
      }}
      onPointerCancel={() => { drag.current = null; setDragging(false) }}
      onClick={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.maplayer) { if (!mapView.wasDrag()) onBackground?.() } }}
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).dataset.maplayer && e.target !== e.currentTarget) return
        const r = box.current!.getBoundingClientRect()
        zoomAt(e.clientX - r.left, e.clientY - r.top, e.shiftKey ? -1 : 1)
      }}
      onWheel={(e) => {
        if (!e.ctrlKey && !e.metaKey) return
        e.preventDefault()
        const r = box.current!.getBoundingClientRect()
        zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1 : -1)
      }}
      onKeyDown={(e) => {
        const k = e.key
        if (k === 'ArrowLeft') pan(80, 0); else if (k === 'ArrowRight') pan(-80, 0)
        else if (k === 'ArrowUp') pan(0, 80); else if (k === 'ArrowDown') pan(0, -80)
        else if (k === '+' || k === '=') zoomAt(width / 2, height / 2, 1)
        else if (k === '-' || k === '_') zoomAt(width / 2, height / 2, -1)
        else return
        e.preventDefault()
      }}
    >
      <div data-maplayer="1" className="absolute inset-0 dark:[filter:invert(1)_hue-rotate(180deg)_brightness(0.92)_contrast(0.88)]" aria-hidden="true">
        {!tilesDown && tileImgs.map((t) => (
          <img key={t.key} src={t.src} alt="" draggable={false} data-maplayer="1" decoding="async" referrerPolicy="strict-origin-when-cross-origin"
            className="pointer-events-none absolute max-w-none" width={TILE} height={TILE} style={{ left: t.x, top: t.y, width: TILE, height: TILE }}
            onLoad={() => setTiles((c) => (c.ok ? c : { ...c, ok: c.ok + 1 }))}
            onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; setTiles((c) => ({ ...c, failed: c.failed + 1 })) }} />
        ))}
      </div>
      <div className="pointer-events-none absolute inset-0">
        <div className="pointer-events-auto">{width > 0 && children(mapView)}</div>
      </div>

      <div className="absolute right-2 top-2 flex flex-col overflow-hidden rounded-btn border border-border bg-surface shadow-card">
        <button type="button" aria-label="Zoom in" title="Zoom in" disabled={v.zoom >= MAX_Z} onClick={(e) => { e.stopPropagation(); zoomAt(width / 2, height / 2, 1) }} className="flex h-8 w-8 items-center justify-center text-text hover:bg-surface-head disabled:opacity-40"><Plus size={15} /></button>
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={v.zoom <= MIN_Z} onClick={(e) => { e.stopPropagation(); zoomAt(width / 2, height / 2, -1) }} className="flex h-8 w-8 items-center justify-center border-t border-border text-text hover:bg-surface-head disabled:opacity-40"><Minus size={15} /></button>
        <button type="button" aria-label="Show all places" title="Show all places" onClick={(e) => { e.stopPropagation(); fit(fitTo) }} className="flex h-8 w-8 items-center justify-center border-t border-border text-text hover:bg-surface-head"><Maximize2 size={14} /></button>
      </div>
      {tilesDown && <p className="absolute left-2 top-2 rounded-chip bg-surface px-2 py-1 text-fs-caption text-text-muted shadow-card">The map background could not load. The places still show.</p>}
      <p className="absolute bottom-0 right-0 rounded-tl-btn bg-surface px-1.5 py-0.5 text-[11px] text-text-muted">
        © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="hover:underline">OpenStreetMap</a> contributors
      </p>
    </div>
  )
}
