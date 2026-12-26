import { useEffect, useId, useState, type KeyboardEvent } from 'react'

/** What a key does in a list of choices. `at` is the marked line (-1 = none), `n` how many there are. Null: the key is not ours. */
export function listKey(key: string, at: number, n: number, open: boolean): { at: number } | 'pick' | 'close' | 'open' | null {
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    if (!open) return 'open'
    if (!n) return { at: -1 }
    return { at: key === 'ArrowDown' ? (at + 1) % n : at <= 0 ? n - 1 : at - 1 }
  }
  if (!open) return null
  if (key === 'Enter') return at >= 0 && at < n ? 'pick' : null
  if (key === 'Escape' || key === 'Tab') return 'close'
  return null
}

/**
 * Keys for a search box with a list of choices under it: up and down move the mark, Enter takes the marked line, Escape closes the list
 * (the pop-up around it stays open), Tab closes the list and goes on to the next field. A screen reader hears the box, the marked line and how many there are.
 *
 *   const keys = useListKeys({ open, count: found.length, onPick: (i) => choose(found[i]), onOpen: () => setOpen(true), onClose: () => setOpen(false) })
 *   <input {...keys.input} aria-label="Customer" ... />
 *   {open && <ul {...keys.list} aria-label="Customers">{found.map((f, i) => <li key={f.id} {...keys.option(i)} className={i === keys.at ? 'marked' : ''} onMouseDown=...>)}</ul>}
 *   <span className="sr-only" role="status">{keys.said}</span>
 *
 * Draws nothing itself. The mark goes back to `first` (none, unless said) each time the list opens or `again` changes (pass what is typed).
 */
export function useListKeys({ open, count, onPick, onOpen, onClose, first = -1, again }: {
  open: boolean
  count: number
  onPick: (index: number) => void
  onOpen?: () => void
  onClose: () => void
  /** The line marked when the list opens: 0 so that Enter takes the first one, -1 for none. */
  first?: number
  again?: unknown
}) {
  const id = useId()
  const [mark, setMark] = useState(first)
  useEffect(() => { setMark(first) }, [open, again, first])
  const at = open && mark < count ? mark : -1
  useEffect(() => { if (at >= 0) document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' }) }, [at, id])
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
    const did = listKey(e.key, at, count, open)
    if (!did) return
    if (did === 'open') { if (onOpen) { e.preventDefault(); onOpen() } return }
    if (did === 'close') { if (e.key === 'Escape') e.preventDefault(); onClose(); return } // Tab is left alone, so it goes on to the next field
    e.preventDefault()
    if (did === 'pick') onPick(at); else setMark(did.at)
  }
  return {
    /** The marked line, -1 for none. */
    at,
    setAt: setMark,
    input: {
      role: 'combobox' as const, 'aria-autocomplete': 'list' as const, 'aria-expanded': open, 'aria-controls': open ? `${id}-list` : undefined,
      'aria-activedescendant': at >= 0 ? `${id}-${at}` : undefined, autoComplete: 'off', onKeyDown,
    },
    list: { id: `${id}-list`, role: 'listbox' as const },
    option: (i: number) => ({ id: `${id}-${i}`, role: 'option' as const, 'aria-selected': i === at }),
    /** For a role="status" line that only screen readers get. */
    said: !open ? '' : count === 0 ? 'Nothing found' : `${count} found. Use the up and down arrows.`,
  }
}
