import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Booking } from '../../lib/types'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { hblToOpen, type HblFile } from '../../lib/klHblOpen'
import { toast } from '../ui/Toast'

/**
 * "Make HBL draft", "Release House BL" and the rest at the top of an NVOCC booking open that House BL's own page. With several that wait, or when it could not
 * be made, the list of the booking's BLs comes into sight instead (`list`, with the lifecycle step they stand on).
 */
export function useOpenHbl(booking: Booking): (key: string, list: (step: string) => void) => Promise<void> {
  const nav = useNavigate(), me = useCurrentUser()
  return useCallback(async (key, list) => {
    const step = booking.direction === 'Import' ? 'lc_hbl_issued' : 'lc_hbl_draft_sent'
    if (!booking.dbId) { list(step); return }
    const { data, error } = await supabase.from('bls').select('id, role, status').eq('booking_id', booking.dbId)
    if (error) { list(step); return }
    const to = hblToOpen((data as HblFile[] | null) ?? [], key)
    if (to === 'list') { list(step); return }
    let id = to
    if (id === 'make') {
      const { addKlBl } = await import('./bl/useKlBl')
      const r = await addKlBl(booking, 'House', me?.name ?? null)
      if ('error' in r) { toast(r.error); list(step); return }
      id = r.id
    }
    nav(`/nvocc/${encodeURIComponent(booking.id)}/bl/${id}`)
  }, [booking, me?.name, nav])
}
