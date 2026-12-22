# Top-bar dropdowns on a phone (22 Dec 2026)

Siddharth: "menu drop down not working in mobile" (iPhone, RKS, Inbox > Portal requests: Finance showed only its thin top edge). No SQL.

## Cause
Under 1280 px the main menu is a row that scrolls sideways (`full-width.css`, 21 Dec). Its dropdowns were `position: fixed` but still inside
that row. iPhone Safari cuts everything inside such a row to the row's own box, fixed or not. The row has 8 px of padding under the button and
the menu starts 6 px under it, so 2 px of the menu showed. This came with the scrolling row on 21 Dec, not with UI v2 (22 Dec).

## Fix (RKS, Kinetic and Fedrex)
- `useMenuSpot` now also returns a `layer`: the bar itself while the row scrolls. `inMenuLayer` draws the menu there, outside the row.
  On a computer the row doesn't scroll, so the menu stays where it was in the page.
- `useDismiss` gets the menu's own ref too, else a tap on an item would count as a tap outside.
- The menu's height limit uses `innerHeight`, not `100vh`, so the last item isn't behind the phone browser's bar.
- `index.css`: the phone rule that makes the bar's buttons 44 px also hit the menus' rows and put them side by side; rows now stay stacked.
- `full-width.css`, phone only: the company list opened past the left edge (RKS, Fedrex), and so did the profile menu when the icons drop to
  their own line; both now open inside the screen. On a short screen the profile menu and the warnings, to-do and bell panels scroll.

## Rule
A dropdown opened from `.rks-mainnav` goes through `inMenuLayer`. Guard: `node tests/layout/mobile-menu.test.mjs` (in `npm run check`).
