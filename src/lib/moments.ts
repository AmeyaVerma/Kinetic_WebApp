import { create } from 'zustand'
import { motionOn } from './motionKit'
import { supabase } from './supabaseClient'

/**
 * Step animations (Siddharth, 23 Dec): one short drawing when a real step is saved, then it goes. Called only after the save went through;
 * nothing waits for it, it never blocks a click, and with Reduce motion on it does not show (the usual message still does).
 */
export type MomentKind = 'booked' | 'approved' | 'mailed' | 'gatein' | 'gateout' | 'emptied' | 'sent' | 'unlocked'
export interface Moment { id: number; kind: MomentKind; title: string; sub?: string }
export const useMoments = create<{ now: Moment | null }>(() => ({ now: null }))
export const MOMENT_MS = 2100
let n = 0
let timer: ReturnType<typeof setTimeout> | undefined
export function playMoment(kind: MomentKind, title: string, sub?: string) {
  if (!motionOn()) return
  n += 1
  clearTimeout(timer)
  useMoments.setState({ now: { id: n, kind, title, sub } })
  timer = setTimeout(() => useMoments.setState({ now: null }), MOMENT_MS)
}

/** Booking created: reads the new booking's number for the card; if it cannot be read, the card shows without it. */
export function playBooked(title: string, table: 'ff_shipments' | 'bookings', id: string) {
  if (!motionOn()) return
  // the NVOCC wizard hands over the booking number itself, so there is nothing to look up
  if (!/^[0-9a-f-]{36}$/i.test(id)) { playMoment('booked', title, id); return }
  const col = table === 'bookings' ? 'booking_ref' : 'ref'
  void Promise.resolve(supabase.from(table).select(col).eq('id', id).maybeSingle())
    .then(({ data }) => playMoment('booked', title, (data as unknown as Record<string, string | null> | null)?.[col] ?? undefined), () => playMoment('booked', title))
}
