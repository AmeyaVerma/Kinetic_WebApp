# RKS invoice: POD ETA replaces the FPOD line (21 Dec 2026)

Siddharth, 21 Dec: "instead of fpod eta, use pod eta on invoice format", then picked "Replace the FPOD line".

- `src/lib/pdf/templates/RksDocument.tsx` `shipRows`: on RKS sales documents (tax invoice, proforma, credit and debit
  notes: the ones whose shipment carries `podEta`) the last left row is now `POD ETA  dd/mm/yyyy` (from ff_shipments.pod_eta)
  in place of `FPOD`. POD prints the port alone, since its date has its own line now.
- Kinetic documents (rksDoc.ts sets podEta undefined) and the purchase invoice (no dates) keep the FPOD row unchanged.
  Fedrex uses its own box, not `ship`, so it is untouched.
- No SQL. Checked with a local render of the RKS format (box fits in the same rows, no extra page height).
