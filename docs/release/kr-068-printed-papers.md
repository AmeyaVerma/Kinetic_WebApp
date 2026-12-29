# kr/068: printed papers say what the booking has

From the full test of 28 Dec 2026. Website only.

## What changed
Kinetic NVOCC papers
- CRO paper: number, version, count, type, depot, transporter and valid-till date come from the CRO that was issued, not from the booking's first plan. An amber line says when no CRO is issued yet or when it has expired.
- Arrival notice and off-loading letter: weights in the head are the total of the containers, the arrival date falls back to the arrival typed on the booking, the return depot is printed, and "Accept up to" fills in when the free days are checked.
- Amber lines on the paper before it is made: not sailed yet, free days not checked, weights missing or different. Nothing new stops staff.
- Ticking "Arrival notice sent" with no notice on the booking asks once: make it now, or sent another way.
- DO desk: the issue window says what will print blank.
- Booking confirmation: a PDF on the Kinetic letterhead with the date. Blank lines are left out.
- House manifest and TDR use the IGM number, IGM date and House BL number of the booking where the BL made here has none.
- The surveyor chosen on the booking shows without opening the page again.

Freight papers, RKS and Kinetic
- Arrival notice: free days counted as on the booking (discharge or final port), dates picked in the date field, impossible dates refused, CHA and CFS filled in. Issued again after the ETA changed, the window shows the booking's value beside each box that differs, with one press to use it.
- The Documents card says Issued or In, with "Issue again".
- A step that only a file completes is not called late: "File in, tick to confirm".
- Freight certificate of an import: BL date from the on-board step. A day still to come is a plan and is left blank.

Invoices, RKS and Kinetic
- A rupee line on a USD invoice prints the exchange rate used, not 1.00. Dollar figures are grouped as the words say them.
- Proforma: "Proforma no." and "Proforma, not a tax invoice". No Terms heading when no terms are set, no FPOD row when blank. Credit note: "Our bank details".
- The message after making a credit or debit note names it.
- Ledger PDF: "Rs" instead of the rupee sign that ran into the figure.

Statements
- Customer SOA, A4 PDF: our letterhead, same rows and closing balance as the screen, bank details for rupees when they are in Company settings.
- Agent SOA PDF: saved under its own name, dates and booking numbers not broken; a very wide sheet is set a little smaller to fit. Kinetic's own copy: the slot cost sheet says INR.
- Kinetic: "Send to agent" asks once. The unsettled banner no longer names the statement that is open.
- RKS: a minus amount in Add a credit is refused with the message, not turned into a plus.

## What did not change
Amounts, GST, number series, rights, the BL and its backside, issued copies already kept, terms and tariffs.

## Database changes and order
None. SQL 4034 was kept free and is not used. Website after 064 to 067, which touch some of the same files (InvoiceEditor, rksDoc, RksDocument, PartyStatement, BlManifestPage, LifecycleView).

## Functions to deploy
None.

## Tested
In a browser on a fresh local copy with masked data, 29 Dec 2026, by a second person:
- PDFs opened and read: CRO (first issue, version 2), NVOCC arrival notice, onboard confirmation, off-loading letter with "Accept up to" filled, freight arrival notice of both companies (first issue, issued again), USD proforma of both, a rupee tax invoice, customer statement of both, agent SOA of both, ledger of both, booking confirmation, TDR.
- Screens: no CRO and expired CRO lines, the surveyor line after a save on Shipment, "Use it", an impossible date typed and one kept in an older notice, the question on "Arrival notice sent" (all three answers), the question before "Send to agent" (cancel and send), what the DO window says will print blank, a minus and a zero credit refused, freight certificate BL date of both companies, house manifest CSV, Documents card, lifecycle step with its file in.
- `npm run test:papers`, `test:bl`, soa, home, kinetic, klAgent and klBackside pass; tsc and the build pass.

## Not tested
Mail, real storage, a signed-in portal customer, the DO issued from the DO desk. By code only: the credit note paper and the message after making a note.

## Undo
Website back to the release before. Nothing in the database to undo.
