import { loadRatesMissing } from '../../lib/ratesMissing'
import { loadUnbilled, UNBILLED_RULE } from '../../lib/unbilled'
import { isLive, type OpsBooking } from './data'
import { loadMonthIds } from './monthFigures'

/**
 * F168: a Home figure opens only the bookings it counts. The address says which (?only=nohbl) and the Bookings list shows those, with the rule
 * written above them. The same functions make the count on Home and the list, so the two always agree.
 */
const sea = (b: OpsBooking) => isLive(b) && b.mode !== 'Air' && b.mode !== 'Road'
export const noHbl = (b: OpsBooking) => sea(b) && !b.hbl.trim()
export const noMbl = (b: OpsBooking) => sea(b) && !b.mbl.trim()
export const noVessel = (b: OpsBooking) => sea(b) && (!b.vessel.trim() || !b.voyage.trim())

export interface Focus { title: string; rule: string; test?: (b: OpsBooking) => boolean; ids?: (all: OpsBooking[]) => Promise<Set<string> | null> }
export const FOCUS: Record<string, Focus> = {
  nohbl: { title: 'No HBL no.', rule: 'Open sea bookings with no HBL number.', test: noHbl },
  nombl: { title: 'No MBL no.', rule: 'Open sea bookings with no MBL number.', test: noMbl },
  novessel: { title: 'No vessel or voyage', rule: 'Open sea bookings where the vessel or the voyage is not entered.', test: noVessel },
  month: { title: 'New bookings this month', rule: 'Bookings requested this month, open and closed. The request date counts, or the day it was made when that is blank.', ids: loadMonthIds },
  unbilled: { title: 'Unbilled', rule: UNBILLED_RULE, ids: async () => { const r = await loadUnbilled(); return r && new Set(r.map((x) => x.booking_id)) } },
  rates: { title: 'Buy, sell or freight terms missing', rule: 'Open bookings, not on hold, where buy, sell or the MBL freight terms are not entered. Open a booking: Rates is at the foot of its Overview.', ids: async () => { const r = await loadRatesMissing(); return r && new Set(r.map((x) => x.booking_id)) } },
}
export const focusLink = (k: keyof typeof FOCUS) => `/freight?only=${String(k)}`
