# kr/035: Empty offloading status shows every booking, with its DO status

Asked on 28 Dec 2026: "show even when the do is not released, you can show DO status as not released so we know".

## What changed
- Bookings whose DO is not released were left out and only counted under the list. They are on it now.
- New column "DO status": Released or Not released. Also in the Excel and on a phone. On the short Home a line says "DO not released".
- Released means what it meant before: "DO release to CHA" is ticked, or a container is already out of the CFS or ICD or back empty.
- Same list in Reports > MNR, on Home, on the MNR page and in the Company report. RKS and Kinetic.

## Order
Website only, no SQL.

## Tested
- Rules test, type check, build.
- Opened on a local copy: the report, Home, the MNR page and the short Home.

## Undo
Put the website back to the release before.
