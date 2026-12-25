# RKS change 6: Enquiries (Admin only), 19 Dec 2026

Approved spec (main chat, 18 Dec 11:46 PM IST "okay"): Add enquiry (customer, shipper, boxes count+type, POL, POD, FPOD, agent,
rate we quoted, comments); Open / Won / Lost; Won -> Convert to booking (fills New booking); Lost needs a reason (rate didn't work +
rate the customer wanted, no equipment, no space or vessel, customer dropped it, agent didn't confirm); customer monthly capacity on
the party page set against what they give us; agent lag (booking request sent -> confirmed booking copy) on every booking; party page
tab (lanes, shippers, enquiries vs bookings, loss reasons, share of their volume); Reports (win rate and loss reasons by lane, customer
and agent, average agent lag, strongest agents and customers per lane).

## Done (session 1, stopped 19 Dec ~7:15 AM IST for a restart on a new session)
- SQL 1560 APPLIED on live 19 Dec: `enquiries` (ENQ-0001 numbering per company, Lost needs reason, rate reason needs wanted_rate,
  loss fields cleared off Lost, booking_id only on Won, audited) and `party_sales_profile` (party_id, monthly_capacity_boxes).
  Both RLS "Admin only" (tenant = auth_tenant_id() and auth_role() = 'admin'). Proof 1560_proof.sql 13/13 true.
  RLS test (rolled back): admin insert/read ok, ENQ-0001, Lost without reason refused, rate without wanted rate refused;
  staff (0137b53c) sees 0 rows, insert refused, update 0 rows, capacity 0 rows.
- No Kinetic table existed for this; the tables are company-neutral so Kinetic can reuse them.
- UI pushed: `src/lib/enquiries.ts` (types, loaders, capacity load/save, bookingDraftFrom, loadEnquiry);
  `src/pages/EnquiriesPage.tsx` (/enquiries, Admin only, stats, Open/Won/Lost tabs, search, Import/Export filter, table);
  `src/components/enquiries/EnquiryModal.tsx` (add/edit/delete, outcome, "Save and convert to booking");
  menu: new "Sales" group on the RKS rail with Enquiries (adminOnly, only rks; Kinetic rail KL_NAV untouched);
  Convert: `/freight?fromEnquiry=<id>` opens New booking prefilled (OpsBookings); NewBooking keeps `enquiryId` in its form/draft and,
  on Confirm (Admin), sets the enquiry Won + booking_id.
- `opsReportData.ts`: rows now carry `customerId` (booking_party_id) and `agentLagDays` (dsr_booking_confirmed - dsr_booking_request_sent).
  Live RKS: 35 of 58 bookings have both dates.

## Left for the next session
1. Party page tab "Enquiries" (Admin only) in PartyDetailPage: monthly capacity box (saveCapacity), enquiries vs bookings,
   win rate, lanes, shippers, loss reasons, their bookings' boxes/month vs capacity (share of volume), list of enquiries
   (link /enquiries?open=<id> already handled), "Add enquiry" with presetCustomer.
2. Reports: an admin-only "Enquiries" tab in src/components/reports/ops/OpsReports.tsx: win rate + loss reasons by lane, customer,
   agent; average agent lag per agent (from OpsRow.agentLagDays); strongest agents and customers per lane; capacity vs given.
3. Check live after Vercel deploys (log in as Admin; staff must not see Sales/Enquiries).

## Done (session 2, 19 Dec ~7:35 AM IST), no new SQL (1561-1569 still free)
- `src/components/enquiries/enquiryStats.ts`: pure numbers (winBy, totalsOf, lossCounts, agentLag, averageLag, strongestPerLane,
  givenPerMonth = boxes booked in the last 12 months / months since their first booking in that window, max 12).
- Party page tab "Enquiries" (`PartyEnquiriesTab.tsx`): Admin only and RKS only (same as the menu). Capacity box (saveCapacity),
  "They give us" boxes a month, our share of their volume, tiles (Enquiries/Open/Won/Lost/Win rate/Enquiries : bookings),
  Lanes (enquiries, won, lost, win rate, bookings, boxes booked), loss reasons, shippers (enquiries · bookings), enquiry list
  (links /enquiries?open=<id>), Add enquiry with the customer filled. Opens directly with /master/parties/<code>?tab=enquiries.
  Bookings matched by booking_party_id (all 58 live RKS bookings have it), else by name.
- Reports tab "Enquiries" (`EnquiryReports.tsx`, Admin only, RKS only): tiles, win rate table switchable by lane/customer/agent
  with main loss reason, loss reasons bars, agent lag bars + table, strongest agent and customer per lane (by TEU share, with that
  agent's lag and the lane's win rate), enquiries lost on rate (quoted vs wanted, gap), customer capacity vs given.
  Enquiries follow the page's FY/month/direction/customer/agent/POL/POD by enquiry date; Line filter does not apply to enquiries.
- Live data 19 Dec: 0 enquiries and 0 capacities yet, so those parts show their empty text; agent lag and lane strength have data.

## 19 Dec: menu place and Home button (his ask)
- Enquiries now sits directly above Bookings in the RKS side menu (main group, no heading). The Sales heading had only Enquiries, so it is gone.
- RKS Admin Home: "Add enquiry" button beside "New booking". It opens /enquiries?new=1, which opens the same Add enquiry form. Staff see neither (adminOnly menu item, Admin-only Home branch, page redirects non-Admins).
