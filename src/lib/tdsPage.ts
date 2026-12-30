/** Reads a TDS declaration as it looks on the page: its words (OCR), and how much ink stands on the letterhead's place and on the signature's place (SQL 4014 judges the numbers). */
export interface PageInk { head: number; sign: number; stamp: number }
export interface Word { text: string; x0: number; y0: number; x1: number; y1: number; line: number }
export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

const W = 1000, CELL = 10 // the page is measured 1,000 wide, in squares of 10 by 10
const US = /^(TO)?(RKSGLOBAL|KINETICINTER)/ // the line "To, <us>"; Fedrex gives its own
const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** `words` in the same 1,000-wide measure as `px`. */
export function measureInk(px: Pixels, words: Word[], us: RegExp = US): PageInk {
  const lines = new Map<number, Word[]>()
  for (const w of words) lines.set(w.line, [...(lines.get(w.line) ?? []), w])
  const rows = [...lines.values()].map((ws) => ({ k: key(ws.map((w) => w.text).join('')), x0: Math.min(...ws.map((w) => w.x0)), x1: Math.max(...ws.map((w) => w.x1)), y0: Math.min(...ws.map((w) => w.y0)), y1: Math.max(...ws.map((w) => w.y1)) })).sort((a, b) => a.y0 - b.y0)
  const to = rows.findIndex((r) => us.test(r.k)), thanks = rows.find((r) => /THANKINGYOU/.test(r.k))
  if (to < 0 || !thanks) return { head: 0, sign: 0, stamp: 0 }
  const letter = rows.slice(to).filter((r) => r.k.length > 12), x0 = Math.min(...letter.map((r) => r.x0)) - 10, x1 = Math.max(...letter.map((r) => r.x1)) + 10
  const cw = Math.ceil(px.width / CELL), ch = Math.ceil(px.height / CELL), lum = (i: number) => (px.data[i] * 3 + px.data[i + 1] * 6 + px.data[i + 2]) / 10
  // the paper's own brightness around each square, so that a shadow on a photo is not ink
  const paper = new Float32Array(cw * ch)
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) { let m = 0; for (let y = cy * CELL; y < Math.min(px.height, (cy + 1) * CELL); y += 2) for (let x = cx * CELL; x < Math.min(px.width, (cx + 1) * CELL); x += 2) m = Math.max(m, lum((y * px.width + x) * 4)); paper[cy * cw + cx] = m }
  const around = (cx: number, cy: number) => { let m = 0; for (let y = Math.max(0, cy - 2); y <= Math.min(ch - 1, cy + 2); y++) for (let x = Math.max(0, cx - 2); x <= Math.min(cw - 1, cx + 2); x++) m = Math.max(m, paper[y * cw + x]); return m }
  const count = (yA: number, yB: number, skip: { x0: number; x1: number; y0: number; y1: number }[]) => {
    let ink = 0
    for (let cy = Math.max(0, Math.ceil(yA / CELL)); cy < Math.min(ch, Math.floor(yB / CELL)); cy++) for (let cx = Math.max(0, Math.floor(x0 / CELL)); cx < Math.min(cw, Math.ceil(x1 / CELL)); cx++) {
      const X = cx * CELL, Y = cy * CELL
      if (skip.some((s) => X + CELL > s.x0 - 3 && X < s.x1 + 3 && Y + CELL > s.y0 - 3 && Y < s.y1 + 3)) continue
      const p = around(cx, cy); let n = 0
      for (let y = Y; y < Math.min(px.height, Y + CELL); y++) for (let x = X; x < Math.min(px.width, X + CELL); x++) {
        const i = (y * px.width + x) * 4, d = p - lum(i); if (d < 45) continue
        n++
      }
      if (n >= 6) ink++
    }
    return ink
  }
  const date = rows.slice(0, to + 1).find((r) => /^DATE/.test(r.k)), top = Math.min(date?.y0 ?? rows[to].y0, rows[to].y0)
  const head = count(px.height * 0.01, top - 4, rows.filter((r) => /LETTERHEAD|TYPETHEBLANKS/.test(r.k)))
  const note = rows.find((r) => r.y0 > thanks.y1 && /^NOTE|NONRECEIPT/.test(r.k)), end = note ? note.y0 - 3 : Math.min(px.height, thanks.y1 + 260)
  // our own printed words there are not a signature: "Thanking you", "For <company>", "Company name", "(Signature / Stamp)"
  const inside = rows.filter((r) => r.y1 > thanks.y1 && r.y0 < end), first = inside.find((r) => r.y0 > thanks.y1 - 4 && r.y0 < thanks.y1 + 45 && /^FOR|^COMPANYNAME/.test(r.k))
  const ours = words.filter((w) => w.y0 > thanks.y1 && w.y0 < end && w.y1 - w.y0 < 40 && /SIGNATURE|STAMP|^\W+$/i.test(w.text) && rows.some((r) => /SIGNATURE/.test(r.k) && w.y0 >= r.y0 - 1 && w.y1 <= r.y1 + 1))
  const sign = count(thanks.y1 + 3, end, [...(first ? [first] : []), ...ours])
  // a stamp adds much more ink than a signature alone (made-up samples: about 60 squares signed, 170 signed and stamped)
  return { head, sign, stamp: sign >= 100 ? sign : 0 }
}

