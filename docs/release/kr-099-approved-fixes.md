# kr/099 The approved test fixes in one release (kr/060 to 077), with siddharth's rules of 30 Dec

RKS and Kinetic. Database first, in this order: 4027 to 4042, then 4054; then the website. Each file has its undo. Outside working hours, after a backup.

- Taken out because they were rejected: B1.5, B4.4, B4.18, B5.1, B5.2, B5.8, B7.1.
- New rules (4054): GST 18% or 5% in total, never more than 18% (0% stays for SEZ customers and reimbursed duty, HMF, MPF); a credit note needs an Admin's yes; ocean freight on a note is the sell; no close without the purchase invoice, while not billed, or with a container on the ship; Kinetic NVOCC sell per container.
- Screens: an issued arrival notice changes the booking too; gate-in cut-off with a time; sizes as 20' and 40'; the purchase invoice's photo or PDF beside its details; Kinetic NVOCC discount in %; BL place of issue Mumbai for an Indian POL.
- Not in it: the new look of the documents and ideas A1 to A33 (previews first).

Checked: quick suite 116 green; `rules-30-dec-db.sql` and `freight-from-sell-db.sql` for both companies; full database order rehearsed with 4053 and 4055 before it; RKS and Kinetic walked in the browser, arrival notice issued and the booking followed.
Not tested: mail, Zoho and the GSTIN lookup (off on the copy).
Rollback: website back to the previous release, then the undo files in reverse order.
