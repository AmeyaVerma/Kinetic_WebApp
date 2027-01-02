# kr/183 Saved local charges on every Kinetic NVOCC booking

**What changed**
- The Invoicing tab of every Kinetic NVOCC booking has "Saved local charges": the charges with rate, unit, quantity and amount, and the sum without GST. It replaces the reefer card there (the reefer tariff itself stays on Local charges and Invoicing).
- Until somebody saves it, the list is the standard: the reefer tariff for 40' reefers of an export from Nhava Sheva, otherwise the local charges of the port, the customer's or agent's own first. Where nothing is set it says so.
- What is ticked goes in with "Local charges invoice" or "Freight + locals invoice". On a freight invoice of an NVOCC booking there is also "Add the local charges". What an invoice of the booking bills already is left out.
- The invoice check and the approval screen compare with the booking's list.

**Database**: 4098 (after 4097). New table booking_locals, every save a new row; functions booking_locals_get and booking_locals_save; lc_for_invoice, _lc_check and _lc_check_texts ask the list first. Kinetic NVOCC only.

**Rules**: Admins set the rates; the people who make invoices tick what applies (kept to in the database). Ocean freight cannot be in the list. A reefer list is never filled in by itself. A closed booking's list is locked. Every change asks "Are you sure?" with old and new.

**Order**: 4098 first, then the website. The website before it shows an error on the card.

**Tested**: tests/local-charges/saved-locals.sql, savedLocals.test.mjs, the release suite, the browser as Admin and accounts, laptop and phone.

**Undo**: revert the merge, then 4098_undo.sql. What was saved is kept in booking_locals_kept_4098.
