/**
 * Kept free of React and the database so tests/portal can load it. Every key here must be in kl_customer_lifecycle_keys()
 * (SQL 1650), which is what actually limits what leaves the database.
 */
export interface LcStepRow { step_key: string; done_at: string | null; boxes_done: number | null; boxes_total: number | null; planned_on: string | null }

/** The customer's view of the 18 Dec Kinetic lifecycle, in their words. Internal steps never reach the page (SQL 1650 list). */
export const EXPORT_LC: [string, string][] = [
  ['lc_booking_received', 'Booking received'], ['lc_carrier_confirmed', 'Booking confirmed'], ['lc_vessel_fixed', 'Vessel and ETD fixed'],
  ['cro_issued', 'Release order issued'], ['gate_out', 'Empty picked up'], ['stuffing_done', 'Stuffed'], ['gate_in', 'Gated in at port'],
  ['lc_si', 'SI received'], ['lc_vgm', 'VGM received'], ['lc_sb_leo', 'Shipping bill and LEO'],
  ['lc_hbl_draft_sent', 'HBL draft sent to you'], ['lc_hbl_draft_approved', 'HBL draft approved'],
  ['vessel_load', 'Loaded on vessel'], ['vessel_sailed', 'Sailed'], ['lc_onboard_sent', 'On-board confirmation sent'], ['tranship', 'Transhipment'],
  ['lc_freight_invoice', 'Freight invoice sent'], ['lc_local_invoice', 'Local invoice sent'], ['lc_payment_received', 'Payment received'],
  ['lc_hbl_released', 'HBL released'], ['discharge', 'Discharged at destination'], ['delivery', 'Delivered'], ['empty_return', 'Empty returned'],
]
export const IMPORT_LC: [string, string][] = [
  ['lc_origin_confirmation', 'Booking confirmed'], ['vessel_load', 'Loaded at origin'], ['vessel_sailed', 'Sailed'], ['tranship', 'Transhipment'],
  ['lc_eta_updated', 'ETA updated'], ['lc_hbl_issued', 'HBL issued'], ['lc_can_sent', 'Arrival notice sent'], ['vessel_arrived', 'Vessel arrived'],
  ['discharge', 'Discharged, free days start'], ['port_out', 'Out of port'], ['cfs_in', 'At the CFS'], ['cfs_out', 'Out of the CFS'],
  ['lc_freight_invoice', 'Freight invoice sent'], ['lc_local_invoice', 'Local invoice sent'], ['lc_payment_received', 'Payment received'],
  ['lc_do_released', 'DO released'], ['delivery', 'Delivered'], ['empty_return', 'Empty returned, free days stop'],
]

export function lifecycleSteps(direction: string, data: LcStepRow[]) {
  const by = new Map(data.map((r) => [r.step_key, r]))
  const list = (direction === 'Import' ? IMPORT_LC : EXPORT_LC).filter(([k]) => k !== 'tranship' || by.has(k))
  return list.map(([key, label]) => ({ key, label, row: by.get(key) ?? null }))
}

