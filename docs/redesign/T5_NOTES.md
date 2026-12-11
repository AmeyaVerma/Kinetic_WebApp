# T5 Finance & network: notes (DEV 25, branch redesign/finance, local, nothing pushed)

## Done (all build-clean, one commit each)
- 14 Rates: `components/finance/RatesTab.tsx` (one table, INR totals, Add charge, Use lane rates; lock page for staff).
- 13 Booking invoicing: `components/finance/BookingInvoicingTab.tsx` (freight USD / local INR cards, cost Admin only, Push to Zoho, Preview PDF; staff see charge/qty/status only). Wraps the old InvoicingPanel as "All documents".
- 17 Invoicing hub (AccountsPage, RKS): 4 count cards (amounts for Admin/Accounts), tabs Invoices / Exchange rates / Zoho sync / Deleted.
- 18 Exchange rates (`FxRatesPage`): USD EUR AED GBP SGD, source, real name + time, weekends dash, missing-today notice.
- 19 Zoho sync (`ZohoSyncPage`): Failed/Waiting/Queued/Synced, Push all waiting, Retry failed.
- 20 SOA option B: `/soa` hub (RKS), `/soa/party/agent|customer/:id` statements, 5-step stepper, Mark as sent, customer A4 print. Old SOA reports at `/soa/reports`; month matching page unchanged.
- 21/22 Agents list columns and detail tabs/counts; 23 Customers (no credit limit, staff overdue count + clearance, top lanes, profit this year Admin); 24 Approvals; 25 Reports (`ReportsV2`); 26 Master data groups + gap flags; 30 Bin (days left, no hand purge, lock page).

## Mounting (for DEV 24 at merge)
- `import { RatesTab } from '../components/finance/RatesTab'` props `{ shipmentDbId, canEdit, agentId, agentName, direction, onPrefill }` (same values FfDetailPage gives RatesPanel); replaces the RatesPanel block in the Rates tab.
- `import { BookingInvoicingTab } from '../components/finance/BookingInvoicingTab'` props identical to `InvoicingPanel` `{ onHold, booking, ff, partyId, prefill, lane }`; replaces `<InvoicingPanel .../>`. For staff render it even when they cannot see invoices (it shows charge, qty, status only).

## Not done
- **T3 must mount** `RatesTab` (Rates tab) and `BookingInvoicingTab` (same props as InvoicingPanel) in FfDetailPage; I did not touch that file.
- Per-line cost column on booking invoices (shown as vendor-bill total only).
- Customer detail: contacts list inline (still a link to Contacts tab); recent activity block.
- Document fee 0: master already warns; "type a fee on the invoice" is possible because invoice lines are editable, no special flow.
- Agent rebate earned count; Team report counts lifecycle ticks (no booking owner exists).
- `PartyCreditLimit` still shown on New booking (T3 file): remove there.
- Dates use existing fmtDate; T1 owns the 08 Dec 2026 format.

## DB requests / migrations (files only, 0630-0635)
Proof NOT run by me: the live-DB rollback call was declined by the permission prompt, and a peer message is not approval to retry it. DEV 24 (or Ameya, by approving the prompt) to run each as begin ... rollback and check Kinetic/Fedrex unchanged, then apply after Ameya's yes. Status: written, NOT yet "ready to apply".
- 0635 fx_rates write policy: Admin or the home.fx_rate.use tick (acc_gate); Kinetic/Fedrex keep the role rule.
- 0630 fx_rates.source. 0631 invoices.zoho_last_error(+_at) and zoho_note_failure(). 0632 soa_months sent_*, soa_customer_months (RLS Admin), soa_mark_sent(), soa_customer_step(). 0633 rks_agent_list_stats(). 0634 rks_customer_staff_stats().
- Pages degrade if a migration is missing (fx save retries without source; stats RPCs just return no extra figures), but Zoho failure reasons and customer SOA steps need theirs.
- For DEV 24 (T4): fx_rates write policy is role admin/finance; switch to the fx tick (`home.fx_rate.use`) so Chitra and Sudarshan with the tick can enter. Money columns still shown by role/ticks, not `money_visible()` yet: swap when views exist.
- Bin restore has no 90-day limit in DB (restore any time); UI shows days left only.

## Questions
- Fx proof file is still required by the server (0233); keep it?
- Customer SOA "Matched" is a manual press; auto-match when every invoice is paid?

## Restyle (item 4) final state
- Finance components (Fx, Zoho, counts, Booking invoicing, Rates, Reports V2, SOA hub/statement/stepper) use PageHeader, StatCard, Chip, SkeletonRows, LockPage, AdminOnlyTag and the token classes. No hex colours in `src/components/finance`.
- Existing pages (Accounts, Agents, Customers, Approvals, Reports, Master data, Bin) keep their own layout with the structure changes above; legacy `StatKpi` calls still pass old `tint`/`color` hex props, which the shared StatKpi ignores. Not converted to StatCard.
- Not done: DataTable swap on existing tables (they keep their own table markup); no visual check in browser in dark mode.
- Migrations 0630-0635 remain unproved and unapplied (left to DEV 24 and Ameya). Mounting of RatesTab / BookingInvoicingTab is left to DEV 24 / T3. Nothing pushed.

## Existing pages pass (second restyle)
Accounts, Agents (+detail), Customers (+360), Approvals, Reports, Master data, Bin: PageHeader headers, old classes mapped to token classes, hex `tint`/`color` props removed from every StatKpi call (T1's StatKpi still declares the unused optional props; T1 can drop them). Behaviour unchanged. Not done: DataTable swap (these tables have row selection, inline detail and expanders, so I kept their markup); no browser check in dark mode. Build passes, nothing pushed.
