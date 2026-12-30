import { useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Booking } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { hblToOpen, type HblFile } from '../../lib/klHblOpen'
import { toast } from '../ui/Toast'
import { asksFirst } from './bl/AddBl'
import { useAccess } from '../../lib/access'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { useKlBookingGate } from '../../lib/kycBlock'

/**
 * "Make HBL draft", "Release House BL" and the rest at the top of an NVOCC booking open that House BL's own page. With several that wait, or when it could not
 * be made, the list of the booking's BLs comes into sight instead (`list`, with the lifecycle step they stand on).
 */
export function useOpenHbl(booking: Booking): (key: string, list: (step: string) => void) => Promise<void> {
  const nav = useNavigate(), me = useCurrentUser(), access = useAccess(), admin = useIsAdminView(), gate = useKlBookingGate(booking.dbId)
  const mayMake = (admin || access.can('kb.documents.use')) && !gate?.blocked, busy = useRef(false) // a second press never makes a second BL: its number is never used again
  return useCallback(async (key, list) => {
    if (busy.current) return
    busy.current = true
    try {
      const step = booking.direction === 'Import' ? 'lc_hbl_issued' : 'lc_hbl_draft_sent'
      if (!booking.dbId) { list(step); return }
      const { data, error } = await supabase.from('bls').select('id, role, status').eq('booking_id', booking.dbId)
      if (error) { list(step); return }
      const to = hblToOpen((data as HblFile[] | null) ?? [], key, asksFirst(booking, []))
      if (to === 'list') { list(step); return }
      let id = to
      if (id === 'make') {
        if (!mayMake) { list(step); return } // the BL row there says why
        const { addKlBl } = await import('./bl/useKlBl')
        const r = await addKlBl(booking, 'House', me?.name ?? null, { seen: 0 })
        if ('error' in r) { toast(r.error); list(step); return }
        id = r.id
      }
      nav(`/nvocc/${encodeURIComponent(booking.id)}/bl/${id}`)
    } finally { busy.current = false }
  }, [booking, me?.name, nav, mayMake])
}
