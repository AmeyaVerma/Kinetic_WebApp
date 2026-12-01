# DEV notes for the next DEV chat (written 1-2 Dec 2026, after Phase 5 and the leftovers batch)

## Where things are
- Main checkout: `C:\Users\ameya\OneDrive\Desktop\kinetic-erp`. The DEV worktree was `.claude\worktrees\dev-spec3-18ffc3`, branch `claude/dev-spec3-18ffc3`. Start a new worktree from `main`.
- Supabase project `blqmdglrfejfketjldvj`. GitHub `AmeyaVerma/Kinetic_WebApp`; main auto-deploys to Vercel.
- **main = f473d2f.** Everything below is pushed and live. Migrations applied up to **0195**.
- Test credentials: copy `.env.test` and `.env.local` from an existing worktree into the new one (git-ignored; never print them). `npm install` first.

## What is built (Spec v3, RKS)
- Phases 1 and 2 (safety, sign-in and access), Phase 3 (bookings model and rules), Phase 4 (lifecycle lists per mode), Part 0 (P3b gaps), Phase 5 (invoicing, mostly), Phase 6 (look and wording, partly). See `docs\RKS_SPEC_V3_PHASES.md`.
- Migrations: 0183/0184 Phase 2 fixes; 0185 booking rules; 0186 lifecycle lists; 0187/0188 tracker view (the 0187 file already includes security_invoker; 0188 was applied as its own one-liner); 0189 P3b; 0190 approval types; 0191 invoicing (PF/CN/DN numbers, one currency, discount %, draft claim, restore); 0192/0193 Zoho pre-push checks (0193 is the working one); 0194 note approval, deleted list, item approval, container search; 0195 who may request an invoice item.

## NOT built / still open (from the plan and the spec)
- Zoho read-back of status and contact auto-create (need real Zoho; Ameya deferred). Never call real Zoho from a test.
- Server-side invoice PDF: Ameya chose to KEEP the browser-built PDF (no edge function).
- Phase 6 leftovers: the older Reports (Bookings, Gross profit, Receivables ageing) are not on the new `ReportLayout`; "?" help text only on a few fields; disabled-button tooltips are generic plus the wizard; the C10 wording sweep covered what a search found, not every screen.
- Part 0: the container-number rule is enforced on RKS bookings (server) and in Tracker search; not in SOA, detention or import screens.
- Not walked by anyone: a second Admin approving a credit note (test-admin-2 has no password); the Kinetic invoice spot-check; the two-user draft lock in a browser (checked at database level only).
- Phase 7 onward (Documents, Customers/agents/masters, SOA rework, Agent give-backs, Approvals/audit/alerts, Phase-1 features, Motion, Go-live) not started.
- Small S3s logged by TEST in `docs\TEST3-REPORT.md` (test-spec3 worktree): sidebar `ENFORCED_TABS` is stale; logos on sign-in and top bar; blank WHO on some login-history rows.

## Rules that bit us (keep)
- A new migration needs Ameya's yes in the DEV chat EVERY time, including a one-line fix (the safety classifier blocks `apply_migration` without it).
- `create or replace view` DROPS `security_invoker`; always write `with (security_invoker = true)` (0187 exposed the Tracker for a short time).
- `raise exception` needs a string literal format (no `::text` cast). `text[] || 'literal'` fails; use `array_append`. After `perform set_config(...)`, `found` is true, so use `get diagnostics n = row_count`.
- A BEFORE trigger that returns NULL (route_master_change) skips row security: it turns a write into an approval before the policy can refuse. Add a role guard trigger that sorts BEFORE it (`aa_guard_...` before `aa_route_...`).
- `approvals_entity_type_check` lists every allowed type: add a new type there in the same migration.
- The server assigns booking numbers (RKSF + FY + 6 digits) and PF/CN/DN numbers; the client must wait for the insert result (`awaitFfInsert`).
- Windows shell: heredocs with apostrophes break; write edit scripts to the scratchpad with the Write tool and run them. A removal-looking command may be blocked by the safety check. `tsc --noEmit` checks nothing; use `npx tsc -b`. The Write tool needs a Read of an existing file first, and refuses paths in the main checkout from a worktree session.
- The RKS look is CSS scoped by `html[data-company='rks']` in `src/index.css` (set in `Layout.tsx`). Read-only values carry `data-readonly`.
- Shared test accounts: ask TEST "quiet?" before the role test or smoke; tell TEST "suite done" after.

