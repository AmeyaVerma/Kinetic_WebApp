# kr/044: no "Check before you send" pop-up

Asked on 28 Dec 2026: "no need for this pop up, remove asap" (the pop-up that names what differs from the booking and wants a written reason).

## What changed
- RKS and Kinetic: an invoice goes for approval at once; no pop-up and no reason to write.
- SQL 4020: the database no longer wants that reason either.

## What did not change
- The approvers still see what differs from the booking, on the approval.
- A local charge under the agreed rate still needs its own reason in the Local charges box.
- Fedrex keeps its own check.

## Order
SQL 4020 first (the old page works with it), then the website.

## Tested
- Type check, build, menu and payment tests.
- SQL 4020 on a copy of the live database: applied, refused a second time, undo gives the function back as it was.
- On a local copy: an invoice billed to another party than the booking's goes for approval without a question, and the approver sees the difference.

## Undo
Put the website back to the release before, then `4020_undo.sql`.
