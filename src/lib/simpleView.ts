import { useAuthStore } from '../store/useAuthStore'
import { companyKindOf } from './companyKind'
import { useFeature } from './features'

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
 * glance" and approval facts. At Kinetic the same by the switch md_view, with its own Home (components/md/MdHomeKl.tsx); without the switch its simple view
 * is as it was. Screens only: both stay full Admins in the database.
 */
export function useMdView(): boolean {
  const simple = useSimpleView()
  const rks = useAuthStore((s) => companyKindOf(s.companies.find((x) => x.id === s.activeCompanyId)?.name) === 'rks')
  const kl = useFeature('md_view')
  return simple && (rks || kl)
}

/** The extra parts of this person's MD view (memberships.md_parts, SQL 3704), set on Permissions: never by name in the code. */
export type MdPart = 'agents' | 'nvocc' | 'freight' | 'docdrop'
/** `kl`: offered at Kinetic only. RKS has no NVOCC, and its MD Home always holds the SOA card. */
export const MD_PARTS: { id: MdPart; label: string; kl?: boolean }[] = [{ id: 'agents', label: 'Agents and SOA', kl: true }, { id: 'nvocc', label: 'NVOCC, what is going on', kl: true }, { id: 'freight', label: 'Forwarding, what is going on' }, { id: 'docdrop', label: 'Doc Drop' }]
export function useMdParts(): MdPart[] {
  const raw = useAuthStore((s) => s.companies.find((x) => x.id === s.activeCompanyId)?.mdParts)
  return MD_PARTS.filter((p) => raw?.includes(p.id)).map((p) => p.id)
}

/**
 * The bookings list of the simple view. MNR and the menu went live first (Siddharth, 22 Dec: "Put it live" on those two); the list waits for his
 * own yes. Until then Bookings, a booking's page and Home's New booking button stay as they are for everyone. Set to true to switch it on.
 */
export const SIMPLE_BOOKINGS_ON: boolean = true
export function useSimpleBookings(): boolean { return useSimpleView() && SIMPLE_BOOKINGS_ON }
