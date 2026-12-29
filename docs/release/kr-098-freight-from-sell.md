# kr/098 Ocean freight comes from the booking's sell

Asked by Siddharth on 29 Dec 2026: "a booking's sell is its ocean freight, it should be taken from the sell for a ocean freight invoice and couldnt be changed, for both companies". RKS and Kinetic, freight and NVOCC.

- A freight invoice is filled with the booking's sell: containers, currency and rate. These boxes and the discount are locked, and the line cannot be taken off a freight invoice. Name, narration, GST and exchange rate are typed as before.
- Everybody who makes invoices gets it (before: only the holder of one tick). They see the sell, never the buy.
- The sell not entered: the invoice says so and is not saved as a freight invoice. An Admin enters it on the Rates card.
- A draft opened after the sell was changed takes the new sell. The database refuses anything else when it is saved and when it is sent for approval.
- Kinetic NVOCC: the Ocean Freight sell line of the booking, shown per container; fewer containers may be billed, because there a freight invoice can be for one customer's part.
- Not touched: invoices sent, approved or made already, credit and debit notes, local invoices, Fedrex.

Database: `4052_freight_from_sell.sql`, before the website (the old website keeps working; a freight rate that differs from the sell is refused from then on). Undo: `4052_undo.sql` and revert the merge.
Tests: `tests/payments/freight-from-sell-db.sql` (on a copy with 4043 to 4052), `node tests/payments/freight-sell.test.mjs`.
