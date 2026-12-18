# Track T1: Shell & design system (Duet A) — branch `redesign/shell`, migrations 0600–0609 (files only)

Read first: `docs/redesign/00_MASTER_PLAN.md` (shared rules) and `docs/redesign/RKS_REDESIGN_DEV_SPEC.txt`:
- sections 2 and 3;
- screens 01, 02, 28, 29, 31, 32;
- section 10, rows for Sign-in, Company chooser and the whole app.

## Do in this order

**1. Checkpoint T1-CP1: commit and push within the first hour.** The other tracks are waiting for it.
- Every colour and chip variable named in the master plan, with the spec's exact values for **light** and **dark**. Map the old emerald tokens onto them so old screens don't break.
- The IBM Plex Sans and Plex Mono fonts. Sizes: page title 20, section 14, body 13, table 12, captions 11.
- Layout: side rail 232 px, top bar 60 px, page padding 28, row height 44, card radius 6, chip radius 4.
- The side rail groups:
  - Home, Bookings, Tracker, Free days;
  - FINANCE: Invoicing, SOA;
  - NETWORK: Agents, Customers;
  - CONTROL: Approvals, Reports, Master data, Users and Roles, Settings, Bin and year close.
  - The rail shows only what the person can see. Keep the collapse-to-icons choice per user.
- Top bar: an "Admin view" or "Staff view" label next to search (Ctrl K), the company switcher, the bell and the warnings icon.
- Shared components in `src/components/ui/` for everyone to use:
  - PageHeader, Card, StatCard, DataTable (fixed header, 15/25/50 pager, Columns chooser, saved view per person, wrap don't clip), Chip (status variants), Tabs, Skeleton placeholders;
  - an AdminOnlyTag ("Admin only");
  - a LockPage (the simple "Admin only" page for staff);
  - money formatters: INR with Indian grouping (₹2,84,500), USD as $5,625;
  - date formatters: "08 Dec 2026" and "08 Dec" in tables; inputs use DD-MMM-YYYY, not US order.
- Write in T1_NOTES.md the exact import paths of these components.

**2. Global rules from section 3**
- No splash on page change or refresh after sign-in: the splash shows once per sign-in.
- No logo letter flash.
- Placeholders until the counts load.
- Chip contrast fixed: light text on dark chips.

**3. Screens**
- **01 Login:** "Keep me signed in" unticked by default; the globe recoloured; Admin two-step code as today.
- **02 Company chooser:** equal cards, each with the same 3 numbers (open bookings, approvals waiting, and overdue for Admin only) and a "Last used" tag; no layout jump.
- **28 Settings:**
  - Company, Booking numbers, Email templates, Integrations, Notifications, Appearance and Profile tabs.
  - Staff see only Profile, Notifications and Appearance.
  - Appearance (Light / Dark / Same as computer) is saved on the person. This needs a column: write SQL 0600 (`profiles.appearance text`) and note it for DEV 24. Until it's applied, fall back to localStorage.
- **29 My page:** Quick booking link, My tasks by deadline, My saved views, Mail lists. No Reminders block. Restyle the existing personal page.
- **31 Search (Ctrl K):**
  - Ctrl K really focuses the box.
  - Results are grouped (containers, bookings, documents) and work with the arrow keys and Enter.
  - A result opens the booking **by its booking number**, never "Booking not found".
  - Show a loading line, not "Nothing matches", while it loads.
  - Only show what the person can see.
- **32 Notifications:** All, Mentions and Approvals tabs. Money alerts never go to staff.

**4. Restyle the other shared chrome:** the login globe and the lifecycle ship, recoloured only.

## Not yours
Screens 03–27 and 30–45 (other tracks). If one of them looks broken with the new tokens, note it; don't fix it in their files.

## Done when
- The build passes and the branch is pushed.
- Light and dark both work on every screen in your list.
- T1_NOTES.md lists what's done, what isn't, and any DB requests.
