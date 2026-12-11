# Track T4: Access, money cut and database, plus integrator (DEV 24, this PC) — branch `redesign/access`, migrations 0570–0599

Read: `00_MASTER_PLAN.md`; spec sections 5, 6, 7, 9; screens 36–45.

## Step 0 (now, before anything else)
1. Create branch `rks-redesign-base` from your current tip (it holds the audit, PR 1, Sentry and the paused Stage 2).
2. Copy into it under `docs/redesign/` the plan files from `Kinetic_Docs\Master PDFs\RKS\plan\`:
   - `00_MASTER_PLAN.md`
   - `T1_SHELL.md`, `T2_OPS.md`, `T3_BOOKING.md`, `T4_ACCESS_DB.md`, `T5_FINANCE.md`
   - `RKS_REDESIGN_DEV_SPEC.txt`
3. Commit, then **push that branch only**: `git push origin rks-redesign-base`. Ameya said yes to this branch push. **Never main.**
4. Create `redesign/access` from it and tell PM 10 the hash.

## Then, in this order
1. **Money cut (section 6), first:**
   - Staff views of bookings, booking rates, invoices, customers and agents with **no money columns**.
   - A `money_visible(company)` SECURITY DEFINER function: true for a company Admin, or later for `has_access(...,'see')` on a money item.
   - Profit and margin come only from SECURITY DEFINER functions that return NULL for others.
   - RLS on the money tables (agent sell, buy, rebate, cost, vendor bills, every `soa_*` table, agent commission, Fedrex margin) = Admin only until the new ticks apply.
   - The same check on exports, the DSR, search, notifications, history diffs and Realtime.
   - Proof: rolled back as Chitra shows zero money rows or columns.
2. **Roles DB (section 6 tables):**
   - Tables: `access_items` (load the current 338 RKS lines plus the Kinetic and Fedrex lines, with `admin_only` and `money` flags), `roles`, `role_grants`, `user_roles`, `user_changes`, `user_yards`, `access_log`.
   - `has_access(user, company, item, level)`: roles added together, then the person's single changes on top.
   - A trigger refuses a `role_grant` on an `admin_only` line.
   - Seed the default roles per company from the spec's "Default ticks per role" tables.
   - Map existing people: Chitra → Documentation, and so on. **Make a dry-run list first, then Ameya's yes.**
   - Keep `can(key)` working: it reads `has_access` once the switch is flipped. Until then, the old ticks.
3. **Lifecycle lists:** the import 27 and export 25 steps (section 7) in the Lifecycle steps master, with a `kind` (import/export). Existing ticks are mapped by name. **Dry-run list, then yes.**
4. **Pages 36–45 (Users and Roles for RKS, Kinetic and Fedrex):**
   - Tabs: People, Roles (role editor with tree, See/Edit/Approve, filters, search, Save/Compare/Duplicate), Compare roles, Person access (roles + companies, changes from role with who/when, Reset to role, Preview as person, read only), Waiting approval, Portal logins, Login history, Security.
   - Fedrex adds yards per person.
   - The warning card shows when two-step sign-in is off for Admins.
   - Staff get LockPage.
5. **Section 9 fixes:**
   - Chitra's profit tick (already done in 0554: confirm it).
   - Kinetic Agents listed twice; Advit has no role; the Users list mixes companies with customers and agents.
   - Fedrex: a card to switch off the 5 test logins (don't switch them off without Ameya's yes).
6. **Apply the Duet migration files** (0600–0629) and DEV 25's (0630–0649) as they arrive. Each one: rolled-back proof, then **Ameya's yes in this chat**, then apply.

## Integrator (from about hour 5)
1. Fetch `redesign/shell`, `redesign/booking`, `redesign/ops` and `redesign/finance`.
2. Merge into `redesign/access` in this order: shell → booking → ops → finance.
3. Fix the clashes and run `npm run build`.
4. Send TEST the hash for each merge.
5. **No push to main.** Ameya decides after review.

## Rules
- Fill in the `Built` cells in `Kinetic_Docs\RKS_TRACKER.md` under a new "Redesign" group.
- Any blocked apply: ask Ameya in this chat.