/** Takes the paper's own shade out (a shadow on a photo, a grey scan) and drops pale lines, so that only the print is left to read. */
export function cleanPage(px: Pixels): void {
  const B = 24, cw = Math.ceil(px.width / B), ch = Math.ceil(px.height / B), { data, width, height } = px, lum = (i: number) => (data[i] * 3 + data[i + 1] * 6 + data[i + 2]) / 10
  const top = new Float32Array(cw * ch)
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) { const c = Math.floor(y / B) * cw + Math.floor(x / B), v = lum((y * width + x) * 4); if (v > top[c]) top[c] = v }
  const wide = new Float32Array(cw * ch)
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { let m = 0; for (let b = Math.max(0, y - 1); b <= Math.min(ch - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(cw - 1, x + 1); a++) m = Math.max(m, top[b * cw + a]); wide[y * cw + x] = Math.max(40, m) }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, r = lum(i) / wide[Math.floor(y / B) * cw + Math.floor(x / B)], v = r > 0.78 ? 255 : r < 0.35 ? 0 : (r - 0.35) / 0.43 * 255
    data[i] = data[i + 1] = data[i + 2] = v
  }
}

/** The page of `pages` that carries the letter, read and measured. */
export async function readTdsPage(pages: (HTMLCanvasElement | Blob)[], say?: (m: string) => void, us?: RegExp): Promise<{ text: string; page: PageInk | null }> {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  let text = '', page: PageInk | null = null
  try {
    for (const [n, src] of pages.entries()) {
      say?.(pages.length > 1 ? `Reading page ${n + 1} of ${pages.length}…` : 'Reading the page…')
      const pic = src instanceof HTMLCanvasElement ? src : await createImageBitmap(src, { imageOrientation: 'from-image' })
      const draw = (w: number) => { const c = document.createElement('canvas'); c.width = w; c.height = Math.round(pic.height * w / pic.width); const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(pic, 0, 0, c.width, c.height); return { c, g } }
      const big = draw(Math.min(2400, Math.max(1600, pic.width)))
      const all = big.g.getImageData(0, 0, big.c.width, big.c.height); cleanPage(all); big.g.putImageData(all, 0, 0)
      const { data } = await worker.recognize(big.c, {}, { blocks: true })
      const k = W / big.c.width, words: Word[] = []; let l = 0
      const rows: { y: number; x: number; h: number; t: string }[] = []
      for (const b of data.blocks ?? []) for (const para of b.paragraphs) for (const line of para.lines) {
        l++; const ws = line.words.filter((w) => w.text.trim() && w.confidence >= 20); if (!ws.length) continue
        for (const w of ws) words.push({ text: w.text, x0: w.bbox.x0 * k, y0: w.bbox.y0 * k, x1: w.bbox.x1 * k, y1: w.bbox.y1 * k, line: l })
        rows.push({ y: (line.bbox.y0 + line.bbox.y1) / 2 * k, x: line.bbox.x0 * k, h: (line.bbox.y1 - line.bbox.y0) * k, t: ws.map((w) => w.text).join(' ') })
      }
      // a label and its value read as two blocks are put back on one line
      rows.sort((a, b) => a.y - b.y); const out: typeof rows[] = []
      for (const r of rows) { const last = out[out.length - 1]; if (last && Math.abs(last[0].y - r.y) < Math.min(9, r.h * 0.6)) last.push(r); else out.push([r]) }
      text += `${out.map((g) => g.sort((a, b) => a.x - b.x).map((r) => r.t).join(' ')).join('\n')}\n`
      const small = draw(W), ink = measureInk({ data: small.g.getImageData(0, 0, small.c.width, small.c.height).data, width: small.c.width, height: small.c.height }, words, us)
      if (!page || ink.sign > page.sign || ink.head > page.head && ink.sign >= page.sign) page = ink
    }
  } finally { await worker.terminate() }
  return { text, page }
}
