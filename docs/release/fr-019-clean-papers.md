# fr/019-clean-papers (Fedrex): every paper clean, like the invoice

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** Asked for by Siddharth on 30 Dec 2026. Built on `fr/018-purchase-sales-link`. Website only, no database change, no server function.

No RKS, Kinetic or shared file is changed (the invoice layout and the receipt layout they share are used as they are).

## What changed
- One heading, one red table and one foot on all papers: job order, NOC for gate pass, NOC to DRT, 30/60/90 day notice, deposit and advance receipt, refund voucher, statement of account. From page 2 on: small logo, title and number.
- A field nobody typed is left out: no dash and no empty label. A column that is empty for every container is left out.
- Nothing said twice: GSTIN and PAN only under the company name, the closing balance no more in a box of its own, way of delivery once unless it differs per container.
- Sizes are written 1x20', 1x40'. "Weight" is "Gross weight".
- NOC to DRT: CONCOR's words unchanged, in the same order. Only the look and the size format changed.
- Credit note: its own four terms. It no longer asks for payment by NEFT.
- Receipts and the statement need no signature and say so. Papers that are signed keep their places to sign.
- No text meant for the office on a customer's paper ("as per Settings"). Without bank details the invoice says whom to ask.
- PDF of a list: logo, title, red heading, page numbers.
- Bug mended: on a long container list one row could be torn over two pages.

## Tested
- `tests/cfs/papers.test.mjs`, `tests/cfs/print-list.test.mjs`.
- Every paper drawn with made-up data, short and long (60 containers), and looked at: `scripts/render-fedrex-docs-sample.tsx`.
- Click-throughs of 015, 016, 017 and 018 again on a built copy; tsc; quick release checks.
- Not tested: a real printer, live data.

## Going live
After 013 to 018. Website only.

## Undo
The website before it.
