import { useEffect, type RefObject } from 'react'

/** Rows that slide sideways on a phone (F159): the open item is brought into view, and the edge fades where more is hidden (styles/md-view.css). */
export function slideTo(row: HTMLElement | null, sel: string): () => void {
  const place = () => {
    const it = row?.querySelector<HTMLElement>(sel)
    if (!row || !it || row.scrollWidth <= row.clientWidth) return
    // only the row moves, never the page
    const a = it.getBoundingClientRect(), b = row.getBoundingClientRect()
    row.scrollLeft += a.left - b.left - (b.width - a.width) / 2
  }
  place()
  // the active mark, the fonts and a count on an item can settle a moment later
  const raf = requestAnimationFrame(place), t = setTimeout(place, 400)
  return () => { cancelAnimationFrame(raf); clearTimeout(t) }
}

/** Marks the row with data-more="left", "right" or "both" while something is hidden on that side. `key`: read again when it changes. */
export function useMoreHint(row: RefObject<HTMLElement | null>, key: string, on = true) {
  useEffect(() => {
    const el = row.current
    if (!el || !on) return
    const read = () => {
      const left = el.scrollLeft > 4, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
      const v = left && right ? 'both' : left ? 'left' : right ? 'right' : ''
      if (v) el.dataset.more = v; else delete el.dataset.more
    }
    read()
    el.addEventListener('scroll', read, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read)
    ro?.observe(el)
    return () => { el.removeEventListener('scroll', read); ro?.disconnect(); delete el.dataset.more }
  }, [row, key, on])
}
