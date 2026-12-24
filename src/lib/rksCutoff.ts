/**
 * Export gate-in cut-off (Ameya, 20 Dec 2026): "add a cut off date while adding vessel, only for exports. if container isnt gated in by
 * the cut off, warning is shown". The date is kept in ff_shipments.planned_cy_cutoff (the column the MNR page, its daily list and the bell
 * already read), saved as the end of that day in India so the date never shifts and the cut-off still counts until midnight IST.
 */
import { istDay } from './dates'

/** The cut-off day (YYYY-MM-DD) to save: the end of that day, India time. Empty clears it. */
export const cutoffToSave = (day: string): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T23:59:00+05:30` : null)

/** SI and VGM cut-offs (audit F75) carry the line's own hour; without one the day counts to its end. */
export const cutoffAt = (day: string, time: string): string | null => (cutoffToSave(day) ? (/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? `${day}T${time}:00+05:30` : cutoffToSave(day)) : null)
/** The hour of a cut-off in India time, '' when it is the end of the day. */
export const cutoffTime = (v: string | null | undefined): string => {
  if (!v) return ''
  const t = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date(v))
  return t === '23:59' ? '' : t
}

/** The cut-off day in India time (YYYY-MM-DD), or '' when there is none. */
export const cutoffDay = (v: string | null | undefined): string => (v ? istDay(v) : '')

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)

export type CutoffState = 'none' | 'done' | 'ok' | 'soon' | 'passed'
export interface CutoffCheck { state: CutoffState; day: string; daysLeft: number | null; gated: number; total: number }

/**
 * Where the export stands against its cut-off. `gateIns` is one entry per container (its gate-in date or null); a booking with no
 * containers yet counts as none gated in. Warning from 2 days before (same window as the MNR page), and after the cut-off while any
 * container is still not gated in.
 */
export function checkCutoff(cutoff: string | null | undefined, gateIns: (string | null | undefined)[], today: string): CutoffCheck {
  const day = cutoffDay(cutoff)
  const total = gateIns.length
  const gated = gateIns.filter(Boolean).length
  if (!day) return { state: 'none', day, daysLeft: null, gated, total }
  const left = daysBetween(today, day)
  if (total > 0 && gated === total) return { state: 'done', day, daysLeft: left, gated, total }
  if (left < 0) return { state: 'passed', day, daysLeft: left, gated, total }
  if (left <= 2) return { state: 'soon', day, daysLeft: left, gated, total }
  return { state: 'ok', day, daysLeft: left, gated, total }
}

/** The warning line, or '' when there is nothing to warn about. */
export function cutoffWarning(c: CutoffCheck, fmt: (d: string) => string): string {
  const boxes = c.total === 0 ? 'no containers are added yet' : `${c.total - c.gated} of ${c.total} container${c.total === 1 ? ' is' : 's are'} not gated in`
  if (c.state === 'passed') return `The gate-in cut-off was ${fmt(c.day)} and ${boxes}.`
  if (c.state === 'soon') {
    const when = c.daysLeft === 0 ? 'today' : c.daysLeft === 1 ? 'tomorrow' : `in ${c.daysLeft} days`
    return `The gate-in cut-off is ${when} (${fmt(c.day)}) and ${boxes}.`
  }
  return ''
}
