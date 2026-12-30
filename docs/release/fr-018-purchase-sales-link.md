# fr/018-purchase-sales-link (Fedrex): purchase bills and sales invoices linked

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** Asked for by Siddharth on 30 Dec 2026: the purchase and sales linking of RKS in Fedrex. Built on `fr/017-invoice-approval`: 013 to 017, then this, with main 0d249362.

No RKS, Kinetic or shared file is changed. The approval page uses the RKS side-by-side view as it is.

## What changed
- A purchase bill is linked to its sales invoice by itself when the job order has one sales invoice, or when the bill names containers that are on it. With several sales invoices and no container on the bill, a person picks.
- Sales invoice: "Purchase bills with this sale", with upload, pick, open the paper, unlink, and bought, sold and margin before GST, per charge when opened. "Sold below cost" and "Bought, not on the sale" are marked.
- A bill uploaded there gets the job order of the sale. If the paper belongs to another job order, the form says so.
- A bill without a job order, picked on a sale, goes onto that job order.
- Purchase bill: shows its sales invoice, or a link to make the proforma. The bills list has the column and the filter "Sale not made".
- Sales invoices: filter "No purchase bill".
- Approver: one line with bought, sold and margin, and the purchase paper beside the proforma.
- Home and the bell: "Purchase bills without a sale", "Invoiced, purchase bill not in".
- A job order cannot be closed without a purchase bill, or while one waits for approval. Rejected bills do not count.
- Only people who may see purchase bills see any of this. The yard does not.

A bill on several sales invoices: each counts the lines for its own containers; lines without a container are split equally. No amount on any bill or invoice is changed.

## Database: `3917_fedrex_purchase_sales_link.sql`
Table `cfs_bill_sales`, functions `cfs_bill_links`, `cfs_bill_link_choices`, `cfs_bill_link_set`, `cfs_link_gaps`, a trigger on bills, invoices and invoice containers, two new checks in `cfs_jo_a_close_guard`. It links the bills already there. Proof: `supabase/proofs/3917_proof.sql`.

## Going live, in order
013 to 017 first. Then SQL 3917 and the website straight after. No server function.

## Tested
- `tests/cfs/cfs-db.sh`: forward, back, forward, and the rules (linked by itself, two lots, by hand, unlinked stays unlinked, moved bill, deleted proforma, closing, rights, another company).
- Unit test of the comparison: `tests/cfs/money.test.mjs`.
- Click-through on a built copy with made-up data as maker, both approvers and the yard, computer and phone width.
- The click-throughs of 013 to 017 again, tsc, quick release checks.
- Not tested: live data, a real phone.

## Undo
The website before it, then `3917_undo.sql`. The links are lost; bills, invoices and the job order a bill was put on stay.
