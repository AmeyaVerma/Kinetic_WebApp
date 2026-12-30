# fr/023-teu-igst (Fedrex): per TEU counts twice on a 40 ft; IGST only outside Maharashtra

**Status: LIVE, 31 Dec 2026, approved by Siddharth ("yes, take fedrex 022 and 023 live").** Siddharth's answers of 30 Dec 2026. Built on Fedrex 022, so 022 goes first or with it.

## What changed
1. **Per TEU:** a tariff charge "per TEU" with one rate counts a 40 ft (and a 45 ft) as 2: on the proforma draft, when a charge is added by hand, and in "Add tariff". The line says "Per TEU: a 40 ft counts twice" and its unit is TEU. A rate typed for the 40 ft itself stays the price of that box. "Per container" charges and storage are as before. The quantity can still be changed.
2. **IGST:** the GSTIN decides; without a GSTIN, the customer's state. Outside Maharashtra the page takes IGST and CGST + SGST cannot be chosen or saved. No GSTIN and no state: CGST + SGST as before, with a line asking for the state.
3. **Place of supply** comes with the GST code always. A customer with a GSTIN and no state in the master gets the state of the GSTIN; before, Maharashtra stayed there.
4. The last lifecycle step is called "Other billing" (the word incentive is gone).

## Shared files, database, functions
None. Website only. Proformas and invoices already saved do not change by themselves; a proforma edited later gets IGST if its customer is outside Maharashtra.

## Tested
`tests/cfs/tariff.test.mjs` (new rules), tsc, quick release checks, click-through on a built copy with made-up data, phone size. Not tested: live data, a real phone.

## Undo
The website before it.
