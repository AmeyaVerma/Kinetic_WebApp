# kr/057: the Rates tab is a part of Invoicing

Asked on 28 Dec 2026. Siddharth: "you can add this section in invoicing and keep the slot cost to admin only"; staff see "only sell".

## What changed
Kinetic NVOCC bookings:
- No Rates tab. Sell, slot cost, other buy, margin and the costing stand under the invoices. Old links to the tab open Invoicing at the costing.
- One list of charges: the Charge sheet, which did the same job, is gone. Picked lines open the invoice editor.
- Staff who may see amounts now see the sell lines, and only those. Slot cost, buy and margin are for Admins, in the database too (SQL 4025).

## What did not change
The figures, who may add or remove a line (Admins), RKS, Fedrex, freight bookings.

## Order
SQL 4025 first (`4025_kl_sell_lines.sql`), then the website.

## Tested
Database test (tests/kinetic/sell-lines-db.sql) signed in as Admin, Accounts, containers and RKS staff; local copy as all four logins.

## Undo
Website back to the release before. Then `4025_undo.sql`.
