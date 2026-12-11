# T5 Finance & network: notes (DEV 25, branch redesign/finance, local, nothing pushed)

## Done (all build-clean, one commit each)
- 14 Rates: `components/finance/RatesTab.tsx` (one table, INR totals, Add charge, Use lane rates; lock page for staff).
- 13 Booking invoicing: `components/finance/BookingInvoicingTab.tsx` (freight USD / local INR cards, cost Admin only, Push to Zoho, Preview PDF; staff see charge/qty/status only). Wraps the old InvoicingPanel as "All documents".
- 17 Invoicing hub (AccountsPage, RKS): 4 count cards (amounts for Admin/Accounts), tabs Invoices / Exchange rates / Zoho sync / Deleted.
- 18 Exchange rates (`FxRatesPage`): USD EUR AED GBP SGD, source, real name + time, weekends dash, missing-today notice.
- 19 Zoho sync (`ZohoSyncPage`): Failed/Waiting/Queued/Synced, Push all waiting, Retry failed.
- 20 SOA option B: `/soa` hub (RKS), `/soa/party/agent|customer/:id` statements, 5-step stepper, Mark as sent, customer A4 print. Old SOA reports at `/soa/reports`; month matching page unchanged.
- 21/22 Agents list columns and detail tabs/counts; 23 Customers (no credit limit, staff overdue count + clearance, top lanes, profit this year Admin); 24 Approvals; 25 Reports (`ReportsV2`); 26 Master data groups + gap flags; 30 Bin (days left, no hand purge, lock page).

## Not done
- **T3 must mount** `RatesTab` (Rates tab) and `BookingInvoicingTab` (same props as InvoicingPanel) in FfDetailPage; I did not touch that file.
- Per-line cost column on booking invoices (shown as vendor-bill total only).
- Customer detail: contacts list inline (still a link to Contacts tab); recent activity block.
- Document fee 0: master already warns; "type a fee on the invoice" is possible because invoice lines are editable, no special flow.
- Agent rebate earned count; Team report counts lifecycle ticks (no booking owner exists).
- `PartyCreditLimit` still shown on New booking (T3 file): remove there.
- Dates use existing fmtDate; T1 owns the 08 Dec 2026 format.

## DB requests / migrations (files only, 0630-0634)
Proof NOT run: the live-DB rollback test was declined in this session. DEV 24 to run each as begin ... rollback and check Kinetic/Fedrex unchanged, then apply after Ameya's yes.
- 0630 fx_rates.source. 0631 invoices.zoho_last_error(+_at) and zoho_note_failure(). 0632 soa_months sent_*, soa_customer_months (RLS Admin), soa_mark_sent(), soa_customer_step(). 0633 rks_agent_list_stats(). 0634 rks_customer_staff_stats().
- Pages degrade if a migration is missing (fx save retries without source; stats RPCs just return no extra figures), but Zoho failure reasons and customer SOA steps need theirs.
- For DEV 24 (T4): fx_rates write policy is role admin/finance; switch to the fx tick (`home.fx_rate.use`) so Chitra and Sudarshan with the tick can enter. Money columns still shown by role/ticks, not `money_visible()` yet: swap when views exist.
- Bin restore has no 90-day limit in DB (restore any time); UI shows days left only.

## Questions
- Fx proof file is still required by the server (0233); keep it?
- Customer SOA "Matched" is a manual press; auto-match when every invoice is paid?
