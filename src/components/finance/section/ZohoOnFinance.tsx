import { useAccess } from '../../../lib/access'
import { useFinanceAccess } from './financeAccess'
import { ZohoBankMatching } from '../../invoicing/ZohoBankMatching'
import { ZohoBillMatches, ZohoPaymentQueue } from '../../invoicing/ZohoSuggestions'

/**
 * Card review (Ameya 20 Dec: "i dont want zoho data to be shown anywhere else other than finance"). The Zoho panels that sat on
 * Invoicing (Receipts and ageing: bank lines to match and Zoho's payments against ERP invoices; Payables: Zoho bills with a suggested
 * booking) now live on Finance, for the same people as before: an Admin, or someone with the Zoho box on Invoicing (acc.zoho.use).
 */
function useCanZoho() {
  const a = useFinanceAccess()
  const access = useAccess()
  return a.full || access.can('acc.zoho.use')
}

/** Finance > Invoice payments: Zoho's bank lines and payments against ERP invoices. */
export function ZohoReceiptsOnFinance() {
  if (!useCanZoho()) return null
  return (
    <div className="space-y-4" data-testid="finance-zoho-receipts">
      <ZohoBankMatching />
      <ZohoPaymentQueue />
    </div>
  )
}

/** Finance > Payables: Zoho bills, each with the booking suggested for it. */
export function ZohoBillsOnFinance() {
  if (!useCanZoho()) return null
  return <div data-testid="finance-zoho-bills"><ZohoBillMatches /></div>
}
