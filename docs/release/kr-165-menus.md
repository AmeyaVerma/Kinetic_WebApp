# kr/165-menus: one menu for the new pages (January changes 14 and 42)
## What changed
- `nav.ts`: MD view menu in the document's order, RKS and Kinetic; Money added; new menu Figures (Profit, Rates, Customers, Agents, Money) for Admins.
- Kinetic's MD row keeps NVOCC and Freight as two items and has no MNR item, as before.
- Customers and Agents light Figures for an Admin and Master data for staff, as they did (`klActivePath` takes the person's own items).
- RKS's bar uses Kinetic's magnifier search between 1280 and 1679 px when Figures or the MD row is on it.
## Database
None.
## Order
After kr/164.
## Tested
Three menu tests changed; release suite; browser as both kinds of Admin and as staff, 1366 and 1440 wide, phone width.
## Not tested
Dark mode; 1280 wide, where the MD row may slide with its arrow.
## Undo
Revert the merge.
