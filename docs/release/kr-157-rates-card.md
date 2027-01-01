# kr/157: rates card (January 2027, changes 1, 2, 3, 6 in part, 20)

RKS and Kinetic, freight forwarding and NVOCC. Takes the place of `kr/153`.

**What changed**
- Sell is Ocean freight + Incentive. The saved `sell_rate` stays the final sell, so no invoice changes; the 17 bookings with an incentive show it split.
- Payable to line = buy + rebate, set in the database on every save. Six saved rates are put right (003, 005, 009, 058, 059, 062).
- A buy above zero cannot be changed by anyone, nor its currency or container type. The screen repeats the figure before the first save.
- Alert to Admins when the USD charges on the line's invoices, without demurrage, storage and detention, come to more than buy + rebate.
- Ancillary profit: one amount for the whole booking.
- Incentive paid: date, and credit note or commission expense; only after closing, can be taken back.
- Kinetic NVOCC: buy = slot cost, sell = the ocean freight per container; one rate for every container type of a booking for ocean freight, incentive and rebate.

**Database:** 4082 (new tables `incentive_payments`, `booking_rate_parts`; columns `buy_by`, `buy_by_name`, `buy_at`; functions `booking_rate_parts_save`, `incentive_mark_paid`, `incentive_mark_undo`, `line_over_payable`). No edge function.

**Order:** SQL 4082, then the website.

**Tested:** `tests/booking/rates-card.sql` (31 checks), `tests/booking/rebate.test.mjs`, 4082 and its undo in one transaction, browser on a copy of the data as an Admin of each company, in the MD view, as staff (nothing of it shown) and on a phone.

**Not tested:** the live site signed in.

**Undo:** revert the merge, then `4082_undo.sql`.
