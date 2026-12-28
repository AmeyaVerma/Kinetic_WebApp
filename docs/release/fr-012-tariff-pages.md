# fr/012: tariff and purchase rate pages in the RKS and Kinetic look

**Status: LIVE, 28 Dec 2026, approved by Siddharth ("yes").** Fedrex only, website only, no database change. Built on fr/011, which goes first.

## What changed
- Masters: the four tabs Tariffs, CFS purchase rates, Missing rates and Charges are one tab, "Tariffs and rates", with a card for each: Our tariff, CFS rates, Missing rates, Charge list. The old addresses still open the same pages.
- Our tariff: customers in a searchable list on the left, storage tables for every customer on top, one sheet on the right. Handling, other charges and storage each in their own part, 20' and 40' side by side. A tariff not linked to a customer says so in the list. Old versions are behind History and no longer in the list.
- CFS rates: a card for MSWC and DRT, then one sheet: charges, rail freight by weight with both directions side by side, ground rent by days. The form has the same parts, and one box per rail slab.
- The tariff in the customer master shows the same sheet, with History.
- No rate, rule or calculation is changed. `src/components/local/local.css` (shared) is read, not changed.

## Tested
- Click-through on a local copy with made-up rates: every page, new version, history, search, both CFS forms, old addresses, customer master, 390 px wide, dark.
- `npm run test:release -- --quick`: 112 of 112.

## Not tested
- A real phone.

## Undo
Put the website back. Nothing else.
