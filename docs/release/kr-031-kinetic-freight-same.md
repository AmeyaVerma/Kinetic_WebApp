# kr/031: Kinetic freight the same as RKS

Not live. Waits for siddharth's yes after the previews.

## What changed
- Every screen and rule of an RKS freight booking now also works on Kinetic freight: MNR page in the Freight menu, repairs, invoices an Admin deletes, closing by itself, reading of BLs, DSR and arrival sheets, MNR, Roll-overs and Transit time reports, What lines charge us, the same lifecycle steps.
- The Tax Invoice asks only for the payment, the payment advice and the UTR, as on RKS.
- Staff hold the same freight access at Kinetic as at RKS; the ready sets follow. Buy stays with Admins.
- NVOCC is not changed. RKS and Fedrex are not changed.

## Order
1. SQL `4013_kl_freight_same.sql` (md5 in `sql-md5.txt`).
2. Server function `bl-auto-check` (with `_shared/bl/*`).
3. Website.

## Tested
- The same day of work at both companies on a copy, before and after: no change at RKS.
- Repairs, invoice delete, closing, access without buy; second run refused; undo gives the old state back.
- Every freight page as an Admin and three staff in both companies; phone width.
- All test suites that need no live login, type check, build.

## Not tested
- A real Zoho push from Kinetic (Kinetic's Zoho is not connected).
- Reading of a real BL by the live server function for Kinetic.
- These database suites fail with and without this change: phone-db, boxes-follow, speed, payments, kl-weekly (too slow), and the older kl-bl-maker, fleet-follows, bl-auto-sign, bl-ui, release-rule, undo-safe.

## Left different on purpose
- The DO also asks for Prepaid or Collect on the House BL (3522).
- Free days of an ICD import start at the port.
- Charges typed by hand are accepted until Kinetic's items list is filled (`charges_from_list`).
- KYC block switch is off at Kinetic.

## Undo
Revert the merge commit, redeploy `bl-auto-check` from the commit before, then `4013_undo.sql`.
