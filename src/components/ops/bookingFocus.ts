import { loadRatesMissing } from '../../lib/ratesMissing'
import { loadUnbilled, UNBILLED_RULE } from '../../lib/unbilled'
import { KL_SHOW, loadKlList, type KlShow } from '../../lib/klLists'
import { arrivingThisWeek, isLive, sailingThisWeek, type OpsBooking } from './data'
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
/** Kinetic's freight list: the words of klLists in ?view=. No HBL, no MBL, no vessel and this month go by the rules above; the rest come from the database (SQL 3688). */
const listed = (k: KlShow): Focus => ({ title: KL_SHOW[k].title, rule: KL_SHOW[k].rule, ids: () => loadKlList('freight', k) })
export const KL_FOCUS: Record<string, Focus> = {
  nohbl: FOCUS.nohbl, nombl: FOCUS.nombl, novessel: FOCUS.novessel, month: FOCUS.month, unbilled: listed('unbilled'), rates: listed('rates'), noeta: listed('noeta'), cutoff: listed('cutoff'), freedays: listed('freedays'), dates: listed('dates'), repairs: listed('repairs'),
  arriving15: { title: KL_SHOW.arriving15.title, rule: KL_SHOW.arriving15.rule, test: (b) => arrivingThisWeek(b) }, sailing15: { title: KL_SHOW.sailing15.title, rule: KL_SHOW.sailing15.rule, test: (b) => sailingThisWeek(b) },
}
export const focusLink = (k: keyof typeof FOCUS) => `/freight?only=${String(k)}`
