/** Data-entry rules shared by every booking and party form (spec D1). The server enforces the same rules; these give the message as the person types. */

/** Upper case with no spaces: Agent booking no., MBL no., HBL no. */
export const upperRef = (v: string): string => v.toUpperCase().replace(/\s+/g, '')

/** Container number as typed: upper case, no spaces or dashes. */
export const cleanContainerNo = (v: string): string => v.toUpperCase().replace(/[\s-]/g, '')
/** Spec A11: four letters then seven digits. */
export const CONTAINER_NO_RE = /^[A-Z]{4}\d{7}$/
export const CONTAINER_NO_MESSAGE = 'A container number is 4 letters then 7 digits, for example CSQU3054383.'
export const containerNoFormatProblem = (raw: string): string | null => {
  const no = cleanContainerNo(raw)
  return !no || CONTAINER_NO_RE.test(no) ? null : CONTAINER_NO_MESSAGE
}

/** Gross weight rule (F1 default): net plus 2,500 kg per container, calculated and read-only. */
export const TARE_KG_PER_CONTAINER = 2500
export const grossFromNet = (netKg: number): number => (Number.isFinite(netKg) && netKg > 0 ? netKg + TARE_KG_PER_CONTAINER : 0)
export const MAX_NET_KG_WARNING = 30000
export const netWeightProblem = (netKg: number): string | null => (netKg > 0 ? null : 'Net weight must be above 0.')
export const netWeightWarning = (netKg: number): string | null => (netKg > MAX_NET_KG_WARNING ? 'Net weight is above 30,000 kg for one container. Check it.' : null)

const GSTIN_RE = /^(0[1-9]|[1-2]\d|3[0-8])[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
export const gstinProblem = (v: string): string | null => (!v || GSTIN_RE.test(v.toUpperCase()) ? null : 'A GSTIN is 15 characters, for example 27ABCDE1234F1Z5.')
/** PAN is characters 3 to 12 of the GSTIN. */
export const panFromGstin = (v: string): string => (GSTIN_RE.test(v.toUpperCase()) ? v.toUpperCase().slice(2, 12) : '')
export const emailProblem = (v: string): string | null => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : 'Enter an email like name@company.com.')
export const phoneProblem = (v: string): string | null => (!v || /^\+\d{1,3}[\s-]?\d[\d\s-]{6,14}$/.test(v) ? null : 'Phone needs the country code, for example +91 98200 12345.')
/** Free text pasted from elsewhere: line breaks and runs of spaces become single spaces. */
export const cleanPasted = (v: string): string => v.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ')
export const TEXT_MAX = 255