## Checks (Ameya's rules)
- Always `npx tsc -b` and `npx vite build`. Role test (`node tests/roles/run.mjs`, 827 checks) only when a hand-off changes database rules. Smoke (`node tests/smoke/run.mjs`, about 10 min, run in the background) before each push. `node tests/invoice/calc.test.mjs` for invoice maths.
- In each hand-off to TEST: one line of what the role test already covers, and whether any shared part changed.
- Never push or apply a migration without Ameya's own yes in the DEV chat (one ask per batch).

## Test data left (cleared only in Phase 14)
- Bookings RKSF2627000001..7, a Tax Invoice (USD 1,180) on RKSF2627000007, draft Credit Note CN2627-0001 (approval pending), Debit Note DN2627-0001, pending hazardous and delete approvals on RKSF2627000006, "TEST RKS Party" now has an IEC.

---
# Update after Phases 7 and 8 (2 Dec 2026, DEV on branch claude/silly-leakey-d1efcb)
Migrations applied: **0196** (Phases 7 and 8 schema and rules) and **0197** (copied 229 real Kinetic customer parties into RKS Parties; Kinetic untouched; `parties.source_party_id` traces each copy). Role test: 861/861.

## Phase 7 (Documents)
- Five generated documents on one pattern: Generate (prefilled from the booking, "changed from booking" markers), Save as draft (`ff_doc_drafts`), live Preview, Download PDF, Download Word (`docx` package), Copy text, Duplicate (start from an earlier issued document of the same customer), Issue. Re-issue keeps the number, makes the next version, marks the old one SUPERSEDED (still viewable). Code: `IssueDocumentDialog.tsx`, `src/lib/docSpec.ts` (one DocSpec feeds PDF, Word and copy-text), `GenericDocument` in `RksDocuments.tsx` (DO request, Job order, HBL draft); CAN and Freight Certificate keep their approved templates.
- New number series: DOR, JO, HBLD (`RKS/DOR/2026-27/0001`). Job order is internal and can never be shown on the portal (server).
- Uploads: PDF, JPG, PNG, DOCX, XLSX, 15 MB, enforced by the bucket, `add_ff_doc_file` and `uploadRules.ts`. Stored name is booking no. + type + version. "Visible to portal" flag and "Approved" mark are set by Documentation/Admin only (server functions). The portal does not read the flag yet (no portal document list for RKS exists).
- E1.3 checklist per booking type in `src/lib/docChecklist.ts`; Documents tab shows Missing / Uploaded / Approved with the step that needs each; the lifecycle tab warns on a step whose document is missing. Only the MSDS of hazardous cargo blocks, and that block is the existing server gate in `tick_ff_step` (it reads `msds_path`, which an upload to the MSDS slot now sets). No virus scan: Supabase Storage has none built in.
- Word download is written to the export log (kind `docx`).

