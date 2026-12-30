import { gstinProblem } from './gstin'
import { emailProblem } from './mailShape'
import { gstStateCodeFromName, gstStateName } from './invoiceCalc'

/**
 * What looks wrong with a typed value, in one short line for under its box (shown in amber, nothing is stopped), or null.
 * One place for the party forms of RKS and Kinetic, the Fedrex masters and settings, the rates and the mail addresses.
 */
const AZ = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const text = (v: unknown) => String(v ?? '').trim()

/** The last character of a GSTIN is worked out from the 14 before it. The same sum as _gstin_ok() in the database. */
export function gstinCheckChar(first14: string): string {
  let s = 0
  for (let i = 0; i < 14; i++) { const v = AZ.indexOf(first14[i]) * (i % 2 ? 2 : 1); s += Math.floor(v / 36) + (v % 36) }
  return AZ[(36 - (s % 36)) % 36]
}
const whole = (gstin: unknown) => { const g = text(gstin).toUpperCase(); return g.length === 15 && !gstinProblem(g) ? g : null }

/** `home` is the state code the GSTIN must start with (a company's own GSTIN). A GSTIN still being typed says nothing yet. */
export function gstinNote(gstin: unknown, home?: string): string | null {
  const g = text(gstin).toUpperCase()
  if (!g || g.length < 15) return null
  const bad = gstinProblem(g)
  if (bad) return bad
  if (gstinCheckChar(g) !== g[14]) return 'This GSTIN has a typing mistake: the last character does not fit the rest. Check it against the GST certificate.'
  if (home && g.slice(0, 2) !== home) return `This GSTIN is of ${gstStateName(g.slice(0, 2)) ?? 'another state'}, not ${gstStateName(home)}. Check it.`
  return null
}
/** The state picked against the state of the GSTIN. A state written in a way the GST list does not know says nothing. */
export function stateNote(gstin: unknown, state: unknown): string | null {
  const g = whole(gstin), code = gstStateCodeFromName(text(state)), of = g && gstStateName(g.slice(0, 2))
  return g && of && code && code !== g.slice(0, 2) ? `The GSTIN is of ${of}. Check the state.` : null
}
/** Overseas parties have no PAN, and their tax numbers look different. */
export function panNote(pan: unknown, country?: unknown): string | null {
  const c = text(country)
  if (c && !/^india$/i.test(c)) return null
  return !text(pan) || /^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(text(pan)) ? null : 'A PAN is 5 letters, 4 digits and 1 letter, for example ABCDE1234F.'
}
/** One or more numbers with "/" or "," between them; any country. */
export function phoneNote(phone: unknown): string | null {
  for (const p of text(phone).split(/[/,;]/).map((x) => x.trim()).filter(Boolean)) {
    const n = p.replace(/\D/g, '').length
    if (n < 6 || n > 15) return `"${p}" does not look like a phone number.`
  }
  return null
}
/** The addresses in a To or Cc box, or on a master: separated by ; or , */
export const mailList = (v: unknown): string[] => text(v).split(/[;,]/).map((x) => x.trim()).filter(Boolean)
const bare = (a: string) => a.match(/<([^<>]+)>$/)?.[1].trim() ?? a
export function mailNote(v: unknown): string | null {
  const bad = mailList(v).filter((a) => emailProblem(bare(a)))
  return bad.length ? `${bad.map((b) => `"${b}"`).join(', ')} ${bad.length === 1 ? 'is not a mail address' : 'are not mail addresses'}.` : null
}
/** Addresses in the box that are not among the saved ones. */
export const unknownMails = (v: unknown, saved: string[]): string[] => {
  const have = new Set(saved.map((s) => s.trim().toLowerCase()))
  return mailList(v).filter((a) => !emailProblem(bare(a)) && !have.has(bare(a).toLowerCase()))
}

/** A day's exchange rate that is more than 5% away from the last one. */
export const FX_JUMP = 0.05
export function fxJump(last: { rate: number; day: string } | null, typed: number): string | null {
  if (!last || !(last.rate > 0) || !(typed > 0)) return null
  const d = (typed - last.rate) / last.rate
  if (Math.abs(d) <= FX_JUMP + 1e-9) return null
  const pct = Math.abs(d) * 100
  return `This is ${pct < 10 ? pct.toFixed(1) : Math.round(pct).toLocaleString('en-IN')}% ${d < 0 ? 'below' : 'above'} the last rate, ${last.rate} of ${last.day}.`
}

/** A tariff rate more than 3 times the old one, or less than a third of it. */
export const farOff = (was: number | null | undefined, now: number): boolean => !!was && was > 0 && now > 0 && (now > was * 3 || now * 3 < was)
/** A first rate has nothing to be compared with: from here on it is pointed out. */
export const LARGE_FIRST_RATE = 500000
/** The GST rates offered for a new local charge (freight and port services: 18, some 0 and 5). */
export const GST_RATES = [0, 5, 12, 18, 28]
