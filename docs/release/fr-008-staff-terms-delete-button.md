# fr/008-staff-terms-delete-button (Fedrex Terminals only)

Status: LIVE, 28 Dec 2026, approved by Siddharth. SQL 3910, then the website. No server function.

## What changed
1. **Staff terms.** Fedrex staff and Admins read and tick the terms at their next sign-in, and again after a change of the text. The text is the one approved for all companies, with the name Fedrex Terminals. Someone at work is not interrupted. Screen, record and list are those of kr/028; Fedrex is switched on in one line of `Layout.tsx`.
2. **Settings > Staff terms** (Admins): who has and has not accepted, when, IP address and device; download; change the text.
3. **Settings > Data requests** (Admins): a request to see, correct or delete personal data that came by mail, phone or letter, its 30 days, the reply. Fedrex has no portal, so nobody asks from a screen. The shared morning reminder reaches RKS and Kinetic only, so 3910 adds one for Fedrex Admins (daily 04:11 UTC, from 7 days before the due date).
4. **The shared delete button** on the papers of a purchase invoice ("Take off extra.pdf? Yes / No", before: the box of the browser) and on a customer's documents (still asks for a reason).
5. Privacy page (still a draft): cookies, and how to ask for a correction or deletion, as at the other companies.

Kinetic and RKS: nothing changed.

## Order
1. `supabase/migrations/3910_fedrex_staff_terms.sql` in one transaction, then `supabase/proofs/3910_proof.sql`: every row true.
2. Website (merge to main).

## Tested
`tests/cfs/cfs-db.sh` (forward, back, forward, and each rule the right and the wrong way); `npm run test:release -- --quick`, types, lint, build. Clicked through on a local copy: the terms on computer and phone, the list, a data request from entry to answer, both delete buttons.

## Not tested
A real sign-in on live; the timed job on its own clock.

## Undo
Revert the merge commit: nobody is asked any more. `3910_undo.sql` works only until the first person has accepted; after that the record is kept.
