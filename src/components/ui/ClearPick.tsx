import { X } from 'lucide-react'

/**
 * 15 Dec (Siddharth): every picker can be put back to blank, because people pick the wrong entry by mistake.
 * Used by the shared search pickers (MasterPicker, PartySearchField, PortSearchField) when the caller passes `onClear`:
 *  - a small × at the right of the box while a value is set;
 *  - Backspace in the empty search box clears the chosen value;
 *  - a "None" row at the top of the list.
 * Clearing only empties the field (saved as blank / null); a field the save needs is flagged by the save check as usual.
 */
export function ClearX({ show, onClear, label }: { show: boolean; onClear: () => void; label?: string }) {
  if (!show) return null
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label ? `Clear ${label}` : 'Clear'}
      title="Clear (back to blank)"
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); onClear() }}
      className="absolute right-2 top-1/2 z-[1] -translate-y-1/2 rounded p-0.5 text-muted hover:bg-surface-2 hover:text-heading"
    >
      <X size={14} aria-hidden="true" />
    </button>
  )
}

/** The "None" row at the top of a picker's list. */
export function NoneRow({ show, onClear }: { show: boolean; onClear: () => void }) {
  if (!show) return null
  return (
    <button
      type="button"
      onMouseDown={(e) => { e.preventDefault(); onClear() }}
      className="block w-full border-b border-line px-3 py-2 text-left text-[12px] italic text-muted hover:bg-surface-2 hover:text-body"
    >
      None (leave blank)
    </button>
  )
}
