# claude/fedrex-tariff-needs-customer (Fedrex only)

Asked by Ameya, 31 Dec 2026: "For fedrex, why does it show not linked to a customer, ALL CUSTOMER TARRIFS should be linked to a customer when made. Fix it"

**State: on the branch, not live. Waits for Ameya's yes to go live.** Customer picks: Ameya, 31 Dec: "For each one, add a customer", names in capitals.

## Why it happened
The app's own forms (Tariffs, + New tariff; Customers, Tariff; copy a tariff) always save a customer. The four tariffs without one were made on 10 Dec by `scripts/fedrex-import.mjs` from the quotations: it looked the customer up by the first two words and saved no customer when none matched. They are MSWC v1, active, used by no job order:
- Movement Hub Logistics (no such customer in the master)
- BLR Logistics (no such customer in the master)
- Vardhaman Shipping (master has VARDHMAN SHIPPING SERVICES, which already has its own MSWC tariff made 29 Dec, and Vardhman Shipping & Transport Co)
- Vardhaman Shipping: Imagine Marketing special (no Imagine Marketing customer)

## What changed
- SQL `3921_fedrex_tariff_needs_customer.sql`: trigger `cfs_tariffs_needs_customer` refuses a customer tariff without a customer (insert, or taking the customer off). Storage tables for every customer (`standard_for`) are not touched. "Edit rates" on an unlinked tariff still works; "New version" of one stops until it is linked. New RPC `cfs_link_tariff(tariff, customer)` links every version of an unlinked tariff; refused when the customer already has a running tariff for that CFS. No rows are changed by this file.
- `src/pages/cfs/CfsTariffs.tsx`: an unlinked tariff shows an amber line with "Link to a customer" (customer picker, + add from Zoho as in New tariff).
- `scripts/fedrex-import.mjs`: a tariff is made only for a customer matched on its full name; otherwise skipped and named.
- Shared code: none. Only Fedrex's `cfs_tariffs` and the Fedrex tariffs page. RKS and Kinetic are not touched.

## Order
1. `3921_fedrex_tariff_needs_customer.sql` as one transaction, before the website.
2. `supabase/proofs/3921_proof.sql`: every row true, except the last until the four are linked.
3. Website (main).
4. `3921_links.sql` as one transaction: adds MOVEMENT HUB LOGISTICS, BLR LOGISTICS, VARDHAMAN SHIPPING and IMAGINE MARKETING as customers added in the ERP (zoho_id `ERP-3921-1..4`, no Zoho contact) and links each tariff to its own. The three plain tariffs take the capital name; the Imagine Marketing one keeps its label. It prints the four links. Then the last proof row is true too.

## Tested
- Local Postgres 16 with stub tables: unlinked insert refused, storage table insert allowed, rate edit on an unlinked tariff allowed, taking a customer off refused, link refused for a customer with a running tariff, refused for a storage table, refused twice, allowed once; undo then run again works; a second run stops.
- `3921_links.sql` on a local copy of the four rows: four customers made and linked; a second run stops; its undo puts all back. No customer of these four names exists on live (checked 31 Dec).
- Page compiles (TypeScript transpile, no errors). Full typecheck and tests not run (no `npm ci` in this session).
- Not tested: the page signed in.

## Undo
Previous Vercel deployment, then `3921_undo.sql`, then `3921_links_undo.sql` (puts the four tariffs back to no customer and their old names and removes the four customers; stops if one is already used).
