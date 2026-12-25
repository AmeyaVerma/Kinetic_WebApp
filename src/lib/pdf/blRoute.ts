import type { Booking } from '../types'

/*
 * The BL boxes that are worked out rather than copied from the booking: consignee and notify (the booking form's ticks),
 * and vessel, voyage and place of transhipment (the vessel legs). No imports beyond types, so tests can run it with plain node.
 */

/**
 * The place of issue from a port of loading: the name without the country or
 * a trailing "PORT" ("JEBEL ALI ,UAE" -> "JEBEL ALI", "SOHAR PORT" -> "SOHAR").
 */
export function placeOf(port: string | null | undefined): string {
  return (port ?? '')
    .split(/[,(]/)[0]
    .replace(/\s+PORT\s*$/i, '')
    .trim()
    .toUpperCase()
}

/**
 * The consignee box. The booking's "To order" tick wins: the box says TO ORDER even if the text was later changed to a
 * party, unless the text already starts with TO ORDER (e.g. "TO ORDER OF HDFC BANK"), which then prints as written.
 */
export function consigneeBox(booking: Booking): string {
  const text = (booking.consignee ?? '').trim()
  if (booking.consigneeToOrder && !/^to\s+order\b/i.test(text)) return 'TO ORDER'
  if (/^to\s+order$/i.test(text)) return 'TO ORDER'
  return text
}

/** The notify box. The "Same as consignee" tick prints SAME AS CONSIGNEE, whatever text is left in the field. */
export function notifyBox(booking: Booking): string {
  const text = (booking.notifyParty ?? '').trim()
  if (booking.notifySameAsConsignee || /^same\s+as\s+consignee$/i.test(text)) return 'SAME AS CONSIGNEE'
  return text
}

/**
 * Vessel, voyage and place of transhipment.
 *
 * With vessel legs, the vessel box is the FIRST leg: the vessel that loads at the port of loading, the one the shipper's cargo
 * goes on board. Each later leg loads at a transhipment port; those ports print in the route box ("JEBEL ALI", or
 * "JEBEL ALI / SALALAH" for two). Without legs the booking's own vessel and voyage print, as before.
 */
export function vesselAndRoute(
  booking: Booking,
  portNames: Record<string, string> = {},
): { vessel: string; voyage: string; transhipment: string } {
  const legs = (booking.vesselLegs ?? []).filter((l) => (l.vesselName ?? '').trim() !== '')
  const first = legs[0]
  const vessel = (first?.vesselName || booking.vesselName || '').trim().toUpperCase()
  const voyage = (first ? first.voyageNo || '' : booking.voyageNo || '').trim().toUpperCase()
  const places = legs
    .slice(1)
    .map((l) => (l.portId ? placeOf(portNames[l.portId] ?? '') : ''))
  // A later leg with no port cannot be printed as a place; leave the box empty so the issue check stops it.
  const transhipment = places.length && places.every(Boolean) ? [...new Set(places)].join(' / ') : ''
  return { vessel, voyage, transhipment }
}

/** True when the booking is transhipped (the flag, or more than one vessel leg). */
export function isTranshipped(booking: Booking): boolean {
  return booking.transhipment === 'Yes' || (booking.vesselLegs ?? []).filter((l) => (l.vesselName ?? '').trim()).length > 1
}

