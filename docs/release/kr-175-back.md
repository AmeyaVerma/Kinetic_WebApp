# kr/175 Back returns to the page you came from (January change 13)

## What changed
- Every Back link goes one way: to the exact page the person came from, as it was left (view, filters, search, page of the list, position), and carries that page's name. "Booking summary" is the short booking page of the MD view, which is where Back from the full booking goes.
- A page opened by its address or in a new tab has no page before it: Back goes to its usual list, as before.
- A press on a link inside a table row opened the same page twice, so Back needed two presses. It opens once now.
- A tab pressed inside a page kept its filters on screen but not for Back. Kept now, on every page.
- Lists that forgot their filters or search keep them: Invoicing (Invoices, Purchases), masters search, seals, lines' charges, agents' charges, Who to call, Sales list, fleet map, MNR tracking of freight jobs, finance and report tables (sort and grouping), access ticks.
- A finished "New" or "Import" form is passed over by Back.

## Database
None.

## Rules
- `src/lib/backState.ts` holds the chain: each step of the browser's history knows the step it was opened from (survives a reload). A new list page uses `useBackState` for its filters and `BackLink` (or `BackStep` for a page with its own lists inside) for its way back.
- `tests/back/back-state.test.mjs` covers it.

## Order
After kr/174. Website only.

## Tested
The back-state test, and a browser walk that sets a tab, a chip, filters and a search on each page, scrolls, opens a link and goes back: RKS and Kinetic as Admin, MD view, and operations, accounts and NVOCC staff. Full booking and back in the MD view, also after a reload. The walk found the NVOCC reports forgetting which report was open (fixed here) and no other page losing its place. On a phone: the MD view list, a booking and back. Not looked at: dark mode.

## Undo
Revert the merge.
