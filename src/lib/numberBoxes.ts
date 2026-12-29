/**
 * Number boxes, the same on every screen (28 Dec):
 *  - the mouse wheel only scrolls the page. The browser changed the number in the box being typed in (1000 became 999).
 *  - cells copied from Excel: the first one goes in. The browser joined them (1250.50, 18 and 9 became 1250.50189) and read (500) as 500.
 *  - figures with a space between them, a date or a text with several figures: not joined into one number either.
 * pasteNumber is pure and tested in tests/ui/number-boxes.test.mjs.
 */
export type Pasted = { put: string; say?: string } | { refuse: string } | null

/** What a paste puts in a number box, or null to leave it to the browser. `minus`: the box takes amounts below zero. */
export function pasteNumber(text: string, minus: boolean): Pasted {
  const cells = text.replace(/\r/g, '').split(/[\t\n]/).map((c) => c.trim()).filter(Boolean)
  if (!cells.length) return null
  const first = cells[0], several = cells.length > 1
  const bracket = /^[^\d(]*\(([^()]*\d[^()]*)\)$/.exec(first)
  const below = !!bracket || /^[^\d]*[-−]\s*[^\d]*\d/.test(first)
  if (below && !minus) return { refuse: `${first} is an amount below zero. This box does not take one, so nothing was put in.` }
  // the figure without its currency: the dot of "Rs." is no decimal point
  const n = (bracket ? bracket[1] : first).replace(/[a-z]+\./gi, '').replace(/^.*?(?=\.?\d)/, '').replace(/[^\d.]+$/, '')
  // one figure only: 1,250.50 or 1 250.50, never "1250.50 18" (a row copied from a PDF), 12/05 or 20GP x 4
  const one = /^[\d,]*(\.\d*)?$/.test(n) || /^\d{1,3}(\s\d{2,3})*\s\d{3}(\.\d*)?$/.test(n)
  if (!one || !/\d/.test(n)) return { refuse: several ? `${cells.length} cells were copied and the first one, ${first}, is not one number. Nothing was put in.` : `${first} is not one number. Nothing was put in.` }
  const put = `${below ? '-' : ''}${n.replace(/[,\s]/g, '').replace(/\.$/, '')}`
  if (!several && put === first) return null
  return { put, ...(several ? { say: `${cells.length} cells were copied. Only the first one, ${first}, was put in.` } : {}) }
}

const numberBox = (t: EventTarget | null): t is HTMLInputElement => t instanceof HTMLInputElement && t.type === 'number' && !t.readOnly && !t.disabled

export function installNumberBoxes(say: (text: string) => void) {
  // capture and passive: it lets go of the box before the browser changes the number, and the page scrolls as always
  document.addEventListener('wheel', () => { if (numberBox(document.activeElement)) (document.activeElement as HTMLInputElement).blur() }, { capture: true, passive: true })
  document.addEventListener('paste', (e) => {
    if (!numberBox(e.target)) return
    const did = pasteNumber(e.clipboardData?.getData('text/plain') ?? '', !(e.target.min !== '' && Number(e.target.min) >= 0))
    if (!did) return
    e.preventDefault()
    if ('refuse' in did) { say(did.refuse); return }
    // typed in as by hand, over what was selected, so the screen hears it and Ctrl+Z works
    document.execCommand('insertText', false, did.put)
    if (did.say) say(did.say)
  }, true)
}
