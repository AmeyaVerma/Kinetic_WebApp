# Back keeps the view you left (Siddharth, 21 Dec)

His words: "if we go from a page for example a specific view for a dsr and then go into a booking from the dsr and press back to go back,
it goes to the default dsr page and in some cases like this it goes back to the home page, fix this, need continuity".

## Why it happened
- Ameya's 19 Dec rule: Back or Forward to a page dropped its filter keys from the address (Layout.tsx, `withoutFilters`), and the lists
  only put back what they remembered on a browser reload (`reloadedHere()`).
- The Bookings view (All, DSR, BL pending, Booking pending, ...) lived only in React state, so it fell back to All on every return.
- The booking page's "Bookings" breadcrumb (and every "<- back" link) opened the list fresh, so it always showed the default view.

## What changed
- `src/lib/backState.ts`: every history step (entry) gets a token, kept in this tab's sessionStorage. A screen keeps what the person
  picked under the token of the step it is showing. Back, Forward and a reload return to the same step, so the screen comes back as left.
  Opening a screen fresh from the menu or a link is a new step, so it still starts on its default (Ameya's "fresh open starts on All" stays).
  The token follows react-router's history position (`idx`), so a filter written into the address with replace stays on the same step.
  - `useBackState(name, init)`: a useState that comes back on Back. Used for tabs, chips, filters, search, sort and page on the lists.
  - `isReturning()` / `entryGet` / `entrySet`: for screens that keep one snapshot (Bookings, Kinetic NVOCC list, the DSR customer sheets).
- `src/lib/backScroll.ts`: the page scroll and the scroll of each list that scrolls in its own box (`.sd-fit-list`, `data-back-scroll`)
  are kept per step and put back on Back, Forward or reload once the rows have loaded (stops if the person scrolls, taps or types first).
  `history.scrollRestoration` is set to manual so the browser does not jump before the rows are there.
- `Layout.tsx`: no longer strips filters on Back; tracks the step (`trackEntry`) and restores the scroll (`useBackScroll`).
- `src/components/ui/BackLink.tsx`: a back link (breadcrumb or arrow) behaves like the browser's Back when the person came from that
  list, and opens it fresh otherwise. Used on the RKS booking header, the Kinetic NVOCC booking header and back link, the freight detail
  page, the Fedrex job order page, the MNR booking page, the agent page, Ageing, Detention and every Master Data "<- back" link.
- Shared table: `DataTable` keeps its sort and `usePaging` keeps its page per step (named lists only). The page is no longer pulled back
  to page 1 while the rows are still loading.

## Screens covered
- RKS and Kinetic Bookings (`OpsBookings`: view incl. DSR / BL pending / Release / Export BL / Booking pending, Show, filters, sort,
  docs-only, filter panel open), the DSR (`OpsDsr` customer, `OpsCustomerSheet`), BL pending, Release / on hold, Export BL release,
  MNR free days, MNR tracking, Customers, Agents (list and an agent's bookings), Enquiries, Invoicing (Accounts), Invoice reports,
  Payables, Approvals, Detention, Tracker, Reports, SOA (period, statements, month tab), Master: Parties, Vessels.
- Kinetic: NVOCC bookings list, NVOCC DSR, BL pending, NVOCC MNR, CRO tab, Fleet, D&D, BL & manifest, Settlement.
- Fedrex: Job orders, DSR, Pipeline, In CFS, Customs, Vessels, Masters, Reports, Billing.
- Lists that already kept their choice in the address (`useUrlParam`, `useUrlSync`, `?tab=`) now also keep it on Back, since the shell
  no longer drops filter keys.

## Checks
- `node tests/back/back-state.test.mjs` (in `npm run check`): steps, replace, Back, fresh open, reload, typed address, Layout wiring.
- A jsdom run with the real react-router (not in the repo, jsdom is not a dependency): DSR view, search, page 3 and a customer filter
  all come back on browser Back and on the booking's "Bookings" link; Bookings from the menu opens fresh on All; Forward works.
- Not checked in a real browser yet: the scroll put back after the rows load.
