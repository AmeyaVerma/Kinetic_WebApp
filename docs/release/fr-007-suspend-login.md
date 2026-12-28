# fr/007-suspend-login (Fedrex Terminals only)

Status: ready, waiting for Siddharth's yes. SQL 3909, then the website. No server function.

## What changed
1. **Suspend login / Reactivate** on Users and roles, for staff, with a reason. The person is signed out at once and cannot sign in. The page shows who did it, when and why.
2. The status is set by `set_person_status`, which RKS and Kinetic use. Not changed.
3. A suspension is for the whole login, at every company. So Fedrex cannot suspend an Admin (its own, or of another company), and cannot open a login again that another company suspended.
4. The old address `/admin/users`, which notices about members link to, opens the Fedrex page.

Kinetic and RKS: nothing changed.

## Order
1. `supabase/migrations/3909_fedrex_suspend_login.sql` in one transaction, then `supabase/proofs/3909_proof.sql`: every row true.
2. Website (merge to main).

## Tested
`tests/cfs/cfs-db.sh` (forward, back, forward, and each rule the right and the wrong way); `npm run test:release -- --quick`, types, lint. Clicked through on a local copy: suspend, cancel, reactivate, an Admin; also at phone width.

## Not tested
A real suspended person trying to sign in (the local copy has no real sign-in; the ban is the shared one RKS uses).

## Undo
Revert the merge commit, then `3909_undo.sql`. Logins stay as they are; the record of suspensions is kept when there is any.
