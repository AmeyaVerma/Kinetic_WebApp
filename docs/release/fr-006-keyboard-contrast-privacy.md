# fr/006-keyboard-contrast-privacy (Fedrex Terminals)

Status: LIVE, 28 Dec 2026, approved by Siddharth. No SQL, no server function.

## What changed
1. **Keyboard.** The rules Kinetic and RKS already have now hold at Fedrex: Tab stays inside an open window and goes back to the button after it closes, arrow keys move between tabs, a table row that opens on a click also opens with Enter.
2. **Wrong dates.** A mistyped date says so under the box, and Save, Port in, CFS IN, CFS OUT and empty return stop there. Before, the old date stayed (in the yard lists: today's date was saved). 8 digits without slashes are read as a date. After such a stop the button shows no tick.
3. **Blocked page.** "You don't have access to this" in place of a jump to Home.
4. **Contrast.** The small white words on the red band (search, menu, title buttons, stage cards, initials) were 2.4 to 4.4 to 1 over the amber end. They now stand on a darker glass: every measured text is at least 4.5 to 1 (3 to 1 when large), light and dark. An overdue bill in Finance also says "Overdue"; before it was only red.
5. **Privacy page** for Fedrex (`/privacy?company=fedrex`), linked from the Fedrex sign-in. It says "Draft" on top. Contact: Sandesh Dapolkar (Siddharth, 27 Dec). Mail, phone, address, date and years to keep records: to be filled.

Shared files: `tabArrows.ts`, `badDate.ts`, `Modal`, `DateInput`, `Layout`, `RouteGuard`, `PortalShell` and `PortalTermsGate` lose their Fedrex exception; `Button` gets one line for Fedrex only. Kinetic and RKS: the same as before, but for one thing: the common address www.shippingdesk.in/privacy (no company chosen) lists Fedrex as a third company.

## Order
Website only (merge to main).

## Tested
`npm run test:release -- --quick`: 103 of 103; types, lint and build passed apart. `tests/cfs/keyboard-contrast.test.mjs` is new. Clicked through on a local copy: rows, a customer window, wrong and right dates on an invoice, port in and a job order, blocked pages; four screens at phone width. Contrast measured on 25 screens, light and dark, top part of each screen.

## Not tested
A real login on the live site; a screen reader; wrong dates in the CFS IN, CFS OUT and empty return lists on screen (the copy had no such box ready; the test file checks the stop is there); contrast inside windows and further down long pages.

## Later
The shared delete button, "Correct or delete my data" and the staff login terms (approved by Siddharth, 27 Dec), once their shared parts are on main.

## Undo
Revert the merge commit.
