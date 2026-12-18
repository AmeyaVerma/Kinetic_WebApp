import type { MouseEvent } from 'react'

/**
 * Siddharth 18 Dec: the whole Remarks cell is the click target for the remark, not just the small "Add remark" text.
 * Put this on the <td>. A click anywhere in the cell opens the cell's editor (the element marked data-cell-open) and never
 * the booking behind the row. A read-only cell (no editor inside) leaves the click alone, so the row still opens the booking.
 */
export function openCellEditor(e: MouseEvent<HTMLElement>) {
  const cell = e.currentTarget
  const input = cell.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
  const opener = cell.querySelector<HTMLElement>('[data-cell-open]')
  if (!input && !opener) return
  e.stopPropagation()
  if (input) { input.focus(); return }
  if (opener && !opener.contains(e.target as Node)) opener.click()
}

/** Pointer and hover on the whole cell, only when it holds an editor. */
export const CELL_OPEN_CLASS = '[&:has([data-cell-open])]:cursor-pointer [&:has([data-cell-open])]:hover:bg-accs'
