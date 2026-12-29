# kr/087 Number boxes (RKS, Kinetic, Fedrex)

Asked by Siddharth, 29 Dec 2026: "remove this arrows thingy from every number, no one uses it, for all 3 companies", and "seema ma'am couldnt go tap on rebate from invoice and had to use tab, fix this make sure nothing like this happens". Stacked on kr/086. Website only, no database change.

- No up and down arrows in any number box (`src/index.css`, all three companies).
- The mouse wheel scrolls the page and never changes a number (`src/lib/numberWheel.ts`, all three companies). Cause of the report: with the pointer on the box being typed in, the wheel changed the figure and the page stood still, so Rebate below the window edge was reached only with Tab.
- Rates card on the Overview (RKS and Kinetic freight): Edit scrolls all boxes and Save into sight, a click between two rows goes into a box, and "Buy should be ..." stands under the boxes so none of them moves while typing.
- The browser offers no list of earlier numbers in the shared number box.

When kr/064 is released: its `installNumberBoxes` has the same wheel rule plus the Excel paste rule; keep that one and drop `numberWheel.ts`.

Roll back: revert the merge commit.
