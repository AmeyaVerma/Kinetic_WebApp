# kr/033: "Everything" goes into the Company report

Asked on 28 Dec 2026: two pages did nearly the same job. Not approved to go live yet.

## What changed
- "Everything" is out of the menu for all Admins at RKS and Kinetic, the short menu included, and off Kinetic's Home.
- The Company report's Overview ends with a card "All reports": Reports, Finance reports, Customers, Local charges, Agents; at Kinetic also Fleet and Free days & D&D; on the short view also Customer summary.
- An old link or bookmark to /everything opens the Company report.
- The page is removed. Its figures stand on the Company report, NVOCC and Fleet pages. Fedrex never had it.

## Order
Website only, no SQL.

## Tested
- Type check, build, menu tests of RKS, Kinetic and the short view.
- On a local copy, as an Admin at both companies: /everything lands on the Company report, the menu has no Everything, and each link of the card opens its page.

## Undo
Put the website back to the release before.
