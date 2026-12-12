# Kinetic NVOCC build notes

Branch `claude/kinetic-nvocc-uw2cgl`, started from `origin/main` at 87fd27e on 12 Dec 2026.
Source: Siddharth's pack on branch `kinetic-handoff` (folder `kinetic-handoff/`, used as reference only, not merged).
SQL range 1000–1049, files only. Nothing here has been run on Supabase.

## How Kinetic shares the RKS screens (P0)

One switch does it: `rksLook(kind)` / `useRksLook()` in `src/lib/company.ts` is true for RKS **and** Kinetic.
Every gate that used to say "RKS only" for a *look or behaviour* now reads `rksLook`. Gates that are about
**brand or company data** (name, logo, colours, code KL, bank label, MFA setting, ICD list for FPOD) still
read the company kind. Booking rules already came from `useFfKind()`, which is `rks` for Kinetic because
`company_settings.ff_rks_rules` is on.

### P0 gate list (feature | was | now)

| Feature | Was | Now |
|---|---|---|
| Side menu (RksSidebar groups, order, My requests button, control group Admin-only) | RKS only, Kinetic had its own flat menu | Shared. Kinetic uses the K01 rail: Main, Equipment, Documents, Finance, Network, Control |
| Home | RKS: Ops home; Kinetic: old NVOCC home | Shared Ops home; Kinetic adds the NVOCC section until K01 (P11) |
| Warning icon, notifications, version watch | RKS look | Shared (layout already common) |
| Freight bookings list `/freight` (KLF) | RKS: OpsBookings; Kinetic: legacy list | Shared OpsBookings. KLF numbers come from the server trigger `assign_ff_ref()` (0251) using `ff_booking_series = KLF` |
| Booking page `/freight/:id` | `useFfKind` already rks for Kinetic | Unchanged (already shared) |
| Tracker | RKS: OpsTracker | Shared |
| Reports | RKS: OpsReports | Shared (staff get ops reports only, money reports stay Admin) |
| Approvals (tabs, default tab, RKS list) | RKS only | Shared. Kinetic's "record only" types stay Kinetic-specific |
| My requests, KYC banner, My KYC | RKS only | Shared |
| SOA `/soa` | RKS: SoaHub; Kinetic: old SoaPage | Shared SoaHub. Kinetic keeps "no give-backs" (WA C9) |
| Finance section, Finance guard | RKS only | Shared (Admin only) |
| Invoicing panel strip, PDF button, Zoho bill link, CSV export rule | RKS only | Shared. Zoho for Kinetic shows "not connected" until set up (P6) |
| Payables / Ageing redirects | RKS only | Shared |
| Customers (no sales owner column), Party add rule | RKS only | Shared |
| Master data grouped layout, read-only for staff without Use tick, Import never for staff | RKS only | Shared. Containers tile stays Kinetic (Carriers and places group) |
| Simple masters write rule | RKS only | Shared |
| Settings (workspace, 2-step, security policy, outbox, company settings, database page) | RKS only | Shared |
| Users and Roles (person ticks screen) | RKS only | Shared. Label "Users & Roles" on Kinetic |
| Bin and year close | RKS only | Shared |
| Page you can't open: short note in place | RKS only | Shared |
| Rate cards Admin-only, no Quotations link | RKS only | Shared (Decision 6: quotes stay outside the ERP) |
| Free days `/detention` | RKS: OpsFreeDays | Shared for KLF. NVOCC free days and D&D move to `/dnd` (K13, P4) |
| Old Kinetic combined Bookings page `/bookings` | Kinetic page | Retired, redirects to `/nvocc` |

### Kept company-specific on purpose

| Place | Why |
|---|---|
| Company intro, company chooser, logo, colours, code KL | Brand (spec: only these differ) |
| MFA gate `kineticAdmin` | Kinetic's own 2-step setting |
| RKS booking wizard FPOD from ICD list (Kinetic) | KP0 answer 4 |
| SOA give-backs off on Kinetic | WA C9 |
| Party detail "self" label, invoice bank label | Company data |
| RKS route block of Kinetic-only paths (`KINETIC_ONLY_PATHS`) | RKS has no fleet, NVOCC, D&D, BL desk, DO desk, agreements; new paths added there |
| Approvals digest notification (waited > 3 days) | Kinetic feature, harmless; kept |

### Manual testing PDF (P0c)

All 38 items in `RKS_manual_testing_changes.pdf` were built on RKS screens that Kinetic now shares
(route codes, warning icon, DSR their ref, no Mine tab, History, HS codes, mandatory-only Missing, tabs All only,
arrival sheet, lifecycle tags, invoice PDF, search by refs, agent SOA, approvals chip label, reports, two roles,
KYC, workbook library, warnings and notifications panels). Item 6 (Nhava Sheva terminals) is RKS master data and
does not apply to Kinetic's port copy, which has terminals.

## Questions for Siddharth (and the choice made)

1. Staff and customer invoice totals: Ameya's rule is "staff must not see sell rates". Whether staff may see a
   customer invoice *total* is open. **Choice for Kinetic:** hidden unless the person has `kl.amounts.view`.
2. `/bookings` (old Kinetic combined list) is retired. **Choice:** redirect to NVOCC bookings.
