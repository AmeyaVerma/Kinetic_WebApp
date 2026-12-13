# ShippingDesk speed and database health review (13 Dec 2026)

A read-only review of the app (repo `main` at `ec73af3`) and the live database (Kinetic-ERP-Mumbai). Nothing was changed on live, nothing was pushed to `main`, no migration was applied. Every number below was read from the live database's own statistics (`pg_stat_statements`, collected since 2 Dec), the Supabase request logs (last 24 hours) or the Supabase advisors.

## 1. What is actually making it slow

### 1.1 Two devices on one login restart each other (the "phone + laptop" slowness)

The database keeps **one** "active company" per login (`profiles.active_tenant_id`). Every device writes it, and every tab, on coming back to the front, checks it and **reloads the whole app** if it moved (`guardCompanyWall` in `src/store/useAuthStore.ts`). A refused call also rewrites it (`realignTenant` via `trackedFetch`).

Seen in the logs on 13 Dec, 9:44 to 9:49 am IST, one login on a Windows PC and an iPhone:

- 8 company rewrites (`PATCH /profiles`): 5 from the phone, 3 from the PC.
- 23 app restarts (each restart reads `memberships`): 11 on the PC, 12 on the phone.
- About 200 `my_access` calls in 3 minutes, plus refused (403) calls to `kl_mnr_board`, `kl_dnd_board`, `kl_do_board`.

So the devices take turns pulling the company back and reloading. Each reload re-runs the whole start-up (profile, companies, access list, screen data). The stopgap on `main` (6b217e7, "put the company back and retry once") makes the error rarer but still writes the shared value, so the ping-pong stays.

Even on the **same** company, every tab-focus does a profile read, an access-list read, a maintenance check, and the Supabase client's own session check, which fires `onAuthStateChange` and reloads the profile and company list again. With a phone that is woken often, that is a burst of calls each time.

### 1.2 Every request pays for the permission checks again, several times

Data volume is tiny: the whole database is 122 MB and 100% of reads come from memory. The time goes into the permission helpers that the rules call.

- A staff read of RKS parties (268 rows) takes **59 ms, of which ~54 ms is permission checks** and ~5 ms is the actual read. `can_read_masters()` alone took 37 ms.
- Just calling `auth_tenant_id()`, `auth_role()`, `can_read_masters()` and `is_staff()` once each costs **22 ms and 1,175 page reads**. Each helper re-works out the company, the role and the data-use rule from scratch (`auth_role()` calls `auth_tenant_id()` again, `can()` calls both again, `data_use_pending()` re-works out the company a third way).
- Some rules call a function **once per row**, not once per query, so the cost grows with the list:
  - `bookings`: `portal_can_see_booking(id)` runs for every row, even for staff (it is OR-ed with the staff rule).
  - `approvals`: `appr_view(entity_type, ...)` plus an `access_catalogue` lookup per row. The approvals list averages **1.4 s** (max 7.9 s).
  - `parties` and others: `is_rks_tenant(tenant_id)`, `ff_rules_tenant(tenant_id)`, `ticks_tenant(tenant_id)` per row.
  - `access_catalogue` has been looked up **2.07 million times** in 11 days and `access_grants` 0.92 million, almost all from these checks.
- 452 "more than one permissive rule" warnings: most tables have a `read X` rule and a `write X` rule `FOR ALL`, so a read runs both. 340 of 616 rules are written for role `public` (so also `anon`).

Slowest calls since 2 Dec (mean / max):

