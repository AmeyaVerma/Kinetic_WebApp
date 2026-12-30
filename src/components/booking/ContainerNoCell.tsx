import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { containerNoProblem } from '../../lib/containerNo'
import { cleanContainerNo } from '../../lib/containerText'

const cellInputCls =
  'w-full min-w-[92px] rounded-md border border-line bg-surface px-2 py-1.5 text-xs text-heading focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary'

/** Container No cell — search-and-select only, sourced from the Containers
    master (never free text). Matches on substring anywhere in the number.
    28 Dec (package 069): a full number that is in the list is taken on leaving the box or on Enter; one that is not stays in the
    box and says so, instead of going back to the old number without a word. The list lies over the table, not cut off by it. */
export function ContainerNoCell({
  value,
  placeholder,
  containers,
  onChange,
  disabled,
}: {
  value: string
  placeholder: string
  containers: import('../../lib/types').ContainerRecord[]
  onChange: (v: string) => void
  disabled?: boolean
}) {
  /** null: nothing typed, the saved number shows */
  const [query, setQuery] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [why, setWhy] = useState('')
  const box = useRef<HTMLInputElement>(null)

  const key = cleanContainerNo(query ?? '')
  const results = key ? containers.filter((c) => cleanContainerNo(c.containerNo).includes(key)).slice(0, 8) : []

  // drawn on the page itself, above the table: inside it, the table's own scroll box cut the list off
  const [at, setAt] = useState<{ left: number; top: number; bottom: number; width: number; up: boolean } | null>(null)
  const shown = open && results.length > 0
  useLayoutEffect(() => {
    if (!shown) return
    const place = () => { const r = box.current?.getBoundingClientRect(); if (r) setAt({ left: r.left, top: r.top, bottom: r.bottom, width: r.width, up: r.bottom + 270 > window.innerHeight && r.top > 270 }) }
    place()
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [shown])

  const take = (no: string) => { setQuery(null); setWhy(''); setOpen(false); if (no !== value) onChange(no) }
  const settle = () => {
    setOpen(false)
    if (query === null) return
    if (!key) { setQuery(null); setWhy(''); return } // nothing typed after all: the number that is saved stays
    const hit = containers.find((c) => cleanContainerNo(c.containerNo) === key)
    if (hit) { take(hit.containerNo); return }
    const kept = value ? ` ${value} stays.` : ''
    setWhy(!containers.length ? `The containers list has not loaded yet. Try again in a moment.${kept}` : /^[A-Z]{4}\d{7}$/.test(key) && containerNoProblem(key) ? `Not taken: ${containerNoProblem(key)}${kept}`
      : `Not taken: ${results.length ? 'pick the full number from the list' : 'this number is not in our containers'}.${kept}`)
  }

  return (
    <div className="relative">
      <input
        ref={box}
        type="text"
        role="combobox"
        aria-expanded={shown}
        aria-invalid={!!why || undefined}
        aria-label={`Container number, ${value || placeholder}`}
        value={query ?? value}
        placeholder={placeholder}
        onChange={(e) => { setQuery(e.target.value.toUpperCase()); setWhy(''); setOpen(true) }}
        onFocus={(e) => { setOpen(true); e.target.select() }}
        onBlur={settle}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (results.length === 1) take(results[0].containerNo); else settle() } else if (e.key === 'Escape' && query !== null) { e.stopPropagation(); setQuery(null); setWhy(''); setOpen(false) } }}
        disabled={disabled}
        className={`${cellInputCls} disabled:cursor-not-allowed disabled:opacity-60 ${why ? '!border-danger' : ''}`}
      />
      {why ? <p role="alert" className="mt-0.5 max-w-[14rem] whitespace-normal text-[11px] leading-tight text-danger" data-testid="no-not-taken">{why}</p>
        : !open && containerNoProblem(value) && <p className="mt-0.5 text-[10px] leading-tight text-amber-600">{containerNoProblem(value)}</p>}
      {shown && at && createPortal(
        <div className="fixed z-50 max-h-64 overflow-y-auto rounded-btn border border-line bg-surface shadow-lg" style={{ left: at.left, minWidth: Math.max(160, at.width), ...(at.up ? { bottom: window.innerHeight - at.top + 4 } : { top: at.bottom + 4 }) }} data-testid="no-list">
          {results.map((c) => (
            <button
              key={c.id}
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => { e.preventDefault(); take(c.containerNo); box.current?.blur() }}
              className="block w-full px-3 py-2 text-left text-[12px] text-body hover:bg-surface-2"
            >
              {c.containerNo}
            </button>
          ))}
        </div>, document.body)}
    </div>
  )
}
