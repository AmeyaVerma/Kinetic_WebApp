# RKS invoice approvals: Seema, then Siddharth, then Capt. Khurana (22 Dec 2026)

His words: "invoices will first be approved by seema , then me, then be sent to him for final approval ... he should get a request which
should open the invoice pdf when he clicks, then presses on approve/reject and has the option to out a comment too"; "Invoice will be now
made by sudarshan sent, sent for approval to seema ma'am, then me, then capt rohit. only then will it be finalised"; "you can make a
approval invoice screen for all 3 of us".

## How it works
- Sudarshan makes the invoice and presses **Send ... for approval** on it (this takes the place of Create Tax Invoice while approvals are open).
- Each approver, in order, gets a bell notice, a red number on Finance > Invoice approvals and (where phone notifications are on) a phone
  notice. Tapping opens the invoice PDF with Approve, Reject and an optional comment. Page: `/invoice-approvals` (`?open=<request id>`).
- The third approval makes it final by itself: the RKS2627... number is given then, the figures lock, and Zoho opens for it.
- Rejected: back to whoever sent it, with the comment. Sent again, it starts from Seema.
- Changed after sending (by anyone): the approval is cancelled and it is sent again from Seema. Approvals belong to the exact figures.
- All three approve every invoice, also one that Seema or Siddharth made.
- A Tax Invoice made from an approved proforma with exactly the same figures needs no second round.
- Final invoices from before are untouched. Proformas from before may still go out; their Tax Invoice needs the approvals.

## Where it is enforced (SQL 2660, database, not only the screen)
- Trigger `guard_rks_invoice_approval` on invoices: no Tax Invoice / Credit Note / Debit Note becomes final, nothing goes on the portal and
  nothing goes to Zoho without the three approvals, whichever function or screen asks, Admin included. RKS only (a row in
  `rks_invoice_approval_rules`); Kinetic and Fedrex have none.
- `rks_invoice_approval_send` first does a dry run of `create_tax_invoice` and undoes it, so payment, UTR, KYC, papers, GSTIN and LUT are
  checked before three people are asked. No number is used.
- Who, when and the comment: `rks_invoice_approval_steps`. Nobody can write to it directly.
- PDF of an unapproved invoice prints "NOT APPROVED" across every page, for everyone.

## Switches (one row, `rks_invoice_approval_rules`)
`on_proforma`, `on_tax_invoice`, `on_credit_note`, `on_debit_note`, `proforma_covers_tax`, and the three people. Example:
`update public.rks_invoice_approval_rules set on_proforma = false where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';`

## Order on go-live
Either order is safe: before the SQL the screens look as before (the readers answer nothing); before the code the database refuses
Create Tax Invoice with a message naming the three approvers. Run `2660_proof.sql` in the same rolled-back run first. Undo: `2660_undo.sql`.

## Checked on 22 Dec (sample data, not live)
- Build, types, lint and the repo's offline tests pass. The smoke, roles and booking readback tests need the live test logins and were not run.
- The real screens were run in a page simulator (jsdom) against a throwaway database with SQL 2660, as Sudarshan, Seema, Siddharth and
  Capt. Khurana: send, approve x3 to a numbered final invoice, reject with a comment, send again after a rejection. All pass.
- Not seen in a real browser or on a real iPhone. The pictures are the real page and styles drawn by a print engine, so small positions can differ.

## Go-live, 22 Dec 2026 (Siddharth: "Live, with proformas"; "Yes to both", with the MD's Invoicing page)
1. SQL 2660 without its last insert: the tables and functions do nothing for a company that has no row in `rks_invoice_approval_rules`.
2. `2660_proof.sql` on the live database with that row, rolled back: 13 of 13. Issued invoices, drafts and the number series were the same after.
3. The app from main. 4. Then the row with the three approvers, which switches it on. All four document types are on.
To switch it off without undoing anything: set the `on_...` columns to false, or delete that one row. Full undo: `2660_undo.sql`.
