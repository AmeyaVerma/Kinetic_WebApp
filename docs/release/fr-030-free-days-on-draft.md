# fr/030-free-days-on-draft (Fedrex): the free days on a proforma follow the container

**Status: built, waits for approval.** Siddharth, 1 Jan 2027: "why does the invoice not show the free days? fix it".

## Why
A proforma keeps the free days its container had at the moment of saving. FPI/MSW26-27/0003 was saved in the three minutes the container stood at 0; the container went back to 10, the proforma did not, and saving it again kept the 0.

## What changed
1. Free days corrected on a container go onto its draft proforma at once when no money changes.
2. When the paid days would change, or the proforma is approved or with the approvers, nothing changes by itself: the page says so in red.
3. "Edit draft" works the days out again when the container's free days or CFS IN changed.

## Shared files
None. RKS and Kinetic are not touched.

## Database: `3927_fedrex_free_days_on_draft.sql`
Two functions, one trigger. It also corrects the drafts already there by the same rule: on 1 Jan that is FPI/MSW26-27/0003 (0 to 10 free days, amounts unchanged). Proof `3927_proof.sql`, undo `3927_undo.sql`.

## Going live, in order
SQL 3927, then the website.

## Tested
`tests/cfs/cfs-db.sh`, a click-through on a built local copy, tsc, quick release checks. Not tested: live data.

## Undo
The website before it, then `3927_undo.sql`.
