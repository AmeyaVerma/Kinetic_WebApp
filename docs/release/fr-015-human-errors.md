# fr/015-human-errors (Fedrex): what a wrong click or a typing mistake could do

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** Built on `fr/014-money`: 013, then 014, then this. From the full test of 28 Dec 2026, F22 to F35.

One shared file is touched: `src/main.tsx` loads `src/lib/backHook.ts`, a listener for the browser's Back that does nothing unless a page asks for it. Only two Fedrex pages do. RKS and Kinetic behave as before.

## What was wrong, and now
- **F22** The same UTR twice on one invoice or bill is refused; so is a second advance or deposit of the same customer with it. The same UTR on another invoice or customer is asked about, because one transfer can pay several. A payment dated before both the job order and the proforma is refused, an advance over a year back too. -500 is no longer saved as 500.
- **F23** Lots together never hold more than the BL. Correct and Remove on each lot, until a NOC is made for it. The box asks for "Packages", not "Reason".
- **F24** A job order on hold keeps its boxes in the yard lists, marked "On hold". The gate stays shut.
- **F25** CFS OUT has "Gone out": finished job orders with their NOC and the Correct button.
- **F26** Text, minus and half packages are refused in words. A BL that is on another job order, and a wrong check digit, are asked about. The same box twice is refused. "Remove" takes a box off a job order, with a reason, while it has no date, NOC, invoice, bill or notice.
- **F27** Changing ETA, ETB, IGM or terminal says first which other job orders are on the voyage. Each gets a history line: from, to, who, where. A job order whose boxes are at the port keeps its ETA and ETB, as the Vessels screen always said.
- **F28** Load from Excel shows what changes on each entry. A customer found by GSTIN keeps its saved name unless "Change the names too" is ticked. A GSTIN on two entries stops the row.
- **F29** A double click makes one job order. Two people or two tabs on one job order: only what each changed is saved; the same field changed by both is asked about.
- **F30** Leaving a job order or a proforma with unsaved work asks first: links, Back, reload, closing the tab. A comment or a hold no longer wipes what was typed.
- **F31** BOE, DO and OOC numbers need a digit; the dates are not in the future; the DO does not end before it starts; OOC is not before the BOE. CFS OUT reads back the day, box and vehicle before it saves.
- **F32** IFSC, account, PAN, phone, mail, PIN, TDS and credit days are checked when they change. A second entry with the same name or GSTIN is asked about. A refusal scrolls into view.
- **F33** An empty, too big or wrong file is refused when picked. A file that fails while a new job order is saved is named on the next page. Lines of an EDI with an unreadable container number are listed.
- **F34** Unticking RMS puts customs back to Pending. The "Examined or scanned" tile counts scans.
- **F35** Credit and debit notes: at most 16 characters, not in the future, not before the invoice or bill.

## New rules, for a yes by name
Everything above that is refused where it was accepted before. The ones that change how somebody works: DRT NOC needs a BOE number (F31), CFS OUT asks once more (F31), RMS off means Pending (F34), a payment before the job order is an advance (F22).

## Going live, in order
1. `fr/013-blocks` and `fr/014-money` first.
2. SQL `3915_fedrex_human_errors.sql`, then `supabase/proofs/3915_proof.sql`: every row true. No data is changed.
3. The website straight after.

No server function. On 29 Dec nothing saved on the live site broke one of the new checks, and every check looks only at what is being changed.

## Tested
- `tests/cfs/cfs-db.sh`: forward, back, forward, and rules for each point, the wrong way and the right way.
- `tests/cfs/checks.test.mjs` (new): numbers, files, customer details, two tabs, EDI lines, Excel names.
- Click-through on a local copy with made-up data, F22 to F35, and the 014 one again. The same steps on the live build show the old behaviour.
- Quick release checks and tsc.
- Not clicked through: DRT NOC without a BOE, a wrong date on DO or OOC on the page (database only), closing a tab with unsaved work.
- Not tested: on live data, on a real phone.

## Undo
`3915_undo.sql` puts the seven functions back and drops the new checks; then the website before it. Boxes and lots removed meanwhile stay removed; the history keeps them.
