# Wave 3 leftovers (survey only, nothing built)

Source: "RKS ERP - everything for Ameya.pdf" section 5 (fixes F1-F6, screen-fit rule, features A1-A27, the bug and gap audit B1-B20 and suggestions 10-16) checked against Kinetic_Docs\RKS_TRACKER.md (11 Dec 2026). Status is what the tracker says, not a fresh test by me.
Status: **built** (in the app, tracker ticked), **part** (built, but a tracker test failed or a piece is missing), **not built**, **waits** (needs a person: Ameya for the mail sender or phone checks, Siddharth for a decision). Size: S under half a day, M about a day, L several days.

| # | Item | Status | Size | Note |
|---|------|--------|------|------|
| F1 | Home "Not updated in 7 days" card and click | built | - | C04 ok |
| F2 | Reports read the Bookings table | built | - | C05 ok |
| F2b | Reports Customer filter | built (wave3/dev25) | - | on the new Reports front page |
| F3 | One step count everywhere | built | - | C07 ok |
| F4 | Sales owner removed at RKS | built | - | C08 ok |
| F5 | Customer booking counts and Customer 360 | built, re-check live | - | code already links by booking number and shows the real ETD; tracker C09 predates that. Needs a live look |
| F6 | Two-factor set-up screen | built | - | scan, code, backup codes need Ameya's phone (C11) |
| SF | Screen-fit rule: no sideways scroll at 1366 and 1920 | part | M | Tracker still scrolls sideways (B1); Columns picker only on some lists |
| A1 | Steps tick from documents | built | - | test pane cannot upload (C47) |
| A2 | Warning tab that stays until fixed | built | - | |
| A3 | Arrival notice mail per customer per vessel | waits | - | built, needs the system mailbox (Ameya, C92) |
| A4 | Month-end checklist and Monday digest | waits | - | built, needs system mail (C92) |
| A5 | Personal page and Admin database page | built (wave3/dev25) | - | menu link added in the sidebar; what goes in the page is still Siddharth's to-do (C03) |
| A6 | Small fun touches | built | - | confetti needs a live check (C91) |
| A8 | Today list on Home | built | - | |
| A9 | Free days board | built | - | |
| A10 | Customer 360 page | part | S | tracker bugs 4-6 open (C89) |
| A11 | Booking pack | part | S | tracker bugs 4-6 open (C89) |
| A12 | Lane memory (Admin only) | built | - | |
| A13 | Mailbox and document inbox | waits | - | built, needs system mail (C92) |
| A14 | Inline editing in the Bookings list | part | S | tracker bugs open (C89) |
| A15 | Users and Roles reorganised | built | - | redesign W6 branch redesign/roles-pages adds the rest |
| A16 | Master Data folded into 4 groups | built | - | T5 regrouped it again into 5 |
| A18 | Home in 4 bands | built | - | |
| A19 | Approvals in 3 tabs | built | - | T5 changed to four views |
| A20 | New booking as a 3-step wizard | built | - | |
| A21 | Smart search that reads words | built | - | 0543 |
| A22 | Smart defaults from past bookings | built | - | needs a customer with 2+ bookings to test (C90) |
| A23 | At-risk flag on a booking | built | - | |
| A24 | Costing preview (Admin only) | built | - | |
| A25 | Side-by-side SI vs BL draft | built | - | live check pending (C91) |
| A26 | Today-list items reappear until done | built | - | live check pending (C91) |
| A27 | Customer PO on invoices | built | - | C62 ok |
| A7, A17 | Six stages, documents folded in | turned down | - | do not build |
| B2/B3 | Home counts vs Bookings | built | - | A11 Home 23 = DB 23 |
| B4/B6 | Customers and Agents booking counts | built | - | 0547; Customer 360 counts still fail (F5) |
| B7 | Invoice Items matched to Zoho (0 of 448) | waits | M | needs a Zoho item sync run (Ameya) |
| B8 | Vessels dedupe on IMO | not built | M | 1,324 vessels; no audit trail for the count change |
| B9 | Ports unique on LOCODE | built | - | B30 / 0555 |
| B10 | Booking header step count | built | - | = F3 |
| B11 | Overview shows "Saved owner" | built | - | = F4 |
| B12/B13 | History shows raw ids | built | - | 0d008d3 |
| B14 | Change a booking's vessel | part | S | not reproduced (C51): which booking? |
| B15 | Bookings status "Open" vs fixed set | SQL written (wave3/dev25) | - | 0670 clears a stray stored value after a dry run; the list's derived "Open" (2+ steps ticked) stays, ask Siddharth if he wants that word gone |
| B16/B17 | Ctrl+K moves selection; See all results | built | - | arrow keys, Enter and See all existed; the highlighted row now scrolls into view |
| B18 | Notifications bell does something | built | - | RksNotifications |
| B19 | "Booking request received" ticks itself | built | - | 0547, needs a test (C45) |
| B20 | Exchange-rate missing warning on Home | built | - | DailyRateCard on Home already shows NOT UPDATED |
| S10 | Last Zoho sync time on Invoicing | built (wave3/dev25) | - | main Invoicing page shows last sent and last check |
| S12 | Soft-delete flag on Parties and Agents | part | M | Bin exists; flag not shown on masters |
| S13 | Backup reminder on Home for Admin | built | - | BackupReminderCard already on Home (remembers per browser) |
| S14 | Line website one-click open | built (wave3/dev25) | - | link opens in a new tab |
| S15 | Last booking from this agent | built | - | T5 agents list |
| S16 | Dedupe / merge dialog on Parties | part | M | Find duplicates and merge (A6) exist; side-by-side dialog not confirmed |
| T | Open tracker bugs (B13 2FA column, B14 lower-case text, B17 "Left out" wording, B19 dark-mode banner, B20 person-page text, B21 days-late, B28 empty lifecycle text, B29 picker wording, B33-B35, B37, B39, B41, B53, B54) | not built | S each, M together | 18 small DEV fixes in the tracker |
| T2 | B38 staff customer add needs no approval | waits | S | Ameya/Siddharth to say which |

Counts (turned-down row not counted): built 32, part 10, not built 8 (one of them is the group of 18 small bug fixes), waits 5 (A3, A4, A13, B7, T2).
Size of what is left: mostly S (about 12 rows), 4 M (screen-fit, vessels dedupe, soft-delete flag, merge dialog), no L.
