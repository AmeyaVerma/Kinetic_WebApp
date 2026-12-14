# RKS final decisions, Part A (shell, login, picker, Home, Settings, People and salary)

Source: RKS ERP final decisions doc (walkthrough of 14 Dec 2026). Branch `claude/rks-final-a-s1puna`. SQL files 1100-1119 are files only, never applied here.
Everything below is RKS only unless the line says otherwise (`useCompanyKind() === 'rks'`, so Kinetic keeps its look).
Where two decisions disagree the later one wins (People and Permissions replaces "Users stays Users").

## Login page
- Remove ShippingDesk name and logo, show RKS Global Logistics with its logo: done. The login page reads the address: kinetic.* shows Kinetic Line, fedrex.* Fedrex Terminals, every other address RKS. The logo is the kept copy of RKS's stored logo, else `public/brand/rks.png`. **Ameya: drop the original RKS logo PNG at public/brand/rks.png** (it is not in the repo; until then the first visit shows the name only).
- Globe stays, different colours per company: done (RKS blue, Kinetic teal as before, Fedrex amber), by turning the globe's hue; the panel and button wear the company colour too.
- Stay signed in 7 days: done. Label, OTP "remember this device" and devices texts say 7 days; SQL 1100 redefines register_device to 7 days and trims devices already remembered longer. Applies to all three companies (one sign-in page). The Supabase session itself follows the project's refresh-token setting: Ameya can set Auth > Sessions "time-box" to 7 days if he wants a hard cut.
- 5 wrong passwords lock 15 min, Admin can unlock early: done. The lock already existed (0127). SQL 1100 adds login_lock_of() and admin_unlock_login(); the person page shows "Unlock sign-in" while someone is locked.
- Forgot password sends a link to their own email, Admin notified: done. The link already went to the person's email; SQL 1100 adds password_reset_done(), called after the new password is saved, which puts a bell note for every Admin of their company.
- Email code at sign-in optional: already so (0700, off until Settings ticks it). No change.
- Keep the headline: kept.

## Company picker
- Picker only on shippingdesk.in, rks.shippingdesk.in straight into RKS: done (any company address opens that company when the person has it; shippingdesk.in and other addresses keep the picker).
- Cards no extra line, only fix logos: done. Type line and Fedrex counts removed; Kinetic and Fedrex use their bundled logos, RKS its stored logo.
- All three companies to everyone, "No access" in place of Open: done (Fedrex is no longer hidden from non-members).
- Top bar name only: done.
- Last opened tag: no change.

## Shell and navigation (RKS only)
- Original RKS logo on a white tile, never recoloured, in sidebar, intro and picker: done (dark mode no longer lightens the RKS logo).
- Intro ribbons blue #0A3FB4 and red #EC3501: done; the intro also shows the logo on a white tile.
- Sidebar header logo only, no name text: done.
- Reports stays in the menu: kept.
- Help into the profile menu: done.
- Remove "Admin view" badge: done.
- Profile button name only: done (role line removed, also in the collapsed menu).
- Top-right controls unchanged: kept (the menu button's approvals count is hidden since the Approvals page is gone).
- Colours: done in src/styles/tokens.css under `html[data-tenant='rks']` (set by Layout for RKS only): blue #0A3FB4 for buttons, links, selected menu item; dark mode links and numbers #3B6FE0; red #EC3501 for alerts, badges, On hold and the selected item's left edge (warning orange becomes red too); sidebar navy #0B1630 both modes.
- Users stays Users: replaced by the later People decision (menu reads "People and Permissions").
- Menu changes from the whole doc (this part owns the menu): Tracker removed, Agents and Customers removed so the Network heading goes, Approvals removed, Bin and year close and Workbook library moved into Settings tabs, Help to the profile menu. RKS only; the pages themselves are handled by their own parts.

## Home (RKS only)
- Remove "· Admin view" from the date line: done (date only).
- Free days ending keeps 3 days and opens the list: done (opens Detention with max 3 days).
- Containers under detention tile replaces Detention exposure: partly. The tile counts containers whose free days are over and that are not returned, and opens the Detention list on its "Over" view. Free days already start at POD arrival in the existing detention tracker; starting them at FPOD arrival needs the "Arrived at FPOD" lifecycle step, which is the Lifecycle part's job (Part B). Once that step exists the tracker date should switch to it.
- Remove the SOA status card: done.
- Each Bookings by stage bar opens Bookings filtered to that stage: done (new `stage=` filter on the Bookings list with a "Show every stage" link; this touches OpsBookings.tsx, which Part B also edits, so a small merge overlap is possible).
- Remove the Warnings tile: done.
- "Enter rate" on the USD rate tile when today's rate is missing, for everyone: done. Rate, source and proof file (proof still required, as before). SQL 1101 lets any RKS staff member who can write add the rate and its proof file; read access to rates is widened to all staff.
- Every tile opens its own list: done (Open bookings, On the water, Free days ending, Close requests opens the bell's Approvals tab, Overdue receivables, Unbilled, Containers under detention, Agent SOA open, Documents pending, USD rate).
- "Arriving in the next 7 days" list (booking, POD, ETA) in place of Needs your attention: done, on Admin and staff Home.
- TEU this month one figure: done.
- Approvals tile: the Approvals page is gone (menu decision), so the tile is "Close requests" and opens the bell's Approvals tab. Staff Home gets "My requests" instead.

PUSHED 2dc3525 (login, company picker, shell, menu, colours; SQL 1100)
