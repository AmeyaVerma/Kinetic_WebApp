# kr/032: the TDS declaration on our format, read before it goes up

Asked on 28 Dec 2026, reworked the same day to Siddharth's own format. Not approved yet.

## What changed
- **The format.** "Format for the customer" beside the upload makes a Word file with our company's name and address, the customer, the invoice and its amounts. The customer fills in the rest, prints it on the letterhead, signs and stamps. RKS prints RKS, Kinetic prints Kinetic. In the customer portal it comes up when "TDS declaration" is picked, or when we asked for it; a customer whose invoice does not show there yet gets it with the invoice left blank.
- **The scanner.** A file picked as the TDS declaration is read (OCR) before it goes up. It is taken only when it is our format, addressed to our company, with every field filled, this customer's name or PAN in the company lines, one of these invoices, a letterhead, a signature and a stamp. Form 16A (or its new number 131) of this customer is taken as well.
- Anything else is not uploaded and the reason is shown.
- An Admin can let one file through with a reason. Every try, the answer, who and why is kept in `tds_letter_checks` (read by Admins).
- The database holds the rule: a freight file, an NVOCC document, an invoice and a portal paper are refused without a yes for that very file.
- RKS and Kinetic. Fedrex is not changed. The declaration stays optional and holds nothing back; ones already filed are not touched.

## Order
1. Website first is safe (it goes on as before until the database part is there), then SQL `4014_tds_letter_only.sql` straight after. SQL first would refuse every declaration until the website is out.

## Tested
- `tests/documents/tds-letter-db.sh`: the papers, each missing field, every door with no check, after a no, with another file's yes; staff and customers cannot use the Admin's way; the format's invoices and amounts; rights; Fedrex off.
- On screen on a local copy: 14 made-up files (scan, black and white, phone photo, unsigned, no stamp, no letterhead, blanks, other invoice, other customer, other company, Siddharth's own Word file, advice, packing list), staff at RKS and on a Kinetic NVOCC booking, the customer portal of both companies.
- Second run refused; undo gives the old functions, triggers and tables' columns back.

## Not tested
- A real customer's signed declaration: none is in the ERP yet.
- On screen: Doc Drop and moving a document (their database rule is tested).

## Limits
- It sees that there is ink where the signature and stamp go, and how much; not whether they are genuine. A very large signature can count as signature and stamp; a very small or faint stamp can be refused.
- Blanks filled in by hand are often not readable: they should be typed.
- The reading is done in the browser. Someone who writes their own program could send false words with a file; each try is kept with their name.

## Undo
Revert the merge commit, then `4014_undo.sql` (the list of tries stays when it holds something).
