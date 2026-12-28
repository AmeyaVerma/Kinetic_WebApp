# kr/038: Chitra and Dhananjay can remove a container

Asked on 28 Dec 2026: Chitra, Dhananjay and Siddharth can remove containers in Container info. Before, only an Admin could.

## What changed
- A new tick, "Remove a container from a booking". Chitra and Dhananjay hold it at RKS and Kinetic freight. Admins always may.
- They see the bin beside each container (and "Remove" on the phone). It asks for a reason, the number of containers goes down by one, and the container stays under "Removed" where the same people can put it back.
- The ready-made access sets that change containers hold the tick too.

## What did not change
- Sudarshan and the others cannot remove a container. Moving a container to another booking stays with Admins.
- A closed booking, a closed month and an approved agent statement still refuse. Kinetic NVOCC and Fedrex.

## Order
SQL 4018 first, then the website.

## Tested
- `tests/lifecycle/remove-container-db.sql` (five people, both companies), `tests/access/sets.test.mjs`; `4018_undo.sql` gives the same database as before.
- Opened on a local copy as Chitra and Dhananjay.

## Undo
Run `4018_undo.sql`, then put the website back to the release before.