## Phase 8 (Customers, agents, masters)
- Parties: duplicate check `party_duplicates` ("did you mean" on Add Party, RKS), Admin-only `party_merge_proposals` + `merge_parties` (page `/master/parties/merge`, link "Find duplicates"); merge repoints every FK, keeps the dropped record Inactive with `merged_into`, refuses test-with-real, and is refused if a linked record (e.g. issued invoice) cannot move. RKS refuses placeholder parties (TO ORDER, SAME AS CONSIGNEE). The 229 imported parties have role Customer only; Siddharth sets real types (shipper, consignee, notify, agent, vendor) by hand. No exact duplicates were found at import; merge tool proposes near-matches.
- Customers page (RKS only): no Credit limit column, no Pending Credit Requests, no credit box in the detail. Blacklisted kept. Kinetic unchanged.
- Agents: tab "Agreement & charges" (agreement file dates; agreed-charges table). Changes go through `request_agent_charge_change` (Admin) and `decide_agent_charge_change` (a DIFFERENT Admin, via Approvals); history in `agent_charge_history`. Active needs country and short code (`code`) on RKS (trigger `ab_guard_agent_active`). The six RKS agents are still "Needs review"; Mesco is left to Ameya. Phase 9 should read `agent_agreed_charges`, not `soa_agreements`.
- Vendors: Not-built tiles hidden; the 36 imported Inactive records (6 CFS, 26 yards, 4 surveyors, all in the Kinetic company's data) are cleared one at a time with `clear_vendor_review` (Admin, tick "I read the note"). Direct status edits by an Admin still work as before (not blocked).
- Masters: Banks, Payment terms, Incoterms (`master_*`), seeded for RKS; new/changed records by non-Admins go to approval, duplicates refused first (trigger `aa_dup_master`). Vessel name/IMO duplicate check on insert and on name/IMO change. Surveyors tile hidden on RKS Master Data (one entry: inside Vendors).

## Not done / open
- I10: the invoice, credit note, proforma and quote PDFs still use their own layout; CAN, Freight Certificate, SOA and the three new documents share `docKit`. Moving the invoice onto docKit needs Siddharth's eye on the approved invoice format.
- CAN email: the letterhead still prints `docs_email` (pricing@rks-global.com, set in 0162); Siddharth has not given the imports email, so it was not blanked.
- "Cross-booking Duplicate" lists the last 12 issued documents of the same customer, not all.
- Second-Admin approval of agreed charges is covered by the role test only up to "the same Admin is refused"; test-admin-2 has no password.
- Role test leaves one pending `agent_charges` approval on ZZTEST AGENT (test data, Phase 14 cleanup).

---
# Update after Phase 9 (SOA rework), 2 Dec 2026. Migrations 0198 and 0199 applied; Phase 10 NOT built (see the end)
Reused the SOA of 0167/0168 (tables, `soa_*` functions, `SoaPage`, `SoaMonthPage`, `soa.ts`). Nothing second was built. The two ZZTEST SOA months (Nov, Dec 2026) were kept and moved from Final to Completed.

- **Statuses:** Draft, Finalised (awaiting receipt), Completed, Reopened (an editable Draft again). `soa_finalise` refuses while a line is Not matched (and not Overhead) or has NO RATE (and not accepted). `soa_attach_receipt` (Finalised only, file in `<company>/soa/`) then `soa_complete`. Only a Completed month carries its closing balance to the next (`soa_open`, `soa_chain`). Opening balance is editable while Draft/Reopened.
- **Reopen:** Finalised to Reopened is one Admin with a reason. Completed needs a second Admin: `soa_reopen` makes an approval (`soa_reopen`), `decide_soa_reopen` (a different Admin, via Approvals) applies it. With no other active Admin (`soa_other_admins()` = 0) the reopen is recorded with "single approval". test-admin-2 has no password, so only "the same Admin is refused" is tested.
- **Agreement read-only from the agent profile:** `soa_line_status` now reads `agent_agreed_charges` (USD, name match, size, valid on the line date). `soa_agreements` tables are no longer read (left in place). `AgreementPanel` shows the agreement file (PDF viewer) and the charges valid that month; banner "No agreement on file" when the agent has no AGREEMENT file. Cross-check labels: OK, OVER, UNDER (new status `Below agreed`), NO RATE; `soa_accept_line` accepts a difference with a reason; `soa_recheck` (the Save draft button) re-runs the check after the agent's charges change.
- **Section tabs:** `src/lib/soaSections.ts` holds the Litco columns. One row = one B/L with a column per charge; the database still holds one LINE per charge (shared `extra.row`), so every charge is checked on its own. Transhipment charges are all treated as expenses (agent's charges to us); Exports/Imports have Collections and Disbursements/Expenses. Other bills: one amount, collection or expense. D&D tab: `soa_set_dd_slabs` (3 slabs, commission %, recovery, net payable) feeds a section D line. `soa_refresh` no longer computes days x rate itself (agent charges have no free days); the Admin types the slabs.
- **Unmatched tab:** `soa_link_line` or `soa_set_overhead` with a reason. A line typed without a booking is matched by B/L no., then container no.; Other bills (E) never count as unmatched.
- **Container rule:** trigger `soa_container_guard` on `soa_lines` and `soa_dd` uses `iso6346_problem` (4 letters, 7 digits, check digit).
- **Duplicate warning:** `soa_duplicates` shows "DUPLICATE ... also on <month>" per line. **Booking page:** `OnSoaChip` (Admin only). **Reports:** period choice Month, Quarter, Financial year (Apr-Mar), Calendar year (`periodRange` in `soa.ts`). **PDF:** DRAFT watermark while Draft/Reopened; Excel and PDF in every status.
- **Files (0199):** the generic `ff-doc-files` read/insert policies let Operations and Documentation reach `<company>/soa/`. A restrictive policy "soa files admin only" now limits every command on that folder to Admins. The role test proves it (open, download, upload refused for ops, documentation, finance).
- **Role test:** 929+ checks; the Phase 9 block covers non-Admin reads of the 5 SOA tables, every `soa_*` function, files, the container rule, Finalise/Complete/receipt/reopen rules and the second-Admin step.
- **Not done in Phase 9:** bank details block on the Summary and PDF; the upload of an agent's statement still lands lines by booking/B-L only (the container column is not mapped); the D&D "free days" come from nowhere yet (type slabs by hand).

## Phase 10 (agent give-backs, G1 to G15): NOT built
Phase 9 was finished and tested first because both together do not fit one DEV context. Phase 10 starts in a fresh DEV chat from this commit: tables `soa_giveback` and `agent_year_statement`, new `soa` carry-forward fields, Excel import with preview, "Agents to settle" (job OFF), disputes, year-end statement, late lines, profit = collections - expenses + give-backs. The approval type `soa_no_carry` is already allowed by migration 0198.

---
# Update after Phase 10 (agent give-backs and SOA extras, G1 to G15), 2 Dec 2026. Migration 0200 applied (Ameya's yes). Role test 992/992.
Built on the Phase 9 SOA (no second SOA). Everything Admin only: RLS read for Admin, no direct writes, every change through a `soa_admin()` function, files under `<company>/soa/` (0199 policy).

- **Tables:** `soa_giveback` (+ `soa_giveback_notes` history), `agent_year_statement`, `soa_nothing_to_settle`, `soa_settle_email_queue`. New on `soa_months`: `carried_to_soa_id`, `carry_excluded` (+reason/by/at), `carry_closed`, `status_before_carry`, `bf_snapshot`, `disputed_carried`. New `soa_lines.original_month`. Rows lock with the SOA (trigger `soa_gb_guard`); the container rule trigger also covers give-backs.
- **Give-backs tab** (`SoaGivebackUi.tsx`): types Rate difference, Detention, Demurrage, Other, Prior period. The server (`_soa_gb_eval`, via `soa_gb_preview`) decides LINKED / NOT MATCHED / ERROR / SKIPPED and the owed amount; the form and the import preview both call it. Other-agent booking needs a tick; Prepaid shows a note; same container + type twice is refused. Status (Draft / Finalised / Settled) is derived from the SOA, never stored. Agent rate prefill uses the agent's newest agreed charge whose name contains "freight".
- **Import (G10):** template is a CSV (opens in Excel); .xlsx/.csv up to 500 rows; editable preview, untick, Import (`soa_gb_import`), skipped/error file download, optional "Keep a copy" (stored in `<company>/soa/giveback/`, path in `soa_reopens.file_path`). Import is logged in the SOA history.
- **Money:** Net payable = collections - expenses + previous balance + Brought-forward lines - Agreed give-backs. Disputed rows are not deducted and show as "Disputed, not deducted". Profit = collections - expenses + give-backs in the SOA reports (card, shipment table column, profit by agent, by month, per container). Unmatched give-backs count in the totals only. Tile "Give-backs this period" and chart "Give-backs by agent" split by type.
- **Disputes (G12):** `soa_gb_set_dispute` (note up to 300, history). `soa_finalise(p_month, p_with_disputed)` refuses while Disputed rows exist without the tick; with it, `disputed_carried` is set and the rows are copied into next month's SOA as Disputed (`_soa_pull_disputed`, at Finalise if next month exists, else when it is opened).
- **Carry-forward (G14):** opening a month marks every earlier unsettled, non-excluded SOA of the agent as carried to it. `soa_carry_list` computes the "Brought forward from <month>" lines (own net of each earlier SOA, so no double counting); frozen into `bf_snapshot` at Finalise. A carried SOA cannot be Completed alone; Completing the carrier closes it (`carry_closed`, status Completed, `status_before_carry`). Reopening the carrier undoes that (`_soa_undo_forward`) and removes the disputed copies from an open next month. Opening for a month whose previous SOA is unsettled is 0.00, not null. "Do not carry forward": `soa_no_carry` (reason; second Admin via approval `soa_no_carry`, handled in Approvals by `decide_soa_no_carry`; single approval recorded when no other Admin).
- **Agents to settle (G11):** panel on the SOA page and Admin tile on Home (`soa_agents_to_settle`: last 6 months before this one; agent with a linked booking or any SOA line, or an unfinished SOA; no SOA / Draft / Awaiting receipt; amber 10 days, red 30). "Nothing to settle" with a reason. **Email job is OFF:** `soa_settle_email_run` only queues into `soa_settle_email_queue` on the 7th and 25th, only if `security_settings.soa_settle_emails` = true (it is false), and cannot be called from the browser. No scheduler is attached and no sender exists.
- **Year-end statement (G13):** dialog on the SOA page and on the agent's SOA tab (`SoaExtras.tsx`, `SoaYearDocument.tsx`). Completed months only; others red "Not completed" with a warning; PDF with signature block, version, stored under `<company>/soa/year/`; Excel (CSV); upload of the signed copy marks it Confirmed. "Payments made" is shown as the receipt name (no payment amount is stored).
- **Late lines (G15):** Prior period give-back type with an original month; ordinary lines can carry `original_month` (function `soa_mark_prior`, NO screen control yet). Reports count both in the original month. A Completed SOA offers "Add as prior period in the open month" (opens this month, passes `?prior=YYYY-MM`).
- **Booking page:** the Admin chip "Give-back USD 120 on <agent> SOA, <month>" next to "On SOA".
- **Tests:** `tests/soa/kpi.test.mjs` (profit, summary, periods, prior month); role test Phase 10 block (+63): non-Admin refusals for 5 tables and 14 functions, G7 numbers, skipped/error rows, duplicate refusal, dispute history, Finalise with Disputed, read-only after Finalise, carry list, carried SOA cannot Complete alone. It reopens January and February 2026 test SOAs and deletes its rows at the end, so it can run again.
- **Not done / open:** completing the carrier closes the earlier SOA is NOT in the role test (Complete is permanent; TEST walks it on a test month). Second-Admin approval of Do-not-carry untested (test-admin-2 has no password). No screen control for `soa_mark_prior` on ordinary lines. The profit tables in Reports (other than the SOA reports) are not changed; give-backs are shown only in the SOA reports and profit pages built on `soa.ts`. The SOA PDF lists the Brought-forward and give-back lines in the summary but not the give-back rows. No agent rate prefill from a charge named other than "freight".
- **Test data:** ZZTEST AGENT has Jan and Feb 2026 SOAs (Reopened, empty) from the role test, and a "nothing to settle" mark for Oct 2026.
