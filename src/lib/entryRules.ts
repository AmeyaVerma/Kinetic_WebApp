import { iso6346Valid } from './docRead'
import { cleanContainerNo } from './containerText'
/** Data-entry rules shared by every booking and party form (spec D1). The server enforces the same rules; these give the message as the person types. */

/** Upper case with no spaces: Agent booking no., MBL no., HBL no. */
export const upperRef = (v: string): string => v.toUpperCase().replace(/\s+/g, '')

/** Container number as typed: upper case, no spaces or dashes. */
export { cleanContainerNo }
/** Spec A11: four letters then seven digits. */
export const CONTAINER_NO_RE = /^[A-Z]{4}\d{7}$/
export const CONTAINER_NO_MESSAGE = 'A container number is 4 letters then 7 digits, for example CSQU3054383.'
export const containerNoFormatProblem = (raw: string): string | null => {
  const no = cleanContainerNo(raw)
  if (!no) return null
  if (!CONTAINER_NO_RE.test(no)) return CONTAINER_NO_MESSAGE
  // S2: ISO 6346 check digit, so a mistyped number turns red before it is saved
  return iso6346Valid(no) ? null : `${no} is not a real container number (its last digit does not fit). Check it against the container.`
}

/** Final decisions 14 Dec (Siddharth): warn only above 30,080 kg per container. */
export const MAX_NET_KG_WARNING = 30080
export const netWeightProblem = (netKg: number): string | null => (netKg > 0 ? null : 'Net weight must be above 0.')
/** `containers` is how many containers the weight is spread over (the booking's total weight over its containers); 1 for one container's own weight. */
export const netWeightWarning = (netKg: number, containers = 1): string | null => {
  const n = Number.isFinite(containers) && containers > 1 ? Math.floor(containers) : 1
  const per = netKg / n
  if (!(per > MAX_NET_KG_WARNING)) return null
  return n > 1
    ? `Net weight is about ${Math.round(per).toLocaleString('en-IN')} kg per container (${n} containers), above 30,080 kg. Check it.`
    : 'Net weight is above 30,080 kg for one container. Check it.'
}
/** How many containers a booking has: the types breakdown first, else the number of containers, else 1. */
export const containerCount = (f: { numberOfContainers?: string | number | null; containerTypes?: { n: number }[] | null }): number => {
  const byType = (f.containerTypes ?? []).reduce((a, t) => a + (Number(t.n) || 0), 0)
  if (byType > 0) return byType
  const n = Number(f.numberOfContainers)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1
}

const GSTIN_RE = /^(0[1-9]|[1-2]\d|3[0-8])[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
export const gstinProblem = (v: string): string | null => (!v || GSTIN_RE.test(v.toUpperCase()) ? null : 'A GSTIN is 15 characters, for example 27ABCDE1234F1Z5.')
/** PAN is characters 3 to 12 of the GSTIN. */
export const panFromGstin = (v: string): string => (GSTIN_RE.test(v.toUpperCase()) ? v.toUpperCase().slice(2, 12) : '')
export const emailProblem = (v: string): string | null => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : 'Enter an email like name@company.com.')
export const phoneProblem = (v: string): string | null => (!v || /^\+\d{1,3}[\s-]?\d[\d\s-]{6,14}$/.test(v) ? null : 'Phone needs the country code, for example +91 98200 12345.')
/** Free text pasted from elsewhere: line breaks and runs of spaces become single spaces. */
export const cleanPasted = (v: string): string => v.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ')
export const TEXT_MAX = 255

/** RKS audit F64: a net weight above the gross weight is a slip. Null while either is blank. */
export const netOverGross = (net: unknown, gross: unknown): string | null => {
  const kg = (v: unknown) => { const t = String(v ?? '').replace(/[^0-9.]/g, ''); return t && Number.isFinite(Number(t)) ? Number(t) : null }
  const n = kg(net), g = kg(gross)
  return n !== null && g !== null && n > g ? `the net weight (${n} kg) cannot be more than the gross weight (${g} kg).` : null
}
