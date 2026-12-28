# kr/037: job orders only for Nhava Sheva

Asked on 28 Dec 2026: no job orders are sent for Hazira, only for bookings with Nhava Sheva as the FPOD.

## What changed
- "Job orders to be sent" (Home and MNR) lists only imports whose FPOD is Nhava Sheva. When no FPOD is filled, the POD decides. "Jawaharlal Nehru (Nhava Sheva)" and "JNPT" count as Nhava Sheva.
- For Hazira, Mundra and ICD bookings the step "Job order sent to CFS" is not on the Lifecycle, so it is not counted, not next and not late. The morning summary does not ask for it either.
- With neither FPOD nor POD filled the step stays, as before.
- RKS and Kinetic freight. On a Kinetic NVOCC import the step "CFS nomination (job order)" follows the same rule.

## What did not change
- The 15 days before ETA. The "Send job order" button on the Shipment tab. Fedrex.

## Order
After kr/036. SQL 4017 first, then the website.

## Tested
- `tests/invoice/jobOrders.test.mjs`, `tests/lifecycle/job-order-place-db.sql`; `4017_undo.sql` gives the same database as before.
- Opened on a local copy: Home, MNR, the Lifecycle of a Hazira and of a Nhava Sheva booking.

## Undo
Run `4017_undo.sql`, then put the website back to the release before.
