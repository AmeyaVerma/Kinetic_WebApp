/** Words for the Zoho sales and purchases screens (ZohoByBooking.tsx, the booking card), kept apart so
    tests/zoho/books-sync.test.mjs can check them. */
import { sinceText } from './bankFeedText.ts'

export interface BooksAccess {
  can_view: boolean; admin?: boolean; viewer?: boolean; enabled?: boolean; connected?: boolean; quick_minutes?: number; from_date?: string
  calls_today?: number; daily_call_cap?: number; detail_pending?: number; last_ok_at?: string | null; last_run_at?: string | null
  running?: boolean; last_error?: string | null; last_error_at?: string | null
}

export interface BooksDoc {
  kind: 'invoice' | 'bill'; zoho_id: string; number: string; reference: string; party: string; date: string | null; due_date: string | null
  status: string; currency: string; exchange_rate: number; total: number; balance: number; sub_total: number | null; inr: number
  detail_read: boolean; match_on: string | null; match_state: string; picked_by: string | null; counts: boolean
  ff_id: string | null; ff_ref: string | null; candidates: { id: string; ref: string; customer: string | null }[]
}

const STATUS: Record<string, string> = {
  draft: 'Draft', sent: 'Sent', viewed: 'Sent', unpaid: 'Unpaid', open: 'Open', overdue: 'Overdue', paid: 'Paid', partially_paid: 'Part paid', void: 'Void',
}
export const docStatusLabel = (s: string): string => STATUS[s] ?? (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '')

/** How the document got its booking, in plain words. */
export function matchLabel(d: Pick<BooksDoc, 'match_state' | 'match_on' | 'picked_by'> & { picked_by?: string | null }): string {
  switch (d.match_state) {
    case 'auto': return d.match_on === 'ERP' ? 'Sent from the ERP' : `Matched by ${d.match_on ?? 'reference'}`
    case 'picked': return `Picked by ${d.picked_by ?? 'a person'}`
    case 'suggested': return 'Container match, to confirm'
    case 'ambiguous': return `Fits more than one booking (${d.match_on ?? 'reference'})`
    case 'not_booking': return 'Not a booking document'
    default: return 'No booking found'
  }
}

/** The one line beside Sync now. */
export function booksLine(s: Partial<BooksAccess>, now: number): { text: string; tone: 'ok' | 'quiet' | 'bad' } {
  if (!s.connected) return { text: 'Zoho is not connected (Settings > Zoho).', tone: 'bad' }
  const last = s.last_ok_at ? `Last synced ${sinceText(s.last_ok_at, now)}.` : 'Not synced yet.'
  if (!s.enabled) return { text: `The sync is not switched on yet. ${last} Sync now still works.`, tone: 'quiet' }
  if (s.last_error && s.last_error_at && (!s.last_ok_at || Date.parse(s.last_error_at) > Date.parse(s.last_ok_at))) {
    return { text: `${last} The last try failed: ${s.last_error}`, tone: 'bad' }
  }
  if ((s.calls_today ?? 0) >= (s.daily_call_cap ?? Infinity)) return { text: `${last} Paused until midnight: today's Zoho calls for this sync are used.`, tone: 'bad' }
  if (s.running) return { text: `${last} Reading Zoho now…`, tone: 'ok' }
  const waiting = s.detail_pending ? ` ${s.detail_pending} document${s.detail_pending === 1 ? '' : 's'} still to read in full.` : ''
  return { text: `${last} Zoho is read every ${s.quick_minutes === 60 ? 'hour' : `${s.quick_minutes ?? 60} minutes`}.${waiting}`, tone: 'ok' }
}
