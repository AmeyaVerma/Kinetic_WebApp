/** The timeline of a booking (January change 9, SQL 4090): what the database keeps, put into words. Nothing here holds a rate or a profit. */
export type Dates = { etd: string | null; eta: string | null; vessel: string | null }
export interface TlEntry {
  id: string; kind: 'line' | 'agent' | 'booking_no' | 'delay' | 'confirmed' | 'note'; on: string; was: string | Dates | null; now: string | Dates | null; days: number | null
  words: string | null; reason: string | null; /** the reason came with the roll-over */ rolled: boolean; /** from before the timeline was there: nobody was asked for a reason */ old: boolean
  by: string | null; mine: boolean | null; reason_by: string | null
}
export interface TlStep { k: 'enquiry' | 'request' | 'sent' | 'given' | 'sailed' | 'arrived' | 'cancelled' | 'closed'; on: string | null; who?: string | null; line?: string | null; no?: string | null; port?: string | null; vessel?: string | null; why?: string | null; pol?: string | null; pod?: string | null; boxes?: unknown }
export interface Timeline { steps: TlStep[]; entries: TlEntry[] }
export interface TlRow { id: string; on: string | null; title: string; detail: string; tone: 'plain' | 'amber' | 'green' | 'red'; /** a change whose reason is still to be typed */ open?: boolean }

const NAME = { line: 'Line', agent: 'Agent', booking_no: 'Line booking number' } as const
const text = (v: TlEntry['was']) => (typeof v === 'string' ? v : null)
const dates = (v: TlEntry['was']) => (v && typeof v === 'object' ? v : null)
const day = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`
const join = (l: (string | null | undefined)[], by = ', ') => l.filter(Boolean).join(by)

export const isChange = (e: TlEntry) => e.kind !== 'confirmed' && e.kind !== 'note'
/** What still waits for its reason; older changes are not asked for. */
export const needsReason = (e: TlEntry) => isChange(e) && !e.reason && !e.old

export function changeTitle(e: TlEntry): string {
  if (e.kind === 'delay') return `Delayed by ${e.days} ${e.days === 1 ? 'day' : 'days'}`
  if (e.kind === 'confirmed') return 'Customer confirmed the booking'
  if (e.kind === 'note') return e.words ?? ''
  return `${NAME[e.kind]} ${text(e.now) ? 'changed' : 'taken off'}`
}
/** "ETD 09/01/2027 to 13/01/2027", or "MSC to CMA CGM" */
export function changeWas(e: TlEntry): string {
  if (e.kind === 'delay') {
    const a = dates(e.was), b = dates(e.now)
    return join([a?.etd && b?.etd && a.etd !== b.etd ? `ETD ${day(a.etd)} to ${day(b.etd)}` : '', a?.eta && b?.eta && a.eta !== b.eta ? `ETA ${day(a.eta)} to ${day(b.eta)}` : '', b?.vessel && a?.vessel && a.vessel !== b.vessel ? `vessel ${a.vessel} to ${b.vessel}` : ''])
  }
  if (e.kind === 'confirmed') return e.words ?? ''
  return e.kind === 'note' ? '' : text(e.now) ? `${text(e.was)} to ${text(e.now)}` : `Was ${text(e.was)}`
}

/** What happened first when several stand on one day. */
const ORDER = ['enquiry', 'request', 'confirmed', 'sent', 'given', 'line', 'agent', 'booking_no', 'delay', 'note', 'sailed', 'arrived', 'cancelled', 'closed']
export function timelineRows(t: Timeline, boxes: (v: unknown) => string, port: (v: string) => string): TlRow[] {
  const way = (s: TlStep) => join([s.pol && port(s.pol), s.pod && port(s.pod)], ' to ')
  const rows: (TlRow & { o: number })[] = t.steps.map((s) => {
    const r = ((): [string, string] => {
      switch (s.k) {
        case 'enquiry': return ['Enquiry received', join([s.who && `From ${s.who}`, boxes(s.boxes), way(s)])]
        case 'request': return ['Booking request received', s.who ? `From ${s.who}` : '']
        case 'sent': return [s.who ? 'Booking sent to agent' : 'Booking sent to the line', s.who ?? s.line ?? '']
        case 'given': return ['Line booking given', join([s.who, s.no], ' · ')]
        case 'sailed': return [s.port ? `Sailed from ${port(s.port)}` : 'Sailed', s.vessel ?? '']
        case 'arrived': return [s.port ? `Arrived at ${port(s.port)}` : 'Arrived', '']
        case 'cancelled': return ['Booking cancelled', s.why ? `Reason: ${s.why}` : 'No reason given']
        default: return ['Booking closed', '']
      }
    })()
    return { id: s.k, on: s.on, title: r[0], detail: r[1], tone: s.k === 'cancelled' ? 'red' : s.k === 'closed' ? 'green' : 'plain', o: ORDER.indexOf(s.k) }
  })
  for (const e of t.entries) {
    const change = isChange(e)
    rows.push({ id: e.id, on: e.on, title: changeTitle(e), tone: change ? 'amber' : 'plain', open: needsReason(e), o: ORDER.indexOf(e.kind),
      detail: change ? join([changeWas(e), e.reason ? `Reason: ${e.reason}` : e.old ? 'No reason recorded at the time' : 'Reason not given yet'], ' · ')
        : e.kind === 'confirmed' ? join([e.words, `Date entered by ${e.by ?? 'staff'} in the lifecycle`], ' · ') : `Entered by ${e.by ?? 'staff'}` })
  }
  return rows.sort((a, b) => (a.on ?? '9999').localeCompare(b.on ?? '9999') || a.o - b.o)
}
