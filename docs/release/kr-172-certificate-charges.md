# kr/172-certificate-charges: Freight certificate charges once the freight invoice is out (January change 45)
## What changed
- RKS: a new Local invoice gets the line "FREIGHT CERTIFICATE" by itself once that customer's freight invoice of the booking is out, whether or not a certificate was made. The amount is typed and starts with what that customer paid last time.
- `src/components/invoicing/useCertOnInvoice.tsx`, `src/components/invoicing/InvoiceEditor.tsx`, `src/lib/certCharge.ts`.
## Database
SQL 4094: `_cert_out`, `_cert_freight`; `cert_charge_state` and `_cert_charge_check` changed. A Local invoice without the line, or without its amount, cannot be sent for approval.
## Rules
- The freight invoice counts from the moment it is sent for approval, not as a mere draft.
- Required once: on the first Local invoice of the booking to the same customer. An Additional local invoice, or one to another customer, only offers the line.
- Kinetic keeps the certificate as the trigger. The rule for a made certificate stays as it was at both companies. Invoices already sent or issued are not touched. Closing is not held for it.
## Order
After kr/171. SQL first, then the website.
## Tested
`tests/payments/certificate-charge-db.sql`, release suite; browser as accounts staff at RKS.
## Undo
Revert the merge, then `4094_undo.sql`.
