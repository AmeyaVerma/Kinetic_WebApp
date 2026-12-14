# Part E notes: Agents, Parties, Master data and automation (RKS final decisions)

Branch `claude/rks-final-e-5ohm73`, from origin/main. Everything is gated on the real RKS company (`useCompanyKind() === 'rks'`); Kinetic keeps what it had.
SQL range 1180-1199. Nothing was applied to the live database. Apply in order: **1180, 1181, 1182, 1183, 1184** (1185-1199 unused).
Edge function to deploy (optional, off until set up): `gstin-lookup`.

## Agents list (Master data > Agents)
- KYC column stays, Documents column added next to it (count of uploaded agent documents): done.
- Containers (TEU) this FY and Last booking date columns: done (TEU from `rks_booking_volumes`, falls back to container rows).
- Sorted by bookings this FY, highest first: done (ties by last booking).
- Clicking SOA balance opens that agent's SOA: done (opens the agent page on the Money tab, where the SOA is).
- "Download agents (CSV)" becomes "Download Excel": done (company-formatted sheet with logo).
- Lanes column with the agent's main load ports: done (top 3 POLs by bookings).
- Add agent form: country, main contact email and currency required: done (SQL 1180 `rks_agent_add_extras` saves currency and the primary contact; the agent is still added if 1180 is missing, with a message).
- Not taken items: left as they were.

## Agents and Customers in the menu
- Menu items removed: Part A's file (sidebar); not touched here.
- Agents master opens the full agents list, and an agent opens its full page with "← Agents master": done (`/agents/:id?from=master`). `/agents` keeps working for anyone linked there.
- Parties master opens the full parties list, and a party opens its full page with "← Parties": done (`/master/parties` renders the Parties list at RKS; full page stays at `/customers/:id`).

## Agent page
- Tabs cut to 6: Overview, Contacts, Bookings (Reports summary on top), Money (Invoices and bills, SOA, Rebate terms), Documents, History (Activity + Audit log): done. A finance-only login sees Money only, as before.
- Overview chart of bookings per month, last 12 months: done.
- "Network or membership" and "Linked party" fields removed: done (the link itself is kept, since agent invoices use it).
- Default currency field, USD: done (SQL 1180 adds `agents.default_currency`, default USD; the page works before 1180, without the field).
- Delete agent moves inside the Edit screen: done.
- Contacts tagged Operations, Accounts or Management; nothing sent automatically: done (SQL 1180 moves other tags to Operations; the form only offers the three).
- "Open now" tile becomes "Last booking date": done.

## Parties master list
- Agent role tag removed from parties: done (SQL 1181 removes it in the data; the list also hides it until then).
- Heading "Parties": done.
- Tiles Total, Booked this FY, KYC missing, Blacklisted, Portal enabled (Active goes): done.
- "KYC missing" chip (IEC or GSTIN missing) replaces the checkbox: done.
- Sorted by last booking, newest first: done (no booking last, by name).
- Default columns Name with roles, City, Bookings this FY, Last booking, KYC, Status; code hidden but searchable: done (new saved-columns key, so old column choices don't hide the new ones).
- 50 rows per page: done.
- Download Excel: done.
- Rows open the full party page directly: done (my default; the inline panel was a second way to the same page).

## Party page
- 7 tabs: Overview, Details (General + Commercial terms), Bookings and statement, Contacts, Portal (Access and Portal + Notifications), Documents and KYC, Audit log: done.
- One Status dropdown (Active, On Hold, Inactive, Blacklisted): done. Inactive and Blacklisted also switch portal access off, as before. Blacklisting asks for a confirm and no longer goes to Regional Head approval (only booking close needs approval).
- Outstanding INR and USD in one tile; "Open" tile becomes "Last booking date": done.
- "Last mail from the ERP" tile removed: done.
- Customer sheet button, filtered to this customer: done (sets the sheet's customer filter and opens `/freight?view=dsr`; `FreightPage` now opens on the DSR chip for `?view=dsr`, a one-line change in Part B's file).
- "Contacts held" and "Documents held" buttons removed: done.
- Profit trend (Admin only) becomes a bar chart of bookings and profit per month: done (two small bar charts side by side, this FY).
- "← All customers" becomes "← Parties": done.
- KYC line under the name (IEC and GSTIN, tick or cross): done.

## Master data hub
- All four groups open by default: done.
- Subtitle removed: done.
- One search box across masters (party, agent, sea port, ICD, HS code, line, vessel, CHA), jumps to the entry: done (first 5 matches per list).
- Lines: free days per line, copied to each booking and editable there: done (SQL 1184 adds `lines.free_days` and a trigger that copies them to a booking when the line is set and the booking has none). The detention tile that uses them belongs to Part C.
- Vessels sorted by next ETA, each vessel and voyage with its booking count: done ("By next ETA" view by default, "All vessels" keeps the old list with a Bookings column).
- Ports: "Used by us" on by default, "All ports" switch: done (Sea ports list; ICDs and air ports are short lists and unchanged).
- Lifecycle steps: Export and Import tabs, "Arrived at FPOD" step: done (SQL 1184 adds the step after "Sailed" (export) / "Containers discharged" (import) in the RKS Sea FCL/LCL lists, skipped if a step with that code or name already exists, e.g. if Part B adds it).
- Banks moves into the Company screen: done (Banks tile hidden at RKS; the Company screen already shows the bank).
- Miscellaneous split into Units, Package types and Currencies: done (three tiles; the old hub page still works).
- Download Excel on every master list: done (Agents, Parties, Lines, Vessels, Sea ports, Lifecycle steps from the list on screen; ICDs, Air ports, HS codes, Invoice items, Document fees, Currencies, Units, Package types, Empty depots, CFS/vendor groups, CHAs, Surveyors, Banks, Payment terms, Incoterms read the whole list from the database).

## More automation (Part E's share)
- GSTIN fills party details on a new party: partly. Offline (no service): state, PAN and country fill as soon as a valid GSTIN is typed, and SQL 1181 `rks_party_fill_from_gstin` fills empty state/address/city/PIN after the party is added. Online (name and address): edge function `gstin-lookup` is ready but unplugged, because it needs a GST lookup service. To switch on: deploy `gstin-lookup`, set secrets `GSTIN_LOOKUP_URL` (called as GET `<url>/<GSTIN>`) and, if the service needs one, `GSTIN_LOOKUP_KEY`, then turn on the Admin switch (SQL 1182 `company_settings.gstin_lookup_on`, set by `rks_set_gstin_lookup`). The switch is a ready component, `<GstinLookupSetting />`, for Part A to place in Settings > Company (not placed here to stay out of Part A's file).
- Duplicate party check on GSTIN or IEC: done (SQL 1181 `rks_party_id_clash`; warning with links in the add form, the party's Details tab and the party edit page; it only warns).
- Zoho vendor bills and payments suggestions: Part D.
- Duplicate line booking number warning: done as a self-contained piece for Part B to place. SQL 1183 `rks_line_booking_no_used` (any booking, closed included) and `<LineBookingNoWarning value={lineBookingNo} exclude={bookingId} />` in `src/components/rks-booking/LineBookingNoWarning.tsx`. Part B should put it right under the Line booking no. field in `RksBookingWizard.tsx` and `ShipmentView.tsx`. It only warns; SQL 0710 still refuses a clash among ongoing bookings.

## Pushes
- PUSHED f664750 (2026-12-15): all of Part E, 5 commits on origin/main 230da1f. Build passes.
