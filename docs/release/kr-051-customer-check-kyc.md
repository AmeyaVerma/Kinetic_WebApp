# kr/051: the KYC word in Customer check

Found on 28 Dec 2026 while testing kr/048: on New booking the "Customer check" panel said KYC "Complete" while the red box blocked the same customer.

## Why
The panel read an older rule (any KYC paper on file). The red box reads the firm's KYC list.

## What changed (RKS and Kinetic freight, Admins)
- The panel shows Complete, Partial, Not done or Not needed from the same rule as the red box; red while the customer is blocked.

## What did not change
The KYC block, outstanding and overdue, Fedrex. No database change.

## Undo
Website back to the release before.
