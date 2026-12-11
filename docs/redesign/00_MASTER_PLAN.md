# RKS redesign: master plan (11 Dec 2026, PM 10)

**Source:** `RKS ERP - dev spec for Ameya.pdf`, 68 pages (text: `RKS_REDESIGN_DEV_SPEC.txt`). The 207-page "everything" PDF is that spec's mockups and process drawings, plus the old fixes list.

**Goal:** the whole app moves to the Direction B look (navy rail, teal, light and dark), the new per-company roles, money cut in the database, separate import and export lifecycles, and SOA option B, ready for Siddharth to test tonight.

## Ameya's decisions (11 Dec)
- **Base branch:** DEV 24 pushes its branch as `rks-redesign-base`. Not main, nothing goes live. Every worker starts from it.
- **Roles:** the new spec wins. Real roles per company (Documentation, Ops/MNR, Accounts, Sales, Read-only, plus the Kinetic and Fedrex sets), a See/Edit/Approve tree, single-person changes, Compare roles. This replaces "Admin + Staff only" and today's "remove templates".
- **Left out even though the mockups show them:** Sales owner and Credit limit.
- **Exchange rates:** Chitra and Sudarshan (with the tick) and Admin can enter them. Currencies: USD, EUR, AED, GBP and SGD. Use the new look.
- **SOA:** option B is confirmed, Admin only, cut by RLS.
- **Dates:** "08 Dec 2026" (inside tables "08 Dec"), 24-hour times. INR uses Indian grouping (₹2,84,500); USD is shown as $5,625.
- **Ideas list in section 10:** NOT built. Only the 24 "issues found" are fixed (they are bugs).
- **Open questions in section 11:** keep the current behaviour until Siddharth answers.

## Workers and tracks (each owns its files, branch and migration range)
| Track | Who | Branch | Screens and work | Migrations (files only for Duets) |
|---|---|---|---|---|
| T1 Shell & design | Duet A | `redesign/shell` | Section 2 tokens, fonts, side rail, top bar, shared components, section 3 global rules; 01 Login, 02 Company chooser, 28 Settings (+ Appearance), 29 My page, 31 Search, 32 Notifications; the whole-app issues | 0600–0609 |
| T2 Ops lists | Duet B | `redesign/ops` | 03 Home, 04 Bookings, 05 Tracker, 06 Free days, 33 Hold, 34 Close, 35 DSR; their issues | 0610–0619 |
| T3 Booking pages | Duet C | `redesign/booking` | 07 New booking, 08 Overview, 09 Shipment, 10 Container info, 11 Documents, 12 Lifecycle, 15 Comments, 16 History; their issues | 0620–0629 |
| T4 Access & money DB, integrator | DEV 24 (this PC) | `redesign/access` | Section 6 money cut, section 5 roles DB, pages 36–45 for all 3 companies, import 27 / export 25 lifecycle lists, Appearance column. **Applies every migration** (proof + Ameya's yes). Merges all tracks at the end | 0570–0599 |
| T5 Finance & network | DEV 25 (new, this PC) | `redesign/finance` | 13 Booking invoicing, 14 Rates, 17 Invoicing (3 tabs), 18 Exchange rates (5 currencies), 19 Zoho sync, 20 SOA option B, 21–22 Agents, 23 Customers, 24 Approvals, 25 Reports, 26 Master data, 30 Bin and year close | 0630–0649 |
| TEST | TEST 10/11 (this PC) | worktree | Tests each merged build on localhost; updates `RKS_TRACKER.md` (new "Redesign" rows) | — |

## Shared rules for every track
1. **RKS first.** Kinetic and Fedrex keep working; the Users & Roles pages cover all three. Ticks are decided by the server: `can(key)` today, then `has_access()` from T4.
2. **Colours only through CSS variables** with these names (T1 sets the values; everyone uses the names from the start):
   - surfaces: `--bg` `--surface` `--surface-head` `--border` `--row-line` `--rail` `--rail-active` `--accent-tint`
   - text and accents: `--text` `--text-2` `--text-muted` `--accent` `--accent-hover` `--info` `--danger` `--warning` `--success`
   - chips: `--chip-{transit|arrived|customs|hold|booked|delivered}-{bg|fg}`
   - fonts: `--font-sans` (IBM Plex Sans), `--font-mono` (IBM Plex Mono)
   - No hex colours in components.
3. **Money never reaches staff.** Don't add money columns to staff queries. T4 provides staff views and a `money_visible()` check; until then, money blocks render only when `isAdmin`.
4. **Don't edit another track's files.** Shared pieces are owned by T1 (`src/components/ui/*`, layout, theme). If you need a change there, note it in your NOTES file and work around it.
5. **Duets have no database access.** Any DB change is a SQL file in your range under `supabase/migrations/`, plus a line in your NOTES file. DEV 24 proves it rolled back and applies it after Ameya's yes.
6. **Every commit builds** (`npm run build`). Push ONLY your own `redesign/*` branch. Never main, never merge a PR.
7. **Notes file:** each track keeps `docs/redesign/T#_NOTES.md` with Done, Not done, DB requests and Questions. Short lines.
8. Test bookings are never counted. No hard delete (use the Bin). Hold needs a reason. No Cancel.
9. **Loading:** grey placeholders, draw once, no splash on page change, no letter-logo flash.

## Order and timing (tonight)
| Time | What |
|---|---|
| 0:00 | DEV 24 pushes `rks-redesign-base` (with `docs/redesign/*` plans and the spec text). Ameya starts Duets A, B and C, plus DEV 25 |
| 0:00–1:00 | T1 commits tokens, fonts, rail and shared components first (checkpoint "T1-CP1"). T4 builds the money-cut views and roles tables. Others build screen structure using the token names |
| 1:00–5:00 | All tracks build their screens. T2, T3 and T5 merge T1-CP1 from `redesign/shell` once it's pushed |
| 5:00 | Every track pushes its last commit and its NOTES |
| 5:00–6:30 | DEV 24 merges in order access → shell → booking → ops → finance, fixes clashes, applies the pending migrations after Ameya's yes; TEST checks on localhost |
| 6:30+ | Ameya reviews and decides the push to main for Siddharth's test |

**Honest risk:** 35 screens plus a new roles model in one night is a lot. The priority if time runs short:
1. money cut in the database;
2. the new look on all screens;
3. bookings flow and the import/export lifecycles;
4. Users & Roles;
5. SOA option B;
6. the rest.

Each track works top-down in its list, so whatever isn't done is the lowest priority.