| Call | Calls | Mean | Max |
|---|---|---|---|
| `my_access()` (the screen's access list) | 30,609 | 319 ms | 8.0 s |
| `ff_steps_for(p_ff)` | 16,387 | 325 ms | 1.0 s |
| approvals list | 3,578 | 1,381 ms | 7.9 s |
| containers list | 511 | 1,634 ms | 7.8 s |
| `rks_at_risk()` | 440 | 1,786 ms | 7.5 s |
| `rks_alerts()` | 1,153 | 1,335 ms | 7.9 s |
| `rks_today_items()` | 594 | 1,040 ms | 5.6 s |
| notification outbox list | 1,800 | 993 ms | 5.4 s |
| parties list | 711 | 930 ms | 7.2 s |

`my_access()` alone has used **2.7 hours** of database time in 11 days. Maxima of 7 to 8 s on calls that normally take 100 ms point to the server's processors being full at those moments: `max_connections` is 60, which matches the smallest compute size, and the Auth server has a 10-connection pool.

### 1.3 The screens ask for a lot, often, with no shared memory

- 1,218 direct database calls are spread across components, 98 of them `select('*')`. There is no shared cache layer, so two components on one page ask the same thing twice and every screen open asks again.
- Opening one RKS booking makes about 12 to 15 calls (`my_access`, `ff_steps_for`, `ff_lifecycle_ticks`, `ff_step_dates`, `ff_containers`, `ff_doc_files`, `ff_payment_summary`, `ff_missing_mandatory`, `ff_free_days`, `chas`, `rks_booking_stage`, profile ...). Ticking a step re-asks most of them (`bumpLifecycle`).
- Whole tables are loaded into the browser: `fetchBookings`, `fetchParties`, `fetchContainers`, `fetchContainerActivities`, `fetchContainerActivityMarks`, approvals, charges. `BookingDetailPage` reloads **all** bookings to show one. This is fine at today's size and will not be at 10x.
- `my_access` is the most-called request of the last 24 hours (8,333 calls, one login made 6,726). Its 60-second cache lives in memory, so every reload (see 1.1) throws it away, and every tab-focus asks again.
- Polling per open tab: maintenance check every 30 s (1,791 calls in 24 h), version check every 5 min, RKS warnings every 5 min, Kinetic booking status every 60 s, the new-booking draft saves every 4 s while it changes.
- Start-up loads the profile and the company list twice (`getSession().then(...)` and the `INITIAL_SESSION` event both do it), and again on every token refresh.
- `booking_reuse_blockers` was called **804,517 times** since 2 Dec. It is not in today's top calls, so the loop looks gone, but it is worth one check on the booking header (`RksFlagBar`).
- "Real time" today means "fresh when you open the screen". Only `notifications` is published for live updates (one channel). Other people's changes appear only after a refresh or a re-open.

### 1.4 What is fine

- Screens are already split: 96 pages load on demand, and the heavy libraries (PDF, charts, OCR, Excel) are not in the first download. The first download is about 1 MB of source, mostly the 5,000-line data store. I could not build to measure the real bundle, because that needs a package install and the lock file on `main` was noted as out of sync.
- Indexes exist on the hot "per booking" columns (`ff_shipment_id` on ticks, step dates, containers, files), and on notifications.
- Cron jobs are light (all under 0.2 s).

## 2. Database structure and long-term health

- **1,008 functions, 904 of them `SECURITY DEFINER`.** The advisor lists 643 that any signed-in user can call directly through the API and 46 that a signed-out visitor can call. Each is a door that must check its own permission.
- **294 tables**, plus 6 backup tables in `public` (for example `m5_backup_0833_role_grants`, `access_grants_backup_0286`) and a `test_archive` schema with 56 tables without a primary key.
- **222 foreign keys without an index** (79 on booking, invoice, BL, approval and container tables), **43 indexes never used**.
- One view (`booking_charge_lines`) runs with its owner's rights, which skips the row rules. 21 functions have no fixed `search_path`. Leaked-password protection is off. `pg_net` sits in `public`.

### Migration history

- The repo has **562 files** in `supabase/migrations`: 491 migrations and **71 `_proof.sql` files in the same folder**. The Supabase CLI would run the proof files as migrations.
- **70 numbers are used twice or more** (0655, 0700, 0720, 0800 to 0811 ...). Ordering depends on the file name after the number.
- The live database's migration history has **290 entries** with names and timestamps that do not match the repo (for example `rks_phase3_bookings`, `kp7_0315_staff_role_only`). 38 repo migrations in the 0321 to 0559 range do not appear in the live history at all, because they were run as plain SQL. So neither side can tell you what is really on live.
- The same objects are redefined over and over: `approval_matrix`, `handle_new_user`, `guard_ff_booking_edit` and `rks_master_add` 6 times each, `auth_tenant_id` 5 times. To know what a function does today you have to read the last file that touched it, or ask live.
- There is no `supabase/config.toml`, no CI workflow, and no automated RLS tests. `supabase/tests` holds seed files only. Checks run by hand (`npm run check`).

## 3. Plan, in order

### Quick wins (days, small risk)

1. **Stop the device ping-pong without touching the core rule yet**: on tab-focus, do not reload when the saved company moved; just put it back (or better, see step 6). Remove the extra profile and company reload on `TOKEN_REFRESHED` and the double start-up load.
2. **Keep the access list across reloads**: cache `my_access` in `sessionStorage` per person and company (5 minutes), and stop re-asking on every tab-focus. Expected: `my_access` calls drop by 80 to 90%.
3. **Cut polling**: maintenance check every 5 min plus on focus (not 30 s), and only in the visible tab. Same for the 60 s Kinetic status.
4. **Add a small query cache** (TanStack Query) for the hot reads: access list, masters (`chas`, ports, currencies), booking lifecycle bundle. Same question, one answer, for 30 to 60 s.
5. **One call for one booking page**: a single `rks_booking_page(p_ff)` function that returns steps, ticks, dates, containers, files, money summary and missing fields in one go, instead of 12 calls.
6. **Fix the per-row rules** on the worst tables (approvals, bookings, parties, containers): move `portal_can_see_booking(id)` into a separate rule `TO authenticated` that only portal users reach (or check `portal_kind()` once first), replace per-row `is_rks_tenant(tenant_id)` with a once-per-query check against the active company, and drop the duplicate `FOR ALL` read path by splitting write rules into insert, update and delete.
7. **Index the 79 hot foreign keys** and the approvals list order (`tenant_id, requested_at desc`). One migration, no data change.
8. **Check the compute size** in Supabase (Settings > Compute and Disk). If it is the smallest size, one step up gives more processor headroom. This is a cost decision for you.

### Bigger fixes (1 to 3 weeks)

9. **Send the company with each request** (the lasting fix for 1.1). The browser adds a header `x-company-id` to every database call (the app already wraps every call in `trackedFetch`). `auth_tenant_id()` reads that header first, checks the person is a member, and falls back to the saved value only when there is no header (cron, edge functions). Then each tab is its own company, nothing is written on switch, and `realignTenant`, `guardCompanyWall` and the reload-on-switch can all go. A draft is in section 4.
10. **Work out "who am I" once per request**: one `request_ctx()` that computes user, company, role, data-use and Kinetic/RKS flags once and keeps them for the rest of that request, and make `auth_tenant_id()`, `auth_role()`, `can()`, `is_staff()` read from it. This removes most of the 20 to 50 ms each call pays today.
11. **Rewrite `my_access()`** to one join against the grants with the RKS/Kinetic flags worked out once, not per catalogue row.
12. **Load lists by page** (50 rows, filters on the server) instead of whole tables, starting with bookings, parties, containers and approvals.
13. **Real live updates where people work together**: publish `ff_shipments`, `ff_lifecycle_ticks`, `approvals` and `bookings` for live updates, one channel per company, and patch the one changed row into the list instead of reloading it.

### Migrations and long-term maintenance

14. **Freeze and rebase**: take one baseline of live as it is today (`supabase db dump --schema public`), check it into `supabase/migrations/<timestamp>_baseline.sql`, mark it as applied on live (`supabase migration repair --status applied`), and move the 562 old files to `supabase/archive/`. From then on, the history on live and the files in git are the same list.
15. **One naming rule**: timestamped names from `supabase migration new <name>`; never reuse a number; proof files go in `supabase/proofs/`, never in `migrations/`.
16. **Never edit or re-run an applied file**; every change is a new file. Never apply SQL through the SQL tool on live; only `supabase db push` from `main` (or the GitHub integration).
17. **Declarative schema for functions and rules**: keep the current definition of each function and policy in one file per area (`supabase/schemas/access.sql`, `bookings.sql` ...) and generate migrations from the difference (`supabase db diff`). That ends "read the last of six files to know what `approval_matrix` does".
18. **Preview databases**: turn on Supabase Branching for the GitHub repo, so each pull request gets its own database with the migrations applied; test there, merge, and `main` deploys to live.
19. **CI on every pull request**: build, lint, the existing tests, `supabase db lint`, the advisors (fail on new errors), and **RLS tests with pgTAP** (`supabase test db`): for each role and company, which rows it can read and write. Start with the company wall and the "staff never see sell rates" rule.
20. **Clean up once, carefully**: drop backup tables and `test_archive` after a dump, revoke `EXECUTE` from `anon` and `authenticated` on functions that are only used inside rules or triggers, fix the one owner's-rights view, turn on leaked-password protection.

## 4. Draft for step 9 (not applied anywhere)

Browser, in `trackedFetch` (`src/lib/errorTracking.ts`):

```ts
const company = useAuthStore.getState().activeCompanyId
if (company && url.includes('/rest/v1/')) {
  init = { ...init, headers: { ...(init?.headers as Record<string, string>), 'x-company-id': company } }
}
```

Database (one new migration; also used by `data_use_pending`):

```sql
create or replace function public.requested_company() returns uuid
language sql stable security definer set search_path = public as $$
  select m.tenant_id
    from public.memberships m
   where m.user_id = auth.uid()
     and m.tenant_id = nullif(current_setting('request.headers', true)::json ->> 'x-company-id', '')::uuid
$$;
-- auth_tenant_id(): coalesce(public.requested_company(), <today's lookup>)
```

The header is only trusted after the membership check, so a person can never name a company they do not belong to. Realtime and cron have no header and keep today's behaviour.

Before this goes to live it needs: a preview database run, the RLS tests from step 19 for RKS, Kinetic and Fedrex, and a check that the CORS settings let the new header through.
