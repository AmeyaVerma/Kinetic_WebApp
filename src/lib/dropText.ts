/** Doc Drop: the read lines in capitals, each word's place on the page kept, so that what a question is about can be shown on the document. No imports but types. */
import type { Cell, Line } from './blParse'

/** A place on a page: PDF units (or the same 595-wide units for a scan), y counted from the bottom. */
export interface Spot { page: number; x: number; y: number; w: number }
export interface Row { text: string; at: Spot; cells: Cell[]; spot: (from: number, len: number) => Spot }
const CH = 5.8 // about one capital letter of a form's print
const up = (s: string) => s.toUpperCase().replace(/İ/g, 'I')

export function linesText(lines: Line[]): Row[] {
  return lines.map((l) => {
    const page = Math.max(1, Math.ceil(-l.y / 10000)), y = l.y + page * 10000
    const cells = l.cells.map((c) => ({ x: c.x, text: up(c.text) })), starts: number[] = []
    let text = ''
    for (const c of cells) { if (text) text += '  '; starts.push(text.length); text += c.text }
    const spot = (from: number, len: number): Spot => {
      let i = starts.length - 1
      while (i > 0 && starts[i]! > from) i--
      const c = cells[i], next = cells[i + 1], n = c?.text.length ?? 1
      const ch = next && n > 3 ? Math.min(CH + 1.5, Math.max(2.5, (next.x - c!.x) / n)) : CH
      return { page, x: (c?.x ?? 0) + (from - (starts[i] ?? 0)) * ch, y, w: Math.max(12, len * ch) }
    }
    return { text, cells, at: spot(0, Math.min(text.length, 60)), spot }
  })
}
