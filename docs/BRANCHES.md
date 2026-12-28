# Branches

Nothing goes into `main` before Siddharth has said yes to that branch. Fedrex Dev takes Fedrex live, Kin/Rks Dev takes Kinetic and RKS live, never both at the same moment (Siddharth, 27 Dec). Merge in number order, one at a time, with the tests run after each merge. No branch is deleted without their yes.

- Names: `fr/NNN-short-name` for Fedrex Dev, `kr/NNN-short-name` for Kin/Rks Dev. Each counts in its own series; a number is never used twice.
- SQL numbers: 3900 to 3999 Fedrex, 4000 to 4099 Kin/Rks Dev, 4100 to 4199 spare.
- Status: building, ready for QA, approved, merged.

## Fedrex (fr)

| No. | Branch | What it is | Built by | SQL | Status | Tests | Merge commit |
|---|---|---|---|---|---|---|---|
| 001 | `claude/fedrex-dev` (old name kept) | The CFS app like RKS, customer's tariff on invoices, Zoho bank lines, boxes and documents from uploads | Fedrex Dev | 3900 to 3905 | merged and live, 27 Dec | 99 of 99 on main `914475f5`, 27 Dec | `7584aa59` |
| 002 | `fr/002-mswc-buying-rates-drt-noc` | What MSWC charges Fedrex, checked on every purchase invoice; the NOC to DRT as the CONCOR letter | Fedrex Dev | 3906 | merged and live, 27 Dec | 103 of 103 (one record of Fedrex files renewed, then passed), click-through passed | "Release: ... (Fedrex 002)" |
| 003 | `fr/003-sandesh-answers` | Sandesh sir's answers of 27 Dec: storage by day slabs, tariff editing, proforma approval, second invoice for extra days, trailer and condition at CFS IN, 30/60/90 day notices, DSR with the line, new step order | Fedrex Dev | 3907 | merged and live, 27 Dec | full GitHub Tests run passed on the branch, click-through passed on computer and phone size | "Release: ... (Fedrex 003)" |
| 004 | `fr/004-customer-advances` | Customer advances and deposits: from the bank line, used on invoices, given back, receipt PDF | Fedrex Dev | 3908 | merged and live, 27 Dec | 104 of 104, GitHub tests passed, click-through passed on computer and phone size | "Release: ... (Fedrex 004)" |
| 005 | `fr/005-customer-ledger` | Customer ledger in the customer master: owed, credit free to use, running balance, statement PDF | Fedrex Dev | none | merged and live, 27 Dec | 105 of 105, GitHub tests passed, click-through passed on computer and phone size | "Release: ... (Fedrex 005)" |
| 006 | `fr/006-keyboard-contrast-privacy` | Keyboard use, wrong dates stop the save, no-access note, readable colours, draft privacy page | Fedrex Dev | none | merged and live, 28 Dec | 103 of 103, types, lint, build, GitHub tests passed, click-through on computer and phone size | "Release: ... (Fedrex 006)" |
| 007 | `fr/007-suspend-login` | Suspend or reactivate a staff login on Users and roles, with a reason | Fedrex Dev | 3909 | merged and live, 28 Dec | database rules, 103 of 103, GitHub tests passed, click-through on computer and phone size | "Release: ... (Fedrex 007)" |

## Kin/Rks (kr)

