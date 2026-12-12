# RKS permission and staff-access screens: working notes

Branch `claude/rks-permissions-staff-access`, from origin/main. SQL range 0910–0919. RKS only; Kinetic and Fedrex screens unchanged.

## What the screens are built on (read first, reused, no second system)
- Personal ticks: `access_grants` per person and company, keys from `access_catalogue` (`<thing>.view` = See, `<thing>.use` = Edit/Approve; a use needs its view).
- Read/write: `person_grants(p_user)`, `set_grant(p_user, p_key, p_on)`, `copy_grants(p_from, p_to)`, `access_changes(p_user, p_limit)` (all Admin only, `access_admin_check`).
- Enforcement: `access_new` / `my_access()` (0833: on RKS an Admin-only item is never open to staff). The app reads `my_access()` once through `useAccess()` (`can(key)`, `any(test)`, `loaded`).
- Tags: `access_items` (per company: `admin_only`, `money`) — same keys as the catalogue.
- People: `access_people()` (memberships + profiles + KYC status).

## Block A decisions (questions and the choice made)
- 29: "Roles" is renamed "Permissions" on RKS only (menu label via `labelFor.rks`, page title, lock page, Settings text, Detailed access footer). Kinetic keeps "Users and Roles" (Kinetic screens unchanged).
- 30: The Permissions tab on RKS is a new two-pane screen (`RksPermissions.tsx`). Sections are one per module = the catalogue `page`. Kinetic keeps the role editor.
- 31: The model has only View and Use per function. Q: where does Approve come from? Choice: a Use whose key is an approval type (`appr.type.*.use`) or an approve/decide button (`*.approve*.use`, `*.decide.use`) shows in the Approve column; every other Use is Edit.
- 32: Money / Admin-only come from `access_items` for the active company. If that table can't be read, no tags are shown (the database still refuses Admin-only items to staff).
- 33: Overview = plain-words summary per module (open and change / only look / approve), plus "Cannot open" and "ticked but closed because Admin-only". It replaces Compare roles on RKS only.
- 160: Viewers list = `access_overview_viewers` (SQL 0910), seeded by matching RKS members whose name starts with Siddharth, Seema or Rohit. Q: what if one of them is not an Admin? The Users page and `person_grants` stay Admin only, so a viewer must also be an Admin to see data; the list only narrows which Admins see the tab. Until 0910 is applied the tab shows to Admins only (`can_see_access_overview` missing → fallback).
- 34: People on RKS = the employee list (every internal RKS user, Admin + Staff; customers and agents are portal logins and stay on Portal logins). "No employee record" badge where `employees` has no row with the same email. SQL 0911 creates the missing rows (ids `emp-<user id>`, codes continuing EMP-nnnn, department Management for Admins, Operations for Staff; designation and phone left empty for HR to fill).

## Tests
- `tests/home/run.mjs` fails on origin/main before any change here (`'E1' !== 'E1,I1'`); not touched.
- `tests/booking/readback.mjs`, `tests/smoke/run.mjs`, `tests/roles/run.mjs` need Supabase credentials and were not run (no connection to Supabase, by rule).
