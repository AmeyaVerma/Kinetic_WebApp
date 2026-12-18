# Exchange rates shared by RKS and Kinetic (18 Dec 2026)

His ask: "if exchange rate is entered in either kinetic or rks, both reflect the same with the same records and documents".

## What changed
- **SQL 1380 (on live):** each company keeps its own fx_rates row, so every screen, report, warning and invoice calculation that reads
  rates by company works unchanged. A trigger (zz_fx_mirror_sister) keeps the other company's row identical: date, currency, rate,
  source, entered by, created at, the proof file (the same file, not a copy) and who uploaded it when. A correction writes the history
  row (old rate + old proof) for both companies. A delete by a login deletes in both (no delete button exists today; database scripts
  are not mirrored, so 1263_undo.sql still only touches Kinetic).
- **Proof files:** a new storage read rule lets staff of the sister company open the proofs in the other company's fx folder.
- **Merge:** Kinetic's 4 copies (30 Nov, 8, 10, 16 Dec, from 1263) took RKS's proof, names and times; 17 and 18 Dec were copied to
  Kinetic. No date had different rates in the two companies, so nothing clashed. Record: public._fx_merge_1380.
- **Screens:** Settings > Exchange rates in Kinetic now works like RKS (proof required, View proof, history); both Settings and
  Accounts > Exchange rates say the rates are shared with the other company. Entry permission stays per company
  (RKS: home.fx_rate.use, Kinetic: acc.fx_rate_k.use).
- Issued invoices keep the rate stored on them; no rate value already in use changed.
- Fedrex is not part of the pair (not asked).
- Proof: 1380_proof.sql. Undo: 1380_undo.sql. Tested on live in rolled-back transactions: a Kinetic login saving a rate shows in RKS,
  a correction in RKS changes Kinetic and writes history in both, a Kinetic login can open the RKS proof files.

- PUSHED 0d123d8 to main, 18 Dec 2026.
