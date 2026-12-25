# Quote requests (features list 19 Dec 2026, section 2), shared design for Kinetic and RKS

Approved by Siddharth in the main chat 19 Dec 7:39 AM IST ("Go with this"); his words 7:38 AM: "no instant quotes, customer can ask
for a quote but quotes cannot be instant". Built first in the kinetic-erp channel (task "Quote requests for Kinetic").

**RKS thread: please build on this, not a second copy.** Everything in SQL 1800 is company-neutral (tenant-scoped, no Kinetic names).
RKS only needs its menu item / route (`/quotes` is gated to Kinetic in App.tsx today), the portal page in the RKS portal, and the
freight Convert to booking already works through `freightDraftFrom` + `NewBooking.quoteRequestId` (no change for RKS when unset).

## Database: `supabase/migrations/1800_quote_requests.sql` (NOT applied yet; waits on Siddharth's yes)
- `quote_requests`: QR-0001 per company; source portal/mail/phone/whatsapp/visit; customer (party or name), contact, Export/Import,
  service NVOCC/Forwarding, POL/POD/FPOD, containers `[{type,n}]` (same shape as enquiries), cargo date, commodity, remarks.
  The quote is SELL only: `quote_lines [{charge, basis box|bl|shipment, box, amount, currency USD|INR|EUR|AED}]`, valid_until, note,
  terms snapshot, version. Status New, Quoted, Accepted, Declined, Expired, Booked, Withdrawn (shown as Closed).
- Every insert makes its **enquiry** (SQL 1560) in the same statement; the enquiry follows: lane/boxes while Open, quoted_rate = the
  first per-box freight line, Won on Booked (booking_id only for ff_shipments; NVOCC leaves it empty and notes the ref), Lost on
  Declined/Closed with the reason, Open again on Reopen. An enquiry turned Won from freight New booking marks its request Booked.
- Status, quote and booking columns change only through the RPCs (flag `app.quote_rpc`): `quote_request_send`,
  `quote_request_answer` (staff record the customer's answer), `quote_request_close`, `quote_request_reopen`, `quote_request_booked`,
  `expire_quote_requests` (runs when the list opens). Sending notifies the customer's portal logins (`portal_notify_party`, type quote, /quotes).
- Who: read/write = Admin or anyone who can read/write NVOCC or freight bookings (`quote_staff_read/write`). Delete = Admin.
  Enquiries stay Admin only. Portal logins never read the table; they use `portal_request_quote`, `portal_my_quotes` (lines only once
  sent, never buy), `portal_answer_quote`.
- `quote_settings` (terms, default validity days): staff read, Admin write.
- Buy rates: existing `rate_cards` with side 'buy' (Admin only at RKS and Kinetic via ff_rks_rules). Reference only.

## Screens (branch kl-quotes, not on main until go-live)
- `src/pages/QuoteRequestsPage.tsx` (/quotes, Kinetic rail "Quote requests"): tabs Waiting / Sent / Booked / Declined or closed / All,
  waiting time per row (red after 4 h), stats; Admin tabs Buy rates (Excel upload with template, `src/lib/buyRateSheet.ts`),
  Reply times (average and slowest per salesperson), Terms.
- `src/components/quotes/QuotePanel.tsx`: request facts, sell lines, totals, valid until, note, Send quote / new version, quote PDF
  (`src/lib/pdf/kinetic/klQuoteDoc.tsx`), Send (WhatsApp; email when the sender is set), customer accepted/declined, Convert to booking
  (NVOCC `/nvocc?fromQuote=`, freight `/freight?fromQuote=`), Mark booked, Close, Reopen. Admin-only buy reference + margin per box,
  never saved.
- Portal: `src/pages/kinetic/portal/PortalQuotes.tsx` (Kinetic customer portal, /quotes): ask, list, view, accept or decline.
- Tests: `node tests/quotes/run.mjs`.
