import { useState } from 'react'
import { ArrowDown, ArrowUp, Copy, MoreVertical, Replace, Rows3 } from 'lucide-react'
import { PopoverPanel } from '../ui/PopoverPanel'

/** The small menu of an invoice line (28 Dec): change the item and keep the figures, copy, add one below, move. Before, a line could only be removed and typed again. */
export function LineMenu({ name, first, last, onSwap, onCopy, onBelow, onMove, big }: { name: string; first: boolean; last: boolean; onSwap: () => void; onCopy: () => void; onBelow: () => void; onMove: (by: -1 | 1) => void; big?: boolean }) {
  const [open, setOpen] = useState(false)
  const row = (Icon: typeof Copy, text: string, run: () => void, off = false) => (
    <button type="button" disabled={off} onClick={() => { setOpen(false); run() }} className="flex min-h-9 w-full items-center gap-2.5 rounded-btn px-3 py-1.5 text-left text-[13px] text-heading hover:bg-hov disabled:opacity-40 max-md:min-h-11"><Icon size={14} aria-hidden="true" className="shrink-0 text-muted" />{text}</button>
  )
  return (
    <span className="relative inline-flex">
      <button type="button" aria-label={`More for ${name || 'this line'}`} aria-haspopup="dialog" aria-expanded={open} title="Change item, copy, move" onClick={() => setOpen((v) => !v)} className={`flex items-center justify-center rounded text-muted hover:text-heading ${big ? 'h-11 w-9' : 'h-7 w-6'}`}><MoreVertical size={big ? 16 : 15} /></button>
      {open && <PopoverPanel title={`Line ${name}`} onClose={() => setOpen(false)} className="p-1 md:w-52">
        {row(Replace, 'Change the item', onSwap)}{row(Copy, 'Copy this line', onCopy)}{row(Rows3, 'Add a line below', onBelow)}{row(ArrowUp, 'Move up', () => onMove(-1), first)}{row(ArrowDown, 'Move down', () => onMove(1), last)}
      </PopoverPanel>}
    </span>
  )
}
