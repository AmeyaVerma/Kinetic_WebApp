# claude/fedrex-unapproved-pdf

What changed
- Fedrex sales invoice page (src/pages/cfs/CfsInvoice.tsx): the View / Download buttons now show for a proforma that is not approved yet. Before, they were hidden while it waited for approval (`doc && !waits`), though the in-page preview already showed.
- Approving, Send for approval, Edit draft, Paid, Issue tax invoice and Delete stay gated exactly as before.
- The PDF still prints the existing PROFORMA watermark and "Not a tax invoice · for payment". No new "not approved" mark was added.

Who sees it
- Anyone with cfs.invoices.view (the page's route guard). On live, every active Fedrex staff login holds it (checked 31 Dec): Akshay Mokal, Praful Thakkur, Ameya, Capt. Rohit Khurana, D.Sandesh, Siddharth Singh. No customer or agent portal reads cfs_invoices.

Database / functions
- None. The PDF is drawn in the browser from rows staff can already read.

Tested
- Not built locally (no npm install on this branch). One-token JSX change; `waits` is still used elsewhere in the same block.

Undo
- Revert the commit, or promote the deploy before the merge.
