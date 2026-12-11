# T1 notes: Shell & design system (pushed to `claude/project-thread-4bevsv`, which stands in for `redesign/shell`)

## Done
- **T1-CP1 tokens:** every variable in the master plan, light and dark, exact spec values, in `src/styles/tokens.css`. Old names (`--card`, `--ink`, `--acc`, `--surface-2`, `--primary` ...) are aliases of the new ones, so old screens follow the new palette. Status badges (`.badge-*`) now use the chip tokens.
- Fonts: IBM Plex Sans (`--font-sans`) and Plex Mono (`--font-mono`); Tailwind `font-sans`, `font-mono`.
- Sizes as Tailwind classes: `text-fs-title` 20, `text-fs-section` 14, `text-fs-body` 13, `text-fs-table` 12, `text-fs-caption` 11. Layout: `w-rail` 232, `h-topbar` 60, `p-page` 28, `h-row` 44, `rounded-card` 6, `rounded-chip` 4.
- Colour classes for the token names: `bg-bg bg-surface bg-surface-head border-border border-row-line bg-rail bg-rail-active bg-accent-tint text-text text-text-2 text-text-muted text-accent bg-accent hover:bg-accent-hover text-accent-ink text-info text-danger text-warning text-success bg-chip-hold-bg text-chip-hold-fg` (and the other chips).
- Side rail: groups main / FINANCE / NETWORK / CONTROL in spec order, Free days added (`/detention`), collapse to icons kept per person. Top bar: search (Ctrl K) with the Admin view / Staff view label, company switcher, theme, warnings, bell.
- **28 Settings:** tabs Company, Booking numbers, Email templates, Integrations, Notifications, Appearance, Profile (`?tab=`). Staff see Notifications, Appearance, Profile only. Appearance: Light / Dark / Same as computer, saved per person in `profiles.theme_pref`, plus Reduce animations.
- **29 My page:** Quick booking, My tasks by deadline (overdue first), My saved views, Mail lists ("Write to list" opens mail with the list in Bcc), then the old notes, links and table.
- **31 Search:** results open the booking by its booking number (they used the database id, which showed "Booking not found"); "Searching…" while it loads; containers, then bookings, then documents; container numbers with an S now match (the space-strip regex removed every letter s).
- **32 Notifications:** tabs All, Mentions, Approvals. Money alerts (invoices, payments, SOA, Zoho, credit, credit or debit notes, anything with an amount) are dropped for anyone who is not Admin.
- Decided by Ameya (11 Dec, "if the doc says, we do it"): Settings Company and Integrations stay Admin only; Kinetic and Fedrex keep the Direction B palette like RKS; `fmtDate` in `src/lib/dates.ts` stays `08-Dec-2026` for exports and PDFs, screens use `fmtDay`.
- **Login and Company chooser:** colours only, now from the tokens. Layout, text, behaviour and every animation unchanged.

## Import paths (use these)
- `import { PageHeader } from '../components/ui/PageHeader'` — `title`, `subtitle`, `tag`, `actions`
- `import { Card, CardHeader } from '../components/ui/Card'` — `CardHeader` takes `title`, `tag`, `action`
- `import { StatCard } from '../components/ui/StatCard'` — `label`, `value`, `hint`, `tone`, `loading`, `to`, `tag`
- `import { DataTable, type Column } from '../components/ui/DataTable'` — `screen` = 15/25/50 pager + fixed header; `columnsChooser` = Columns button saved per person; column `optional`, `hiddenByDefault`, `mono`, `align: 'n'`; `loading`; `toolbar`
- `import { Chip, chipFor, CHIP_TONE } from '../components/ui/Chip'` — `variant`: transit, arrived, customs, hold, booked, delivered; or `status="In transit"`
- `import { Tabs } from '../components/ui/Tabs'`
- `import { Skeleton, SkeletonRows, SkeletonStats } from '../components/ui/Skeleton'`
- `import { AdminOnlyTag, AdminOnly, useIsAdminView } from '../components/ui/AdminOnlyTag'` — `AdminOnly` renders children only in the Admin view
- `import { LockPage } from '../components/ui/LockPage'` — the staff "Admin only" page
- `import { DateInput } from '../components/ui/DateInput'` — DD-MMM-YYYY box, value YYYY-MM-DD
- `import { fmtINR, fmtUSD, fmtMoney, fmtDay, fmtDayShort, fmtTime, fmtDayTime, fmtInputDate, parseInputDate } from '../components/ui/format'`

## Not done
- Splash "once per sign-in" and Login "Keep me signed in" unticked by default: both change the Login or the splash, which Ameya's rule forbids. Left as they are.
- Trade globe on Login: already teal on its dark panel, close to the new accent; not touched (canvas animation). Lifecycle ship sits in the booking screen of another track; not touched.
- Booking number prefixes are shown in Settings, not editable yet.

## DB requests
- `0601_redesign_my_page_mail_lists.sql`: adds `rks_personal.mail_lists` (jsonb list) for My page mail lists. Until it runs, the lists are kept in the browser only.
- `0600_redesign_appearance_per_person.sql`: Appearance per person already lives in `profiles.theme_pref` (0213). 0600 only re-checks that column; a no-op where 0213 is on live. No new `appearance` column.

- `0640_w1_admin_two_step_for_money.sql` (Wave 2, W1): **NOT to be applied tonight** (Ameya, 11 Dec). It makes the server refuse money tables, and Users and Roles changes, to any Admin who has not entered the two-step code in that sign-in, so every Admin would be locked out until they set up two-step. Apply only after all Admins have two-step on, on a date Ameya picks. Roll-back steps are in the file.

## Questions
- None open.
