# For Release & QA: Kinetic agent portal (branch `claude/kinetic-agent-portal`, SQL 3840 to 3844 and 3850)

27 Dec 2026. Built and tested on local copies. Nothing of it is live. The owner approved the pages on 26 Dec 2026. **That is not a go-ahead: it goes live only when Siddharth says so.** Rules: `docs/KINETIC_PORTAL_RULES.md`, "Agent portal".

**It goes after the Kinetic customer portal** (3810 to 3830, `claude-kinetic-portals.md`), as a separate release. This branch starts from commit `41fd7161` of `claude/kinetic-portals`; that branch has nothing of the agent portal.

## What it does (behind the switch `agent_portal`)
- Agents: Home, Bookings with Hold, Release or Release against original BL, Containers, Gate moves with the EIR, TDR, SOA, Requests, Messages, Profile and users.
- Staff: Portal tab on the agent's page (logins, Admins only), TDR tab under Documents, "From agents" on Agent SOA (Admins only), gate moves and booking requests in Approvals, the amount an agent collected.
- 3840 logins and what an agent may see. 3841 containers and gate moves. 3842 TDR. 3843 SOA. 3844 bookings, release, freight collected, requests. 3850 the switch.
- Changed after the review: the copy of an unpaid BL waits while the TDR goes (3842), a new login needs the uploaded agreement file (3840), SOA and messages stay open 60 days after the agreement ends (3840, 3843). These three follow our own proposals; Siddharth approved the pages without answering them one by one.
- A customer's booking request without a weight can now be approved too (3844); before it always failed.
- The agent ticks "Hazardous cargo" on a booking request. The Approvals card says so in red, and the accepted booking is marked Haz, so it waits for the MSDS (3844).

## Order
1. 3840 to 3844, each in one transaction, then its proof in `supabase/proofs/`. 3840, 3841, 3842 and 3843 change rules on the file storage or on tables: use the role that owns the storage tables.
2. Edge functions `portal-login-create` and `portal-download`.
3. The web app.
4. 3850, last. It stops and names them if one of 3840 to 3844 is missing.

## Before the first login
- Siddharth, Chitra and Seema need the ticks to see and accept portal requests and gate moves (`cust.portal.view`, `kl.portal_requests.use`, `appr.type.portal_gate_event`). Not checked on live.
- The ERP cannot mail a TDR until Kinetic has a sender address. Until then it shows on the portal and staff get a ready mail in their own mail program.
- A booking with more than one House BL needs its containers split on the BL page, or the TDR shows 0 for them.

## Tested
- `bash tests/kinetic/kl-agent-db.sh <local copy up to 3830>`: all proofs, second runs stop, 3850 stops without each file, undos give the same database back. 204 checks on logins, messages, containers and gate moves, 310 on TDR, SOA, release, freight and requests, 356 on the customer portal again. 0 failed. Three cases with two people at the same moment.
- Three separate checks (access, rules, look) named 19 points. All are fixed.
- Types, lint, build, `scripts/test-release.mjs --quick`, `tests/portal/run.mjs`.
- Every page in a browser, desktop and phone, on invented answers.

## Not tested
- The pages against a real database, real uploads and downloads, the two edge functions running, a sent mail, the live database.

## Undo
`3850_undo.sql` hides the staff screens. Close agent logins on the agent's page first; it does not close them. Everything: 3850, 3844, 3843, 3842, 3841, 3840 (`_undo.sql`), with the web app of before. The record of TDRs and SOAs sent is then lost; the files stay.
