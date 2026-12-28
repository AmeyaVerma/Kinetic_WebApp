import { useMemo } from 'react'
import { useKlNav } from './RksSidebar'
import { useSimpleView } from '../../lib/simpleView'
import type { SearchAction } from '../../lib/searchActions'

/** The actions this person may take from the search: the pages of their own menu, and what they may create. Nothing here opens what the menu and the rights keep shut. */
export function useSearchActions(): { actions: SearchAction[]; book: { page: '/freight' | '/nvocc'; label: string }[]; invoice: boolean } {
  const { visible, klVisible, kind, isKl, access } = useKlNav()
  const simple = useSimpleView() // the MD reads, and creates nothing
  return useMemo(() => {
    const menu: { path: string; label: string; alone?: string; labelFor?: Partial<Record<string, string>> }[] = isKl ? klVisible : visible
    const on = (p: string) => menu.some((i) => i.path === p)
    const book: { page: '/freight' | '/nvocc'; label: string }[] = []
    if (!simple && isKl && on('/nvocc')) book.push({ page: '/nvocc', label: 'New NVOCC booking' })
    if (!simple && on('/freight') && access.can(isKl ? 'kbookings.ff_new.use' : 'bookings.new.use')) book.push({ page: '/freight', label: isKl ? 'New freight job' : 'New booking' })
    const invoice = !simple && (access.can('acc.invoice.create.use') || access.can(isKl ? 'kb.invoicing.use' : 'rb.invoicing.use'))
    const actions: SearchAction[] = book.map((b) => ({ id: `new:${b.page}`, title: b.label, subtitle: 'Type a customer after it to fill the customer in', to: `${b.page}?new=1`, also: 'create add booking shipment job ff' }))
    if (!simple && on('/enquiries')) actions.push({ id: 'new:enquiry', title: 'New enquiry', subtitle: 'Opens the enquiry form', to: '/enquiries?new=1', also: 'create add quote' })
    for (const i of menu) actions.push({ id: `open:${i.path}`, title: `Open ${i.alone ?? i.labelFor?.[kind] ?? i.label}`, subtitle: 'Page', to: i.path, also: ALSO[i.path] })
    if (!simple && !isKl && on('/freight') && ['dsr.import.view', 'dsr.export.view', 'dsr.sheets.view'].some((k) => access.can(k))) actions.push({ id: 'open:dsr', title: 'Open DSR', subtitle: 'Bookings, DSR view', to: '/freight?view=dsr', also: 'daily status report arrival sheet' })
    if (!simple && isKl && on('/nvocc')) actions.push({ id: 'open:nv-dsr', title: 'Open DSR', subtitle: 'NVOCC bookings, DSR view', to: '/nvocc?view=dsr', also: 'daily status report' })
    actions.push({ id: 'open:mine', title: 'Open My settings', subtitle: 'Profile, appearance, password, notifications', to: '/my-settings', also: 'dark mode theme password pin' })
    return { actions, book, invoice }
  }, [visible, klVisible, kind, isKl, access, simple])
}

/** Other words people use for a page. */
const ALSO: Record<string, string> = {
  '/fleet': 'mnr containers boxes', '/free-days?tab=repairs': 'mnr m&r damage estimate', '/free-days?tab=tracking': 'mnr freight empty return', '/free-days?tab=seals': 'mnr depot', '/free-days?tab=dnd': 'mnr detention demurrage d&d', '/accounts': 'invoices receipts payables', '/invoice-approvals': 'approve proforma',
  '/bl-approvals': 'approve bill of lading', '/documents': 'documents bl bill lading do manifest tdr', '/delivery-orders': 'do', '/soa': 'statement agents settlement', '/mnr-tracking': 'repair empty return',
  '/reports': 'excel export', '/finance': 'bank profit payments zoho', '/master': 'customers parties ports vessels agents vendors', '/admin/users': 'staff roles access people', '/local-charges': 'thc locals rates', '/company': 'mis', '/hr': 'salary attendance',
}
