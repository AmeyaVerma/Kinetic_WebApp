/** The plain rules behind lib/touches.ts, without the page, so the test can read them. */

/** "abcu 123456-7" as it is checked: ABCU1234567. */
export const normaliseNo = (v: string | null | undefined): string => String(v ?? '').replace(/[\s-]/g, '').toUpperCase()

/** A box a container number was typed into, not a search box. */
export const fieldTakesContainerNo = (type: string, about: string, no: string): boolean =>
  /^[A-Z]{4}\d{7}$/.test(no) && (type === 'text' || type === '') && !/combobox|search|find|filter/i.test(about)

/** "Seal no.", "Custom seal, ABCU…", "Seal for ABCU…": one seal. "Seals sent" is a count, and a remark about a seal is not a seal number. */
export const isSealField = (about: string): boolean => /\bseal\b/i.test(about) && !/\bseals\b|damage|condition|difference|why|note|paste/i.test(about)

/** A press that lets a file that was read fill the form. */
export const isFillWord = (label: string): boolean => /^(use|fill|apply|read|take)\b/i.test(label.trim())

const num = (t: string): number | null => { const m = /-?[\d,]+(\.\d+)?/.exec(t); const n = m ? Number(m[0].replace(/,/g, '')) : NaN; return Number.isFinite(n) ? n : null }
/** What went into the total, as it is said ("+45,000"), or null when it did not change. */
export function totalsDiffer(was: string, now: string): string | null {
  const a = num(was), b = num(now)
  if (a === null || b === null) return null
  const d = Math.round((b - a) * 100) / 100
  if (!d) return null
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

/** What was wrong before and is right now. Nothing while one of the two is not known yet. */
export const putRight = (was: readonly string[] | null, now: readonly string[] | null | undefined): string[] => (was && now ? was.filter((k) => !now.includes(k)) : [])

/** All of them are in now, and were not a moment ago. */
export const justFull = (was: { done: number; of: number } | null, now: { done: number; of: number }): boolean => !!was && now.of > 0 && was.of > 0 && was.done < was.of && now.done >= now.of

/** The name of a box ("POL", "Customer") against the words of "Still needed: customer, POL". */
export const isNeeded = (name: string, needed: readonly string[]): boolean => !!name && needed.some((n) => n.trim().toLowerCase() === name.trim().toLowerCase())
