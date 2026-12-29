import { bookingListOpen, useAccess } from '../../lib/access'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'

/** Where "back" on an NVOCC booking goes: the list, or Home for somebody the list is not open to (Accounts and the containers person open one booking at a time). */
export function useNvoccBack(): { to: string; label: string } {
  const access = useAccess(), viewAs = useAuthStore((s) => s.viewAsRole), role = String(useCurrentUser()?.role ?? '')
  return viewAs || !access.loaded || bookingListOpen('nvocc', role, access) ? { to: '/nvocc', label: 'NVOCC bookings' } : { to: '/home', label: 'Home' }
}
