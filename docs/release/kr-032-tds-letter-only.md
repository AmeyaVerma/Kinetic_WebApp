# kr/032: only a TDS letter is taken as a TDS letter

Asked on 28 Dec 2026. Not approved yet.

## What changed
- A file picked as the TDS declaration is read before it goes up: its text, or OCR of a scan or photo. It is taken when it is a TDS declaration, letter or certificate (Form 16A, or its new number 131) with the customer's name or PAN, or one of the booking's numbers, on it.
- Anything else is not uploaded, and the reason is shown: payment advice, invoice, BL, challan, statement, a letter asking for no TDS, another customer's letter, not readable. A payment advice can be filed as one with a click.
- An Admin can let one file through with a reason. Every try, the answer, who and why is kept in `tds_letter_checks` (read by Admins).
- The database holds the rule: a freight file, an NVOCC document, an invoice and a portal paper are refused without a yes for that very file.
- RKS and Kinetic, staff screens, Doc Drop, moving a document, and the customer portals. Fedrex is not changed.
- The TDS letter stays optional and holds nothing back. Letters already filed are not touched.

## Order
1. Website first is safe (it goes on as before until the database part is there), then SQL `4014_tds_letter_only.sql` straight after. SQL first would refuse every letter until the website is out.

## Tested
- `tests/documents/tds-letter-db.sh`: 20 made-up papers; every door with no check, after a no, with another file's yes; staff cannot use the Admin's way; rights; Fedrex off.
- On screen on a local copy: payment advice, another customer's letter, packing list, a photo of a letter, the Admin's way, the customer portal.
- Second run refused; undo gives the old functions and triggers back. Related suites give the same result with and without it.

## Not tested
- A real customer's letter: none is in the ERP yet.
- On screen: the NVOCC upload, Doc Drop and moving a document (their database rule is tested).

## Limit
The reading is done in the browser. Someone who writes their own program could send false words with a file; each try is kept with their name.

## Undo
Revert the merge commit, then `4014_undo.sql` (the list of tries stays when it holds something).
