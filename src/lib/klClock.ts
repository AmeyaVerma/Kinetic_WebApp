import { useAuthStore } from '../store/useAuthStore'
import { companyKindOf } from './companyKind'
import { fmtDateTime } from './dates'

/**
 * 18 Dec tidy-up (Kinetic): one time format, 24-hour, everywhere at Kinetic (Readiness showed "05:53 pm"). Shared screens that print a
 * time through the browser's own clock keep it at RKS and Fedrex (each call passes its old way as `legacy`); at Kinetic they get
 * 24-hour India time. Not a hook, so it also works in plain functions and outside React.
 */
export function kineticOpen(): boolean {
  const s = useAuthStore.getState()
  return companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name) === 'kinetic'
}

/** "17:53" in India time. */
export function clock24(v: string | number | Date): string {
  const d = v instanceof Date ? v : new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
}

/** A time of day: 24-hour at Kinetic, the caller's old format elsewhere. */
export const timeAt = (v: string | number | Date, legacy: () => string): string => (kineticOpen() ? clock24(v) : legacy())
/** A date and time: "18/12/2026 17:53 IST" at Kinetic, the caller's old format elsewhere. */
export const dateTimeAt = (v: string | number | Date, legacy: () => string): string => (kineticOpen() ? fmtDateTime(v) : legacy())
