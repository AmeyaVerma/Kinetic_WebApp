import { useAuthStore } from '../store/useAuthStore'
import { companyKindOf } from './companyKind'

/**
 * The simple view (Siddharth, 22 Dec 2026), made for the MD: "hes the md, so he just needs to see the reports and quickly search bookings
 * to see their pol etd pod eta and put in the sell thats it".
 *
 * It is a switch on the person's RKS membership (memberships.simple_view, SQL 2650), turned on or off by an Admin on the Permissions page.
 * It only picks which screens open: Bookings is one list with a Rates button, MNR is the ICD pendency report with TEU totals, and Invoicing
 * takes Inbox's place on the menu. It is not a permission: the person stays an Admin and the database is unchanged for them.
 * RKS and Kinetic Admins (Kinetic from the access plan, 22 Dec: Capt. Khurana's Kinetic simple view: NVOCC and freight bookings with Rates,
 * Free days & M&R, Invoicing, Finance, Reports). Everyone else, and anyone at Fedrex, sees the usual screens.
 */
export function useSimpleView(): boolean {
  return useAuthStore((s) => {
    if (s.previewAs || (s.viewAsRole && s.viewAsRole !== 'admin')) return false // a preview shows the previewed person's own screens
    const c = s.companies.find((x) => x.id === s.activeCompanyId)
    const k = companyKindOf(c?.name)
    return !!c?.simpleView && c.role === 'admin' && (k === 'rks' || k === 'kinetic')
  })
}

/**
 * The MD view (mockups 1 and 2, 25 Dec 2026): the simple view at RKS, the same for Capt. Khurana and Seema. Its Home, menu, SOA, "Booking at a
 * glance" and approval facts are RKS only, so Kinetic's simple view stays as it was. Screens only: both stay full Admins in the database.
 */
export function useMdView(): boolean {
  const simple = useSimpleView()
  const rks = useAuthStore((s) => companyKindOf(s.companies.find((x) => x.id === s.activeCompanyId)?.name) === 'rks')
  return simple && rks
}

/**
 * The bookings list of the simple view. MNR and the menu went live first (Siddharth, 22 Dec: "Put it live" on those two); the list waits for his
 * own yes. Until then Bookings, a booking's page and Home's New booking button stay as they are for everyone. Set to true to switch it on.
 */
export const SIMPLE_BOOKINGS_ON: boolean = true
export function useSimpleBookings(): boolean { return useSimpleView() && SIMPLE_BOOKINGS_ON }
