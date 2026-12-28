# kr/056: local charges: our tariff, the terminals' tariff, and what lines charge us

Asked on 28 Dec 2026. Siddharth: NVOCC Local charges opens with two cards, our tariff and the terminal's; ours by POL and POD and per agent; freight forwarding has its own page for what lines charge us.

## What changed
- NVOCC > Local charges: two cards, Our tariff and Terminal tariff.
- Our tariff by POL (export) and POD (import), with an agent row where a port has several. The 40' reefer export card stands under POL Nhava Sheva. A name with "only when it applies" is shown and left out of the total.
- Terminal tariff: one card per terminal with charges, THC and storage by days. An Admin edits it; every save is a new tariff with its start day, the old ones stay in History.
- Terminal tariff is for Admins and Accounts only, in the database too.
- Freight forwarding > Local charges: what the lines charge us.

## What did not change
RKS Local charges, Fedrex, invoices (no rate fills an invoice by itself), the rates saved so far.

## Order
SQL 4024 first (`4024_kl_terminal_tariff.sql`), then the website, then the tariff figures: they are not in this public repository; the Kin/Rks session holds the file and runs it once. It also switches on AED and OMR at Kinetic and adds the ports Nhava Sheva, Sohar and Khor al Fakkan to Local charges.

## Tested
Database test (tests/local-charges/terminal-db.sql, signed in as Admin, Accounts, documents and containers), rule tests, local copy at desktop and phone width.

## Undo
Website back to the release before. Then `4024_undo.sql`; it stops when tariffs were saved, so they are not lost.
