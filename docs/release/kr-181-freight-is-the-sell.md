# kr/181 Ocean freight on an invoice is always the final sell

Asked by siddharth, 2 Jan 2027. RKS and Kinetic, freight and NVOCC.

**What changed**: `create_tax_invoice` compares the ocean freight with the final sell before it makes the Tax Invoice. A final sell with an issued Tax Invoice cannot be changed, currency included, by anyone. A sell changed before that closes a waiting or approved proforma's request as changed. The Rates cards show the lock and its Tax Invoice.

**Database**: 4099 (after 4098). Triggers ab_sell_locked and zz_sell_takes_back on ff_agent_rates, ac_sell_locked and zz_sell_takes_back on booking_charges; function sell_lock for Admins; create_tax_invoice and _quick_carry changed. No table and no record is touched.

**Rules**: only invoices made in the ERP lock. The lock holds where the saved sell is the invoice's; a sell that differs can be put right. Ocean freight and incentive may be split anew within the same final sell. Credited in full = open again. More or fewer containers keep the rate.

**Order**: 4099 first, then the website. The website before it works, without the lock shown.

**Tested**: `tests/payments/sell-locked-db.sql`, `tests/payments/freight-from-sell-db.sql` (both on a copy), release suite, in the browser at both companies.

**Undo**: revert the merge, then 4099_undo.sql.
