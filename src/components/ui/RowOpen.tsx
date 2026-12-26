import type { ReactNode } from 'react'
import { newKeys } from '../../lib/tabArrows'

/**
 * A14: for a table row that opens on a click. Put it around the name in the first cell: the keyboard can reach it and Enter opens the row.
 * It looks like the plain words it stands around; the rest of the row still opens with the mouse. Fedrex keeps the plain words.
 */
export function RowOpen({ onOpen, children, label }: { onOpen: () => void; children: ReactNode; label?: string }) {
  if (!newKeys()) return <>{children}</>
  return <button type="button" aria-label={label} onClick={(e) => { e.stopPropagation(); onOpen() }} className="max-w-full cursor-pointer text-left [color:inherit] [font:inherit] [letter-spacing:inherit]">{children}</button>
}
