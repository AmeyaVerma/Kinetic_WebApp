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

## Block B decisions (questions and the choice made)
- Item numbers 168–171, 178, 182, 183 came as one list of changes. Q: which number is which change? Choice: 168–171 = menu only what opens + the no-access note + no "View only" flash; 178 = Master data texts; 182 = Import from Excel hidden; 183 = Reports (Collections tab and GP wording); the Security tab texts are committed as "168-183 (Security texts)".
- 168–171: the menu already filtered by the same ticks as the route guard, so it is unchanged. The guard now shows "You don't have access to this — ask an Admin." in place on RKS (Kinetic keeps its redirect). The two "View only" booking notes wait for the ticks to load. The Agents page no longer bounces before its ticks load.
- 178: the Master data hub note follows the person's ticks (Edit, add from a booking with approval, or look only). Pages that say "only an Admin can edit" were left as they are: their edit controls really are Admin only on screen.
- 182: staff never see an Import from Excel (SOA give-backs button hidden; /master/import shows the no-access note on RKS). The Admin database page is Admin only already.
- 183: staff on RKS never see the Gross profit tab, the Collections (Zoho) tab or "gross profit" in the page text, even by address (?tab=).
- Security texts: the sign-in policy (security_settings) has no company column, so it says it applies to the whole app; two-factor is optional until an Admin turns on "Require two-factor"; the account count names the real cap of 30 (SQL 0154/0182, counted across companies). Kinetic keeps its old texts (Kinetic screens unchanged), including its "of 10 accounts", which is out of date there too.
- 141: one Security place = Settings > Security. Admins find the sign-in policy there under their own settings; the Workspace card is back in Settings > Company. The Users and Permissions Security tab is gone on RKS.
- 143: tabs kept are the ones still used. "Older: Members & KYC" is still used (add member, maintenance, KYC checks), so it is renamed "Add people and KYC" rather than removed.
- 174/175: My requests (/my-requests, in the profile menu, RKS only) reads approvals_staff (money-cut copy, SQL 0656) filtered to entity_type booking_close and requested_by_user = me; falls back to approvals before 0656. No SQL. Rejected rows are red with the reason.
- 35: Existing KYC store reused (employee_kyc, employee_kyc_files, kyc-files bucket, kyc_* functions). The KYC form is also a normal page (/my-kyc). Banner (Later hides it for the day on that device) + a daily item in the warning icon for staff; Admins see pending staff in the warning icon and on Add people and KYC (from access_people). Q: what if an Admin rejects a KYC? Today kyc_decide sets the person's sign-in to Rejected, which locks them out. Choice: SQL 0912 keeps an Active RKS person Active on rejection (KYC row still Rejected with the reason, so the reminder returns). Q: the "Require employee KYC" switch still blocks new members when on. Choice: left as it is (an Admin decision); its text now says off is the usual choice and that staff are reminded.

## Tests
- `tests/home/run.mjs` fails on origin/main before any change here (`'E1' !== 'E1,I1'`); not touched.
- `tests/booking/readback.mjs`, `tests/smoke/run.mjs`, `tests/roles/run.mjs` need Supabase credentials and were not run (no connection to Supabase, by rule).
