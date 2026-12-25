# SIDD_NOTES_ZOHO: RKS Zoho data flowing into the ERP (16 Dec 2026)

## Why Reload / Check now looked empty
- Reload (Settings > Zoho) did work: 26 Zoho contacts, 74 Zoho items and 6 tax/currency mappings were saved at 00:37 IST.
- Items showed 0 matched because every RKS item in the ERP item master held a Zoho item id from ANOTHER Zoho
  organisation (ids starting 1630543..., from the item workbook). The connected RKS organisation's ids start 4363049...
- Open Zoho invoices and bank lines were empty because Check now (Home > Health band) had never been run, and the
  nightly job exited at once: Vault had no zoho_cron_key / zoho_function_url. The hourly status job (cron 9) was off.
- Reload also blanked the organisation name on Settings > Zoho (it passed null to record_zoho_connection).

## What changed (live, done by the thread, no SQL file for Ameya to run)
- Vault: added zoho_cron_key (random, made inside the database, never displayed) and zoho_function_url. Zoho
  credentials untouched.
- cron job 9 zoho-status (hourly, minute 10) switched on. Job 15 zoho-nightly-check (1:00 AM IST) already on.
- invoice_items.zoho_item_id_rks: backup first in test_archive.invoice_items_zoho_rks_backup_20261216 (448 rows).
  40 active items linked to the connected organisation (33 exact names, 7 near-certain: DEST. DOC FEE, IGM CHARGES,
  OFF DOCK CHARGES, TERMINAL HANDLING CHARGES, Chassis Charges, INLAND HAULAGE, ISPS). The 408 ids from the other
  organisation were cleared (still in zoho_item_id_source and the backup), so a push on an unlinked item stops with
  "no Zoho item id" instead of sending a wrong id.
- Nothing written to Zoho.

## Code (supabase/functions/zoho-invoice/index.ts, deployed)
- cronAllowed(): the scheduled jobs are allowed with the service key, the optional ZOHO_CRON_KEY edge secret, or the
  zoho_cron_key in Vault (the same value the database cron sends). No edge secret has to be set by hand.
- Reload: an item whose id is not in this organisation is linked on an exact name match only; looser matches are left
  for Accounts. Reload keeps the organisation name.
- Bank lines: Zoho answered "The account does not exist." when uncategorized lines were asked for without an account.
  readBankLines now lists the bank accounts (GET /bankaccounts) and reads uncategorized credits per account.
  Read only. Deployed as zoho-invoice version 10 (16 Dec).
- money_check now says why bank lines could not be read, instead of a bare "could not be read".

## Counts after the fix (16 Dec, about 1:00 AM IST)
- Contacts 26, Zoho items 74, open Zoho invoices 34 (balance INR 2,08,01,424.16), unmatched bank credits 14.
- Items linked 40 of 354 active (Settings > Zoho shows 40 matched, organisation name restored).
- zoho_checks: 0 ERP invoices checked, since no ERP invoice has been pushed to Zoho yet.
- Note: the nightly cron posts through pg_net with its 5 s default timeout. The function still finishes and saves;
  only the cron's own response record shows a timeout. Harmless; raise timeout_milliseconds if that log matters.

## Left for Accounts
- /mnt/project-files/rks-zoho/item-matching.xlsx: Linked (40), To confirm (41 suggested pairs), No Zoho item (273),
  Zoho items unused (36). Preview: item-matching-preview.png.
- Confirm the connected Zoho organisation is the real RKS books: the old ids came from a different organisation.
- The connected Zoho organisation has 74 items; the ERP has 354. Items with no Zoho item cannot be pushed until
  Accounts links or creates them in Zoho.

## 21 Dec: "some tax invoices don't get the option to link to Zoho" (Sudarshan Sir)
- Live RKS: 40 Tax Invoices; 36 already linked (from the Zoho import, they show "Zoho ↗"). 4 not linked: RKS2627056 (Jayesh Industries), RKS2627057 (Shayna Groups), RKS2627058 and RKS2627059 (Nitco, recreated 19 Dec, remark says already in Zoho Books).
- Cause: not the invoices. Their data is complete (contact linked, SAC and rates on every line, Zoho connected). The Zoho controls on invoices (acc.zoho.use) were made Admin-only on RKS in SQL 0833 (12 Dec plan), and Sudarshan Sir is Staff, so the button can never show for him, ticked or not.
- Code fix: the Invoicing list no longer shows a "Link to Zoho" link to RKS staff that opens the invoice with no button in it; the status line reads "Zoho: Waiting · an Admin links it to Zoho" and the invoice shows "Not in Zoho yet. An Admin links it."
- Not changed (needs Siddharth's word): opening acc.zoho.use to staff. 058/059 must not be pushed (would duplicate in Zoho); they need linking to the existing Zoho invoices.
- 21 Dec, Siddharth: "Let him link". SQL 2433 (live, proof all ok): on RKS acc.zoho.view / acc.zoho.use are no longer Admin-only; only Sudarshan Birwedkar holds the ticks. The same tick also shows him the Zoho sync tab and the Zoho payment, bank and bill matching lists on Accounts. Undo: 2433_undo.sql.
