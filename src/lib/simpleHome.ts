import { useSharedInvoiceCount } from './invoiceApprovals'
import { simpleInvoicingPath } from '../components/layout/nav'

/** How many invoices wait for the signed-in person: undefined while loading, null when it could not be read. 0, with nothing asked, until the app
    has the Invoice approvals page. Read again when the tab is shown. */
export function useInvoicesToApprove(on: boolean): number | null | undefined {
  const ready = on && simpleInvoicingPath() === '/invoice-approvals'
  const n = useSharedInvoiceCount(ready)
  return ready ? n : 0
}
