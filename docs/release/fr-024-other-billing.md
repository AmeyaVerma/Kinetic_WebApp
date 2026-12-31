# fr/024-other-billing (Fedrex): other billing, our own cost on a job order

**Status: waits for Siddharth's yes.** Siddharth, 30 and 31 Dec 2026 ("other booking works just like incentives but we dont show incentives", then "Build other billing").

## What changed
1. **Job order, Invoicing:** an Admin sees the card "Other billing": date, what for, paid to, per container (quantity x rate) or one amount for the job order, paid on, remark. Entries can be edited, or removed with a reason (kept). A closed job order still takes them, a cancelled one does not.
2. **Profit is less by it** wherever an Admin sees profit: Overview of the job order, Sales invoices > Margin (own column), Finance > Profit. In Finance it counts in the year of its date.
3. **Nobody else sees it.** The database gives the rows to an Admin only, no tick on the access page changes that. It is on no invoice, statement or paper. Staff no longer have the lifecycle step "Other billing" (their steps are numbered 1 to 19); for an Admin it ticks by itself when there is an entry.

"Purchase bills with this sale" shows bought, sold and margin to staff as before, without other billing.

## Shared files
`tests/access/preview-writes.txt` only (two names added, and `cfs_link_tariff`, which SQL 3921 of 31 Dec left out; `tests/release/fedrex.json` and `tests/cfs/cfs-db.sh` take in 3921 too).
`3921_links.sql` and its undo (Ameya's one-time data step, already run on live) moved unchanged from `supabase/migrations` to `supabase/data`: the release check allows one file per number. RKS and Kinetic unchanged.

## Database: `3922_fedrex_other_billing.sql`
New table `cfs_other_billing`, new functions `cfs_other_billing_save` and `cfs_other_billing_remove`. Nothing existing is changed. Proof: `supabase/proofs/3922_proof.sql`.

## Going live, in order
SQL 3922, then the website.

## Tested
`tests/cfs/cfs-db.sh` (forward, back, forward, every rule), `tests/cfs/tariff.test.mjs`, tsc, quick release checks, click-through as Admin and staff on a built copy with made-up data, phone size. Not tested: live data, a real phone.

## Undo
The website before it, then `3922_undo.sql`; it stops while there are entries.