| No. | Branch | What it is | Built by | SQL | Status | Tests | Merge commit |
|---|---|---|---|---|---|---|---|
| 001 | `kr/001-ctrl-k-actions` | Ctrl+K does things: open any page, new booking for a customer, new invoice, DSR, My settings | Kin/Rks Dev | none | merged and live, 27 Dec | offline suites passed, walked in both companies | `5455c19d` |
| 002 | `kr/002-filters-stay` | Filters, tab and search stay on every list after opening a record and going Back | Kin/Rks Dev | none | merged and live, 27 Dec | offline suites passed, 10 lists walked | `47be597f` |
| 003 | `kr/003-my-views` | My Views: a person's own saved filters, with counts, in the top bar, side menu and Ctrl+K | Kin/Rks Dev | 4000 | merged and live, 27 Dec | own-rows-only proof passed, walked on computer and phone size | `593e4380` |
| 004 | `kr/004-doc-drop` | Doc Drop on Home: files read, matched to a booking and filed; the line's MBL fills NVOCC bookings | Kin/Rks Dev | 4001 | merged and live, 27 Dec | rules and database proof passed, walked in both companies and phone size | `eefa095e` |
| 005 | `kr/005-reefer-locals` | Kinetic's 40' reefer export local charges in Invoicing: standard, and changed for one booking | Kin/Rks Dev | 4002 | merged and live, 27 Dec | rules and database proof passed, walked on computer and phone size | "Release: ... (Kin/Rks 005)" |
| 006 | `kr/006-bl-shared-copy` | The server's copy of the BL rules made the same as the website's again (one word, no change in behaviour); turns the GitHub tests green | Kin/Rks Dev | none | merged, 27 Dec | full GitHub Tests run passed on the branch | `1b51ecce` |
| 007 | `kr/007-doc-drop-small` | Doc Drop on Home is a small button beside New booking that opens a panel in the page, in place of the wide card | Kin/Rks Dev | none | merged and live, 27 Dec | full GitHub Tests run passed, walked in both companies and phone size | "Release: ... (Kin/Rks 007)" |
| 008 | `kr/008-remove-says-why` | Documents tab: when a file cannot be removed or moved (closed booking), the reason stands beside the file, not only at the top of the tab | Kin/Rks Dev | none | merged and live, 27 Dec | full GitHub Tests run passed, walked on a closed and an opened booking | "Release: ... (Kin/Rks 008)" |
| 009 | `kr/009-reefer-on-local-charges` | The 40' reefer export charges (Nhava Sheva) also on Kinetic's Local charges page, the same rates as in Invoicing | Kin/Rks Dev | none | merged and live, 27 Dec | full GitHub Tests run passed, walked on computer and phone size | "Release: ... (Kin/Rks 009)" |
| 010 | `kr/010-search-tells-the-story` | The search finds a booking by any words in any order (typing slips too) and shows its stage and what is going on. Each company finds only its own bookings | Kin/Rks Dev | 4003 | merged and live, 27 Dec | full GitHub Tests run passed, walked on computer and phone size | "Release: ... (Kin/Rks 010)" |
| 011 | `kr/011-line-charges-rks` | RKS, Local charges: what each shipping line charges us per POL and POD, read from the line invoices on our bookings; our rates to customers are the second view | Kin/Rks Dev | 4004 | merged and live, 27 Dec | full GitHub Tests run passed, walked on computer and phone size | "Release: ... (Kin/Rks 011)" |
| 012 | `kr/012-ledger-credit` | On top of a customer's ledger, RKS and Kinetic: what they owe, the credit free to use, and the net | Kin/Rks Dev | none | merged and live, 28 Dec | full GitHub Tests run passed, walked in both companies and phone size | 03d6305a |
| 013 | `kr/013-advance-advice` | A customer's advance: the payment advice is uploaded once, when it is recorded, and goes along to every invoice it is used on. SQL 4005 | Kin/Rks Dev | merged and live, 28 Dec | full GitHub Tests run passed, payment rules 41 passed, walked in RKS and phone size | 98ded681 |
| 014 | `kr/014-lists-past-1000` | Shared bookings list, customer list, Safety export and Kinetic agent names are read page by page, past 1,000 rows; a test stops new unpaged lists. No SQL | Kin/Rks Dev | merged and live, 28 Dec | see GitHub Tests on the branch | "Release: ... (Kin/Rks 014)" |
| 015 | `kr/015-licences` | Licence scan of every package, stops a restrictive one from going in; the licence texts ship as /third-party-licenses.txt. No SQL | Kin/Rks Dev | merged and live, 28 Dec | see GitHub Tests on the branch | "Release: ... (Kin/Rks 015)" |
| 016 | `kr/016-webp-logos` | Kinetic logos on screen are WebP, pixel for pixel the same picture; PDFs, Excel and tab icons keep the PNG. No SQL | Kin/Rks Dev | merged and live, 28 Dec | see GitHub Tests on the branch | "Release: ... (Kin/Rks 016)" |
| 017 | `kr/017-refresh-one` | After a save on a booking only that booking is read again, not the whole list. No SQL | Kin/Rks Dev | merged and live, 28 Dec | see GitHub Tests on the branch | "Release: ... (Kin/Rks 017)" |
| 018 | `kr/018-loading-placeholders` | Loading rows instead of an empty page while access is read; "Could not load your access, Retry" instead of a false "no access"; a short break keeps the access already read. No SQL | Kin/Rks Dev | merged and live, 28 Dec | see GitHub Tests on the branch | "Release: ... (Kin/Rks 018)" |
| 019 | `kr/019-failed-saves` | A background save that is refused goes back on screen and names the field and reason; a colleague's change to the same field is not written over. No SQL | Kin/Rks Dev | merged and live, 28 Dec | see GitHub Tests on the branch | "Release: ... (Kin/Rks 019)" |
| 020 | `kr/020-delete-asks` | Every button that deletes saved data asks first (Yes / No), is at least 32 px and says when nothing was deleted; weak text colours fixed on RKS and Kinetic, light and dark. No SQL | Kin/Rks Dev | merged and live, 28 Dec | see GitHub Tests on the branch | "Release: ... (Kin/Rks 020)" |
| 021 | `kr/021-login-limit` | A password sign-in works only through our login page, where the 5-tries lock is; robot check ready, off until its key is set (docs/LOGIN_PROTECTION.md). SQL 4006 before the merge; function login-otp | Kin/Rks Dev | merged and live, 28 Dec | see GitHub Tests on the branch | "Release: ... (Kin/Rks 021)" |
