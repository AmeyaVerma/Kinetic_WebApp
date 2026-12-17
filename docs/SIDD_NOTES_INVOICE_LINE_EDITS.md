# Per-invoice item name and GST % (17 Dec)

Siddharth: "in all invoicing sections, add option to edit the item name (wont be changed in the items master, only in that invoice),
and the IGST, CGST, SGST% should be editable too. Master values wont be edited, edits will be valid only for that invoice."

## What changed
- **Invoice editor** (`src/components/invoicing/InvoiceEditor.tsx`), used for the sales invoice / proforma, tax invoice, credit note and
  debit note, on RKS and Kinetic:
  - the Item cell is a text box: the name can be changed for this invoice only;
  - IGST % (other state) or CGST % and SGST % (Maharashtra) are typed boxes on every line. CGST and SGST stay equal: typing one sets the
    other (the line keeps one GST rate; IGST = that rate, CGST = SGST = half). Totals update as you type. A USD invoice still has no GST.
  - picking an item still fills the master's name and GST % as the starting values. The Invoice Items master is never written.
  - after Save the screen reads the saved lines back. If the database has not got SQL 1271 yet it keeps the master's name and GST %,
    so the lines show what was really saved, a red note says SQL 1271 is needed, and Create Tax Invoice / Note stops before locking.
- **Purchase invoices** (`PurchaseInvoicesPanel.tsx`): the picked item's name is a text box on the new purchase invoice form. The server
  already keeps the typed name (no SQL). GST on a purchase invoice is the one GST % Admin types on the bill (never from the master).
- **Zoho** (`supabase/functions/zoho-invoice/index.ts`): a line whose name differs from the item's master name is pushed with that
  name (`line_items[].name`). The tax already followed the line's GST %. A GST % with no matching Zoho tax (for example 12.5) is refused
  at push with "No Zoho tax is mapped", as before. **Needs a redeploy of the zoho-invoice function.**
- **PDFs**: already print the line's own name and GST % from the saved line (no change needed).

## SQL for Ameya
- `1271_invoice_line_own_name_and_gst.sql` (+ `1271_proof.sql`, `1271_undo.sql`): patches save_invoice so the typed name and GST %
  win over the master (blank falls back to the master). GST % must be 0 to 100. No table or data change.

## Not covered
- Fedrex CFS invoices (built from CFS tariffs, flat GST) are not changed.

## GST treatment sets the tax (17 Dec, second ask)
Siddharth: "please make sure the GST treatment affects invoicing accordingly for the respective customers."
- The bill-to party's GST treatment (Parties master, SQL 1268) now decides the tax type on the invoice screen and in save_invoice (SQL 1271):
  - Overseas: zero-rated export, no GST, whatever the address says.
  - SEZ unit / SEZ developer: IGST only, never CGST + SGST; lines start at 0% (zero-rated under LUT). The IGST % box can still be typed
    (for a supply with IGST paid).
  - Deemed export: IGST only, at the item's rate.
  - Regular, composition, unregistered, consumer, tax deductor, ISD: the usual rule (Maharashtra = CGST + SGST, other state = IGST).
  - A USD RKS invoice stays zero-rated (existing rule).
- Zoho push sends the party's gst_treatment (and the GSTIN for registered types) on the invoice; an SEZ line at 0% goes with no Zoho tax.
- Until SQL 1271 runs, the screen shows the treatment's tax type but the database still saves by state, so an SEZ or Overseas party
  with an Indian state saves with the old tax type (the editor's after-save check shows the saved lines).
- Purchase invoices are not changed: their GST % is the one rate Admin types on the bill.

PUSHED: main (per-invoice name and GST %, GST treatment), SQL 1271 file not applied, zoho-invoice needs a redeploy.

APPLIED 17 Dec 2026 ~06:55 UTC: SQL 1271 run on live (Siddharth: "run sql 1271 on live"). Proof run first inside one rolled-back block (all a-f ok), applied, then checked again rolled back: a draft with a typed name and 12.5% kept both, and create_tax_invoice locked it (PF2627-0007 in the test, rolled back). No rows changed; only save_invoice was replaced.
PUSHED cb9aa8d: creating a tax invoice no longer depends on 1271 (if a per-line edit is not kept, the tax invoice is made from what was saved and says so).
NOT DONE: zoho-invoice redeploy from main (per-line name and gst_treatment to Zoho). Live zoho-invoice is still v16; until redeployed, Zoho gets the master item name and no gst_treatment.
