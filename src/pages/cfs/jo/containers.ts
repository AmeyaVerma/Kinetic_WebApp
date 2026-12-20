/** ISO 6346 check digit: the 11th character of a container number checks the first 10. Returns null when the number is valid or too short to check. */
export function isoCheck(no: string): string | null {
  const c = no.replace(/\s+/g, '').toUpperCase()
  if (!/^[A-Z]{4}\d{7}$/.test(c)) return null
  const val = (ch: string) => {
    if (/\d/.test(ch)) return Number(ch)
    // letters: A=10, skipping multiples of 11
    let v = 10
    for (let k = 65; k < ch.charCodeAt(0); k++) { v++; if (v % 11 === 0) v++ }
    return v
  }
  let sum = 0
  for (let i = 0; i < 10; i++) sum += val(c[i]) * 2 ** i
  const d = (sum % 11) % 10
  return d === Number(c[10]) ? null : `Check digit should be ${d}. Please check the number.`
}

/** Container numbers pasted from a mail or Excel: any separator, duplicates dropped, in the order pasted. */
export function pasteContainers(text: string): string[] {
  const out: string[] = []
  for (const m of text.toUpperCase().matchAll(/[A-Z]{4}\s?\d{6}\s?\d/g)) {
    const c = m[0].replace(/\s+/g, '')
    if (!out.includes(c)) out.push(c)
  }
  return out
}

/** Usual top gross weight of a box; above it the weight is probably typed wrong. */
export const MAX_BOX_KG = 30480
