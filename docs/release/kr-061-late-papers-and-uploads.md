# 061 Late papers on closed bookings, uploads of several files, wrong and double papers

Branch `kr/061-late-papers-and-uploads`. Built, waiting for approval. RKS and Kinetic (freight; the paper checks also on NVOCC). Fedrex unchanged, except that an empty or fake file is refused there too.

## What changed

1. **Closed booking (needs the owner's yes).** Accounts can still add a late line invoice, payment advice or TDS declaration. The booking stays closed; nothing else opens, and the date a late paper puts on its step is not shown there as late or due. One line freight invoice per booking stays the rule. Others see no upload button on a closed booking instead of one that ends in a refusal. In Invoicing, + Add on a closed booking offers Purchase only and says why.
2. **Several files together.** Every file is tried. The message names each file that did not go in and why, and how many did.
3. **The same file again** is not added a second time (told by its content, also under another name). It says where it is and who added it. The advice to rename the file is gone. If one scan holds two invoices it says to save each one as its own file.
4. **Buttons follow the rights.** Accounts no longer get upload buttons on a step for papers they may not add. No raw database message.
5. **Empty and fake files** are refused at every upload, in words. A photo with the wrong ending and an Office file with a password still go in.
6. **Purchase invoice.** The typed number, dates, currency and amounts are compared with what was read; a date in the future, a due date before the invoice date and a total that does not add up are said beside the fields. It is a line, not a pop-up; the button then reads "Upload anyway". The list shows the invoice's own date.
7. **DO, HBL and MBL.** A PDF that cannot be opened is refused. A paper that reads as another one is asked about before it is filed (freight) or said on its row (NVOCC). The arrival notice says when the MBL or HBL on file has another number or none of the booking's containers. Delivery orders says "No DO file on this booking" under Release DO. None of these locks anything.
8. **Kinetic port invoices** show their bookings in Purchases and stand in Payables until paid; a press on one opens the booking or the purchase list, also in the report "Payments due".

## What did not change

The close itself, who may reopen, the automatic closing, one line freight invoice, the arrival notice rule (MBL and HBL in), who may release a DO, RKS Payables (Zoho bills only, so nothing counts twice).

## Database changes and order

`4027_late_papers.sql` first, then the website. Either order works for the minutes between: without the SQL a late paper is refused as today; without the website the old screens work with the new rules. Six functions are changed, no table, no data. It refuses to run twice.

## Functions to deploy

None.

## Tested

On a copy with masked data, in the browser as Accounts, Documentation and Admin, before and after: a closed booking at RKS and Kinetic (late line local, line freight, payment advice, + Add), several files, same file twice, empty, fake and damaged PDF, HBL under DO, another booking's MBL and HBL, wrong typed figures, port invoice in Purchases and Payables. SQL applied, refused the second time, undone, applied again. `tests/documents/papers.test.mjs`, `tests/documents/late-papers-db.sh` (also the TDS declaration on a closed booking), and the document, invoice, finance, access, lifecycle and Kinetic money tests.

## Not tested

Zoho, mail and the server functions (off on the copy). Scanned papers that need reading from a picture are not judged. The TDS declaration on a closed booking was tested in the database, not by hand on the screen.

## Undo

`4027_undo.sql` puts the six functions back as they were; papers already added stay. Then take back the website release.
