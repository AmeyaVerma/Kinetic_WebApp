# kr/071 Next steps and links

Every line on Home and every button at the top of a booking says what is really open, and opens the place where that person can do it. RKS and Kinetic.

## What changed

**Home**
- A booking that is billed already no longer says "Make our invoice". It says "Connect 3 line invoices to (the sales invoice)" and opens Invoicing with one button that connects them. Nobody makes the same invoice twice. The count of "sales invoices yet to be made" leaves these out. A proforma counts as the bill too; while it waits for approval nothing is asked.
- Kinetic: a booking with a proforma names its own next step: send it for approval, waiting for approval, sent back, or waiting for payment. The button opens that proforma. If the proforma is for the other part, the missing part is still asked for. A proforma from the old system counts as paid, so it asks for its Tax Invoice and never for approval.
- "Send the arrival notice" opens the arrival notice itself.
- DO release has one meaning on Home, the report, MNR and the booking: a container that is out while nobody ticked the release reads "Out, release not ticked".
- A booking number that is only free to reuse is no longer counted in Reports or asked for its papers.

**Booking**
- RKS and Kinetic freight: a tick whose mandatory paper is not uploaded asks once (Upload, Tick anyway, Cancel). A ship ticked as sailed before its ETD asks for a short reason. The tick is still possible; the step then says that the paper is not uploaded.
- Taking away "DO received" asks about the DO release that is ticked on top of it.
- A booking that goes on to an ICD has the steps "(ICD) in" and "(ICD) out", ticked from the ICD dates. A CFS booking is unchanged.
- Kinetic NVOCC: freight and local invoice cannot be ticked while no such invoice exists. "IGM filed" without a number and "Payment received" without a sales invoice ask for a short reason.
- Kinetic NVOCC: after a release before payment, an invoice nobody made stays named in "What is left" and when closing.
- A container that is out while no DO is received or released gets an amber line.
- The House BL buttons open the House BL itself. Pressing "Make" twice makes one House BL, not two. "Release the DO" and "DO not released" bring the step into sight.
- No job order can be sent when the final port is not Nhava Sheva; the page says why, and the database refuses it too.
- "Send to customer" also marks the invoice sent on the Lifecycle.
- A new BL file shows at once, while it is still being read.
- The MD's "Release DO" also says when the DO is not received from the line and asks for a reason. The page no longer says that the release BL was received because of the release. "Open full booking" leads to the page where the work can be done.

**Links that led nowhere**
- Reports opens the finance reports for Accounts. The back link of a Kinetic booking goes to Home for those who have no booking list. The KYC checklist, "Change on Shipment", "Make" for an invoice and the invoice ticks show only to those who can use them; the others read who does it. An invoice found in search opens as that invoice. The old Quotations address opens Enquiries.
- The DO desk says "mark it arrived first" while the ship is on its way (not marked arrived and the ETA is not here yet). Home uses the same rule.
- Line freight says that Zoho Books is not connected instead of "Admins only".

**Notices**
- An approval notice is marked read as soon as the request is decided. Unpaid notices are only for issued invoices, not for drafts.

## What did not change

- Nobody got or lost a right. Ticks before their paper stay possible (SQL 1120); only the question is new.
- The order of Home, the rule of the freight card, invoice numbers, tax, and the Zoho push.

## Database changes and order

1. `supabase/migrations/4037_next_steps_and_links.sql` first, then the website. The website works without it, with the old words.
2. It changes `sales_yet_to_make`, `_kl_to_invoice`, `record_job_order_mail`, `kl_invoice_step_tick`, `ff_steps_raw`, `ff_recompute_lifecycle`, `ff_step_eff`, `rks_alerts` and `_line_freight_admin` in place: each edit stops with an error if the text it expects is not there, so nothing is half done. If another branch changed one of them first, run this one after it and read the message.
3. New: `_proforma_parts`, `unbilled_proformas`, and one trigger that marks approval notices read.
4. Data: marks the notices of decided requests read, and ticks "(ICD) in" and "(ICD) out" on open bookings whose dates are all in. No other row changes.

## Functions to deploy

None.

## Tested

- `tests/lifecycle/next-steps-db.sql` on a local copy with 4037; 4037, its undo and 4037 again (the nine functions come back the same).
- `tests/home/nextSteps.test.mjs` and the whole of `tests/home/run.mjs`; type check; build.
- In the browser on a local copy, RKS and Kinetic, as Accounts, documents, containers, Admin and MD.

## Not tested

- Real e-mail, Zoho and the customer portal.
- The time a real BL takes to be read.

## Undo

1. Put the website back to the version before.
2. Run `supabase/migrations/4037_undo.sql`. Notices that were marked read stay read; ICD ticks that were made from dates stay.
