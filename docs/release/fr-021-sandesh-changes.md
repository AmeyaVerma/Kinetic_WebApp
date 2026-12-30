# fr/021-sandesh-changes (Fedrex): five changes from Sandesh sir

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** From Sandesh sir's list, sent by Siddharth on 30 Dec 2026. Built on `fr/020-rks-rules`. No RKS, Kinetic or shared file is changed.

## What changed
1. **Pipeline:** Port in opens a small window with today's date filled, the way CFS IN does on Port pendency. The narrow date box in the row is gone. Several boxes at once work as before.
2. **Job order, Documents tab:** Delivery documents with ticks, numbers, dates and DO validity, and Customs status (RMS, examine, scan, status) for each box. They are the same fields as on CFS OUT and Customs status; those pages stay.
3. **CFS OUT:** opens with a list of every box in the CFS, with what is missing, the vehicle and CFS OUT in the row, many at once, search, Excel and PDF. Next to it: Ready to go out, Gone out, and Papers and NOC by job order (the page as it was). The rules of the gate are the same.
4. **GSTIN, PAN and bank details on the invoice:** typed in Settings on 30 Dec, so they print now. When one is missing, an Admin gets a link to Settings.
5. **Job order, Invoicing tab:** Upload purchase invoice and Type a bill, with the job order filled in.
- A box or list with its own width keeps it: in tables date and vehicle boxes had shrunk to two letters.

## Database: `3919_fedrex_out_list.sql`
One new function, `cfs_out_check_all`, read only: what each box in the CFS still needs, from the same rule as the gate. No data is changed. Proof: `supabase/proofs/3919_proof.sql`.

## Going live, in order
013 to 020 first. Then SQL 3919, the website straight after.

## Tested
- `tests/cfs/cfs-db.sh` (forward, back, forward, rules), tsc, quick release checks.
- Click-through on a built copy with made-up data, as Admin, operations, accounts and on phone size; those of 014, 015 and 018 again.
- Not tested: live data, a real phone.

## Undo
The website before it, then `3919_undo.sql`.
