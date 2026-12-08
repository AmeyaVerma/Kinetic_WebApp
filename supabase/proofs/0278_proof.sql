-- name: 0278_proof
-- Proof for 0278, rolled back. The migration body runs first, then for EVERY staff member (RKS and Kinetic) and EVERY key that exists for their company:
-- today's answer computed with the REAL existing functions under that person's own session (has_tab, has_tab_edit, has_sensitive, can_*(), is_approver)
-- is compared with can(key). Then Admin, a typo key, a non-Admin shadow call, and the people shut out today (pending notice, KYC, suspended).
-- 0278 (A1, Admin/Staff access plan): the permission catalogue, the grant table, can(key), and shadow mode.
-- NOTHING CHANGES FOR ANY USER. No policy, screen or function that exists today is touched. This only ADDS:
--   access_catalogue     every page, tab, button and export (a key each, View or Use, the company it applies to)
--   access_legacy_rules  today's rule for each key (used only to fill grants and to prove old = new; dropped in A9)
--   access_grants        one row per person, per company, per key. Admin needs no rows.
--   can(key)             true for Admin, else the person's grant row (a Use also needs its View)
--   my_access()          the keys the signed-in person has (for the screens, from A2)
--   access_shadow_diff() Admin only: every place where today's answer and the grant disagree (should be empty)
-- and copies today's access (role defaults, tab ticks, sensitive items, role checks) into each staff member's grants.

create table public.access_catalogue (
  key text primary key,
  company text not null check (company in ('rks', 'kinetic', 'both')),
  page text not null,
  label text not null,
  kind text not null check (kind in ('view', 'use')),
  requires text references public.access_catalogue (key),
  sort int not null
);
alter table public.access_catalogue enable row level security;
revoke all on public.access_catalogue from anon, public;
grant select on public.access_catalogue to authenticated;
create policy "staff read access catalogue" on public.access_catalogue for select to authenticated using (auth.uid() is not null);

create table public.access_legacy_rules (
  key text primary key references public.access_catalogue (key),
  rks text not null,
  kin text not null
);
alter table public.access_legacy_rules enable row level security;
revoke all on public.access_legacy_rules from anon, public;
grant select on public.access_legacy_rules to authenticated;
create policy "admin reads legacy access rules" on public.access_legacy_rules for select to authenticated using (public.is_admin());

create table public.access_grants (
  tenant_id uuid not null references public.tenants (id),
  user_id uuid not null,
  key text not null references public.access_catalogue (key),
  granted_by text,
  granted_at timestamptz not null default now(),
  primary key (tenant_id, user_id, key)
);
create index access_grants_user on public.access_grants (user_id, tenant_id);
alter table public.access_grants enable row level security;
revoke all on public.access_grants from anon, public;
grant select on public.access_grants to authenticated;
create policy "own or admin reads access grants" on public.access_grants for select to authenticated
  using (tenant_id = public.auth_tenant_id() and (user_id = auth.uid() or public.is_admin()));

create temp table _rules (id int, rule text) on commit drop;
insert into _rules values (0, 'mx:home'), (1, 'roles:admin,finance'), (2, 'sens:home_fx_rate'), (3, '-'), (4, 'sensE:home_fx_rate'), (5, 'mx:tracker&fn:can_read_ff'), (6, 'mxF:tracker&tabE:lifecycle&fn:can_read_ff'), (7, 'mxF:tracker&fn:can_write_ff'), (8, 'mx:freight&fn:can_read_ff'), (9, 'mx:freight&fn:can_read_ff&tabV:freight'), (10, 'mxF:freight&roles:admin,documentation,ops,sales&tabE:freight'), (11, 'admin'), (12, 'mx:nvocc&fn:can_read_nvocc'), (13, 'mxF:nvocc&fn:can_write_nvocc'), (14, 'mxF:freight&fn:can_write_ff'), (15, 'mx:freight&roles:admin,documentation,ops,sales,finance,management&tabV:containers'), (16, 'mxF:freight&roles:admin,documentation,ops,sales&tabE:containers'), (17, 'mx:freight&fn:can_read_ff&sens:rates_customer'), (18, 'roles:admin,documentation,ops,sales&sensE:rates_customer'), (19, 'sens:rates_agent'), (20, 'sensE:rates_agent'), (21, 'sens:rates_profit'), (22, 'mxF:accounts&roles:admin,finance&tabE:accounts'), (23, 'roles:admin'), (24, 'mx:accounts&fn:can_read_accounts&tabV:accounts'), (25, 'mxF:accounts&fn:can_write_accounts&tabE:accounts'), (26, 'sens:invoicing_amounts'), (27, 'sensE:invoicing_amounts'), (28, 'fn:can_read_ff&tabV:documents'), (29, 'fn:can_write_documents&tabE:documents'), (30, 'sens:print_identity'), (31, 'fn:can_read_ff'), (32, 'fn:can_read_ff&tabV:lifecycle'), (33, 'tabE:lifecycle&fn:can_read_ff'), (34, 'sens:lifecycle_invoice_steps'), (35, 'sensE:lifecycle_invoice_steps'), (36, 'roles:admin,documentation,ops'), (37, 'roles:admin,documentation,ops,sales&tabE:freight'), (38, 'roles:admin,finance,ops&tabV:accounts'), (39, 'fn:can_enter_vendor_bills&tabE:accounts'), (40, 'roles:admin,finance&tabE:accounts'), (41, 'mx:accounts&fn:can_read_accounts'), (42, 'mxF:accounts&fn:can_write_accounts'), (43, 'mxF:nvocc&fn:can_write_documents'), (44, 'mxF:freight&roles:admin,documentation,ops,sales'), (45, 'mxF:freight&fn:can_write_documents'), (46, 'mx:accounts&roles:admin,finance&tabV:accounts'), (47, 'mx:accounts&roles:admin,finance'), (48, 'mxF:accounts&roles:admin,finance'), (49, 'sens:settings_zoho'), (50, 'sensE:settings_zoho'), (51, 'roles:admin,finance,ops'), (52, 'mx:customers&fn:can_read_masters&tabV:customers'), (53, 'mx:customers&fn:can_read_masters'), (54, 'mxF:customers&fn:can_write_masters&tabE:customers'), (55, 'mxF:customers&fn:can_write_masters'), (56, 'roles:admin,finance&mx:customers'), (57, 'roles:admin,finance&tabE:customers'), (58, 'roles:admin,documentation&tabE:customers'), (59, 'roles:admin,documentation'), (60, 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales&tabV:rks_agents'), (61, 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales'), (62, 'mxF:rks_agents&roles:admin,documentation&tabE:rks_agents'), (63, 'mxF:rks_agents&roles:admin,documentation'), (64, 'mxF:rks_agents&roles:admin,documentation,ops&tabE:rks_agents'), (65, 'mxF:rks_agents&roles:admin,documentation,ops'), (66, 'roles:admin,documentation,ops&tabV:rks_agents'), (67, 'fn:can_write_masters&tabE:rks_agents'), (68, 'fn:can_write_masters'), (69, 'sens:agents_agreement'), (70, 'roles:admin,documentation,finance,management'), (71, 'sensE:agents_agreement'), (72, 'mx:agents'), (73, 'mxF:agents'), (74, 'sens:reports_ops'), (75, 'mx:reports'), (76, 'sens:reports_finance'), (77, 'mx:reports&roles:admin,finance,management'), (78, 'mx:approvals'), (79, 'appr&admin'), (80, 'mxF:approvals&appr'), (81, 'mx:master&fn:can_read_masters'), (82, 'mxF:master&fn:can_write_masters'), (83, 'mx:master&roles:admin,finance'), (84, 'mxF:master&roles:admin,finance'), (85, 'mx:master'), (86, 'mxF:master&fn:can_write_accounts'), (87, 'mx:settings'), (88, 'sens:settings_invoice_identity'), (89, 'sensE:settings_invoice_identity'), (90, 'mx:hr&fn:can_read_hr'), (91, 'mxF:hr&fn:can_write_hr'), (92, 'mx:hr&roles:admin,hr'), (93, 'mx:mnr&fn:can_read_mnr'), (94, 'mxF:mnr&fn:can_write_mnr'), (95, 'any');
create temp table _pages (id int, page text) on commit drop;
insert into _pages values (0, 'Home'), (1, 'Tracker'), (2, 'Detention'), (3, 'DSR'), (4, 'Bookings (RKS)'), (5, 'Bookings (Kinetic)'), (6, 'Booking (RKS)'), (7, 'Booking (Kinetic NVOCC)'), (8, 'Booking (Kinetic Freight)'), (9, 'Accounts / Invoicing'), (10, 'Customers / Parties'), (11, 'Agents'), (12, 'SOA (statements of account)'), (13, 'Reports'), (14, 'Approvals'), (15, 'Masters'), (16, 'Settings'), (17, 'HR'), (18, 'MNR (containers)'), (19, 'Everywhere');
-- The catalogue rows, one per line: key ~ label ~ page# ~ today-rule# RKS ~ today-rule# Kinetic ~ needs (blank = the same thing's View).
-- kind comes from the key's ending, company from which today-rules exist, sort from the line number.
create temp table _cat on commit drop as
  select split_part(l.line, '~', 1) as key, split_part(l.line, '~', 2) as label, split_part(l.line, '~', 3)::int as page,
         split_part(l.line, '~', 4)::int as rks, split_part(l.line, '~', 5)::int as kin, nullif(split_part(l.line, '~', 6), '') as needs, l.n::int as sort
    from unnest(string_to_array($cat$home.page.view~Home page: see~0~0~0~
home.cards.money.view~Money cards on Home (receivables, overdue): see~0~1~0~
home.fx_rate.view~Daily exchange rate card (and entering the rate with its proof): see~0~2~3~
home.fx_rate.use~Daily exchange rate card (and entering the rate with its proof): do~0~4~3~
home.export.use~Export the Home summary: do~0~0~0~home.page.view
home.work.view~My work list (tasks assigned to me, comments): see~0~3~0~
home.work.use~My work list (tasks assigned to me, comments): do~0~3~0~
home.bookings_k.view~Kinetic bookings list (All, NVOCC, Freight forwarding): see~0~3~0~
tracker.page.view~Tracker page: see~1~5~5~
tracker.mark_milestone.use~Tick a milestone from the Tracker: do~1~6~6~tracker.page.view
tracker.export.use~Export the Tracker (all rows or selected): do~1~5~5~tracker.page.view
detention.page.view~Free days and detention page: see~2~5~5~
detention.export.use~Export free days and detention: do~2~5~5~detention.page.view
detention.waive_request.use~Ask for a detention waiver: do~2~7~7~detention.page.view
dsr.import.view~Import DSR tab: see~3~8~3~
dsr.export.view~Export DSR tab: see~3~8~3~
dsr.sheets.view~Customer arrival sheets: see~3~8~3~
dsr.download_xlsx.use~Download a DSR as Excel: do~3~8~3~dsr.import.view
dsr.download_pdf.use~Download a DSR or arrival sheet as PDF: do~3~8~3~dsr.import.view
bookings.list.view~Bookings list: see~4~9~3~
bookings.export.use~Export the bookings list to Excel: do~4~9~3~bookings.list.view
bookings.new.use~Create a booking (New booking): do~4~10~3~bookings.list.view
bookings.quotations.use~Quotations (list, new, send, accept, lost, convert): do~4~8~3~bookings.list.view
bookings.rate_cards.use~Rate cards: do~4~11~3~bookings.list.view
kbookings.nvocc_list.view~NVOCC bookings list: see~5~3~12~
kbookings.nvocc_export.use~Export NVOCC bookings: do~5~3~12~kbookings.nvocc_list.view
kbookings.nvocc_new.use~Create an NVOCC booking: do~5~3~13~kbookings.nvocc_list.view
kbookings.ff_list.view~Freight forwarding bookings list: see~5~3~8~
kbookings.ff_export.use~Export freight forwarding bookings: do~5~3~8~kbookings.ff_list.view
kbookings.ff_new.use~Create a freight forwarding booking: do~5~3~14~kbookings.ff_list.view
kbookings.quotations.view~Quotations (list, new, send, accept, lost, convert): see~5~3~8~
kbookings.quotations.use~Quotations (list, new, send, accept, lost, convert): do~5~3~14~
kbookings.rate_cards.use~Rate cards: do~5~3~14~kbookings.ff_list.view
kbookings.leads.view~Leads: see~5~3~12~
kbookings.leads.use~Leads: do~5~3~13~
rb.overview.view~Overview tab: see~6~9~3~
rb.shipment.view~Shipment details tab (parties, ports, vessel, dates, agent details): see~6~9~3~
rb.shipment.use~Shipment details tab (parties, ports, vessel, dates, agent details): do~6~10~3~
rb.shipment.key_change_request.use~Ask for a change to a key field (party, POL, POD, direction, incoterm, line): do~6~10~3~rb.shipment.view
rb.shipment.cha.use~Pick the CHA on the booking: do~6~10~3~rb.shipment.view
rb.shipment.add_master.use~Add a new party, port or line from inside a booking: do~6~10~3~rb.shipment.view
rb.container.view~Container info tab (containers, container dates): see~6~15~3~
rb.container.use~Container info tab (containers, container dates): do~6~16~3~
rb.rates.view~Rates tab: customer rate lines: see~6~17~3~
rb.rates.use~Rates tab: customer rate lines: do~6~18~3~
rb.rates.agent.view~Rates tab: agent sell, buy and rebate: see~6~19~3~
rb.rates.agent.use~Rates tab: agent sell, buy and rebate: do~6~20~3~
rb.rates.profit.view~Rates tab: profit figures: see~6~21~3~
rb.rates.prefill.use~Prefill a sales invoice from the rates: do~6~22~3~rb.rates.view
rb.costing.view~Costing sheet (review): see~6~23~3~
rb.costing.use~Costing sheet (review): do~6~23~3~
rb.invoicing.view~Invoicing tab (invoices of this booking): see~6~24~3~
rb.invoicing.use~Invoicing tab (invoices of this booking): do~6~25~3~
rb.invoicing.amounts.view~Invoicing tab: invoice amounts, payment proof and UTR: see~6~26~3~
rb.invoicing.amounts.use~Invoicing tab: invoice amounts, payment proof and UTR: do~6~27~3~
rb.documents.view~Documents tab (the 13 import / 10 export lists): see~6~28~3~
rb.documents.use~Documents tab (the 13 import / 10 export lists): do~6~29~3~
rb.documents.upload.use~Upload a document file: do~6~29~3~rb.documents.view
rb.documents.download.use~Open or download a document file: do~6~28~3~rb.documents.view
rb.documents.remove.use~Remove a document file (to archive): do~6~29~3~rb.documents.view
rb.documents.approve_file.use~Approve a document file (e.g. HBL draft): do~6~29~3~rb.documents.view
rb.documents.share_portal.use~Share a document with the customer portal: do~6~29~3~rb.documents.view
rb.documents.generate.use~Generate a document (HBL draft, CAN, freight certificate, DO and other letters): do~6~29~3~rb.documents.view
rb.documents.generate_pdf.use~Download a generated document as PDF: do~6~29~3~rb.documents.view
rb.documents.generate_word.use~Download a generated document as Word: do~6~29~3~rb.documents.view
rb.documents.print_identity.use~Print with company address, LUT, terms and bank details: do~6~30~3~rb.documents.view
rb.documents.check_bl.use~Read and check a BL file against the booking: do~6~29~3~rb.documents.view
rb.documents.issue.use~Issue (finalise) a document with its number: do~6~29~3~rb.documents.view
rb.comments.view~Comments tab: see~6~31~3~
rb.comments.use~Comments tab: do~6~31~3~
rb.history.view~History tab (change history of this booking): see~6~11~3~
rb.lifecycle.view~Lifecycle (the steps of the booking): see~6~32~3~
rb.lifecycle.use~Lifecycle (the steps of the booking): do~6~33~3~
rb.lifecycle.untick.use~Untick a lifecycle step: do~6~33~3~rb.lifecycle.view
rb.lifecycle.skip.use~Skip a lifecycle step: do~6~33~3~rb.lifecycle.view
rb.lifecycle.step_files.use~Upload files on a lifecycle step: do~6~33~3~rb.lifecycle.view
rb.lifecycle.container_dates.use~Set container dates on a lifecycle step: do~6~33~3~rb.lifecycle.view
rb.lifecycle.invoice_steps.view~Lifecycle invoice steps (import 19 to 23, export 16 to 20): see~6~34~3~
rb.lifecycle.invoice_steps.use~Lifecycle invoice steps (import 19 to 23, export 16 to 20): do~6~35~3~
rb.job_order.send.use~Send the job order mail to the CFS: do~6~36~3~rb.lifecycle.view
rb.job_order.mails.view~Mails sent list: see~6~36~3~
rb.hold.use~Put a booking on hold or resume it: do~6~37~3~rb.overview.view
rb.request_resume.use~Ask for a held booking to be resumed: do~6~37~3~rb.overview.view
rb.close.use~Close a booking (request to close): do~6~37~3~rb.overview.view
rb.request_edit_closed.use~Ask to edit a closed booking: do~6~37~3~rb.overview.view
rb.reuse.use~Reuse a booking for another booking: do~6~37~3~rb.overview.view
rb.cancel.use~Cancel a booking: do~6~37~3~rb.overview.view
rb.exceptions.use~Raise and close an exception: do~6~37~3~rb.overview.view
rb.flags.use~Set booking flags (hazardous, OOG and others): do~6~37~3~rb.overview.view
rb.copy.use~Copy a booking: do~6~37~3~rb.overview.view
rb.unlock.use~Unlock or lock a closed booking: do~6~11~3~rb.overview.view
rb.discount_request.use~Ask for a discount: do~6~37~3~rb.rates.view
rb.on_soa_chip.use~See whether a booking is on a statement: do~6~11~3~rb.overview.view
rb.vendor_bills.view~Vendor bills panel (buy side): see~6~38~3~
rb.vendor_bills.use~Vendor bills panel (buy side): do~6~39~3~
rb.vendor_bills.mark_paid.use~Mark a vendor bill paid: do~6~40~3~rb.vendor_bills.view
kb.overview.view~Overview tab (with milestones): see~7~3~12~
kb.overview.use~Overview tab (with milestones): do~7~3~13~
kb.parties.view~Parties tab: see~7~3~12~
kb.parties.use~Parties tab: do~7~3~13~
kb.shipment.view~Shipment details (O+D) tab: see~7~3~12~
kb.shipment.use~Shipment details (O+D) tab: do~7~3~13~
kb.product.view~Product info tab (HS lines): see~7~3~12~
kb.product.use~Product info tab (HS lines): do~7~3~13~
kb.container.view~Container info tab: see~7~3~12~
kb.container.use~Container info tab: do~7~3~13~
kb.yard.view~Container yard and activities tab: see~7~3~12~
kb.yard.use~Container yard and activities tab: do~7~3~13~
kb.invoicing.view~Invoicing tab: see~7~3~41~
kb.invoicing.use~Invoicing tab: do~7~3~42~
kb.documents.view~Documents tab (document centre, BL): see~7~3~12~
kb.documents.use~Documents tab (document centre, BL): do~7~3~43~
kb.documents.bl_issue.use~Issue and release a BL: do~7~3~43~kb.documents.view
kb.documents.bl_amend.use~Request or approve a BL amendment: do~7~3~43~kb.documents.view
kb.documents.vgm.use~VGM panel: do~7~3~36~kb.documents.view
kb.documents.manifest.use~Manifest panel: do~7~3~43~kb.documents.view
kb.documents.letters.use~Letters panel: do~7~3~43~kb.documents.view
kb.documents.signing.use~Signing panel: do~7~3~43~kb.documents.view
kb.documents.pdf.use~Download a document as PDF: do~7~3~12~kb.documents.view
kb.hold.use~Put a booking on hold or resume it: do~7~3~13~kb.overview.view
kb.copy.use~Copy a booking: do~7~3~13~kb.overview.view
kb.roll_cargo.use~Roll cargo to another vessel: do~7~3~13~kb.overview.view
kb.customer_uploads.use~Decide customer uploads: do~7~3~13~kb.overview.view
kb.audit.view~Booking history (audit): see~7~3~11~
kf.overview.view~Overview tab: see~8~3~8~
kf.overview.use~Overview tab: do~8~3~14~
kf.container.view~Container info tab: see~8~3~8~
kf.container.use~Container info tab: do~8~3~14~
kf.product.view~Product info tab: see~8~3~8~
kf.product.use~Product info tab: do~8~3~14~
kf.shipment.view~Shipment details (O+D) tab: see~8~3~8~
kf.shipment.use~Shipment details (O+D) tab: do~8~3~14~
kf.agents.view~Agent details tab: see~8~3~8~
kf.agents.use~Agent details tab: do~8~3~14~
kf.yard.view~Container yard tab: see~8~3~8~
kf.yard.use~Container yard tab: do~8~3~14~
kf.activities.view~Container activities tab: see~8~3~8~
kf.activities.use~Container activities tab: do~8~3~14~
kf.rates.view~Rate lines (customer): see~8~3~8~
kf.rates.use~Rate lines (customer): do~8~3~44~
kf.invoicing.view~Invoicing tab: see~8~3~41~
kf.invoicing.use~Invoicing tab: do~8~3~42~
kf.documents.view~Documents tab: see~8~3~8~
kf.documents.use~Documents tab: do~8~3~45~
acc.invoices.view~Invoices list (all, sales, purchase, debit note, credit note): see~9~24~41~
acc.export.use~Export the invoices list: do~9~24~41~acc.invoices.view
acc.invoice.create.use~Create an invoice: do~9~25~42~acc.invoices.view
acc.invoice.edit.use~Edit a draft invoice: do~9~25~42~acc.invoices.view
acc.invoice.delete.use~Delete a draft invoice (to the deleted list): do~9~25~42~acc.invoices.view
acc.invoice.restore.use~See deleted invoices and restore one: do~9~22~42~acc.invoices.view
acc.invoice.tax_invoice.use~Turn a proforma into a Tax Invoice (allocate the number): do~9~25~42~acc.invoices.view
acc.invoice.pdf.use~Download an invoice PDF: do~9~24~41~acc.invoices.view
acc.invoice.request_release.use~Ask for documents to be released (invoice release): do~9~25~42~acc.invoices.view
acc.invoice.override_release.use~Override the release rule (documents out before payment): do~9~11~11~acc.invoices.view
acc.invoice.credit_debit_note.use~Raise a credit or debit note: do~9~25~42~acc.invoices.view
acc.invoice.discount_request.use~Ask for a discount on an invoice: do~9~25~42~acc.invoices.view
acc.invoice.request_change.use~Ask to change an issued invoice: do~9~25~42~acc.invoices.view
acc.invoice.publish.use~Publish an invoice to the customer portal: do~9~25~42~acc.invoices.view
acc.receipts.view~Payments received (receipts): see~9~24~41~
acc.receipts.use~Payments received (receipts): do~9~25~42~
acc.receipts.void.use~Void a receipt: do~9~25~42~acc.receipts.view
acc.receipts.mark_paid_request.use~Ask for an invoice to be marked paid: do~9~25~42~acc.receipts.view
acc.ageing.view~Receivables ageing page: see~9~24~41~
acc.ageing.export.use~Export receivables ageing: do~9~24~41~acc.ageing.view
acc.payables.view~Payables page (purchase bills): see~9~46~47~
acc.payables.pay.use~Record a payment on a purchase bill: do~9~22~48~acc.payables.view
acc.payables.decide.use~Approve or reject a purchase bill variance: do~9~22~48~acc.payables.view
acc.payables.edit.use~Edit a purchase bill (admin correction): do~9~11~11~acc.payables.view
acc.zoho.view~Zoho controls on invoices (send, link, allow before tax): see~9~49~41~
acc.zoho.use~Zoho controls on invoices (send, link, allow before tax): do~9~50~42~
acc.invoice_amounts.view~Invoice amounts, payment proof and UTR (anywhere): see~9~26~41~
acc.invoice_amounts.use~Invoice amounts, payment proof and UTR (anywhere): do~9~27~42~
acc.fx_rate_k.view~Daily FX rate (Kinetic, in Settings): see~9~3~51~
acc.fx_rate_k.use~Daily FX rate (Kinetic, in Settings): do~9~3~51~
cust.list.view~Customers list: see~10~52~53~
cust.export.use~Export customers: do~10~52~53~cust.list.view
cust.profile.view~Customer profile (general, contacts, commercial terms): see~10~52~53~
cust.profile.use~Customer profile (general, contacts, commercial terms): do~10~54~55~
cust.shipments.view~Customer: Bookings and statement tab: see~10~52~53~
cust.statement.view~Customer statement (view, CSV, PDF): see~10~56~56~
cust.statement.export.use~Export a customer statement (CSV and PDF): do~10~56~56~cust.statement.view
cust.credit_limit.view~Credit limit: see~10~52~53~
cust.credit_limit.use~Credit limit: do~10~57~1~
cust.sanctions.view~Sanctions check: see~10~52~53~
cust.sanctions.use~Sanctions check: do~10~58~59~
cust.portal.view~Customer portal access tab: see~10~11~11~
cust.portal.use~Customer portal access tab: do~10~11~11~
cust.audit.view~Customer audit log tab: see~10~11~11~
cust.documents.view~Customer documents and compliance tab: see~10~52~53~
cust.documents.use~Customer documents and compliance tab: do~10~54~55~
cust.notifications.view~Customer notification settings tab: see~10~52~53~
cust.notifications.use~Customer notification settings tab: do~10~54~55~
agents.list.view~Agents list: see~11~60~61~
agents.export.use~Export agents: do~11~60~61~agents.list.view
agents.profile.view~Agent profile (details, contacts, notes): see~11~60~61~
agents.profile.use~Agent profile (details, contacts, notes): do~11~62~63~
agents.contacts.use~Add or change agent contacts: do~11~62~63~agents.profile.view
agents.notes.use~Add agent notes: do~11~64~65~agents.profile.view
agents.documents.view~Agent documents (files): see~11~66~36~
agents.documents.use~Agent documents (files): do~11~67~68~
agents.agreement.view~Agent agreement, agreed charges and detention slabs: see~11~69~70~
agents.agreement.use~Agent agreement, agreed charges and detention slabs: do~11~71~23~
agents.agreement.request_change.use~Ask for an agent charge change: do~11~71~59~agents.agreement.view
agents.reports.view~Agent Reports tab (bookings of the agent): see~11~60~61~
agents.reports.export.use~Export the agent bookings: do~11~60~61~agents.reports.view
agents.money_totals.view~Agent money totals: see~11~21~1~
agents.soa_tab.view~Agent SOA tab: see~11~11~11~
agents.invoices.view~Agent invoices: see~11~41~41~
agents.delete.use~Delete an agent: do~11~11~11~agents.list.view
agent_logins.page.view~Agent logins page (portal logins and documents): see~11~3~72~
agent_logins.page.use~Agent logins page (portal logins and documents): do~11~3~73~
soa.page.view~SOA page (statements, months): see~12~11~11~
soa.statement.new.use~New statement: do~12~11~11~soa.page.view
soa.statement.payments.use~Payments and adjustments on a statement: do~12~11~11~soa.page.view
soa.statement.finalise.use~Finalise a statement: do~12~11~11~soa.page.view
soa.statement.export_pdf.use~Export a statement as PDF: do~12~11~11~soa.page.view
soa.month.import.use~Import a monthly SOA file and save its mapping: do~12~11~11~soa.page.view
soa.month.lines.use~Add or change lines on a monthly SOA: do~12~11~11~soa.page.view
soa.month.giveback.use~Giveback import, disputes and notes: do~12~11~11~soa.page.view
soa.month.purchase_bills.use~Purchase invoices tab: do~12~11~11~soa.page.view
soa.month.export.use~Export a monthly SOA (PDF): do~12~11~11~soa.page.view
soa.year.statement.use~Year-end statement (data, record, sign, PDF): do~12~11~11~soa.page.view
soa.settle.use~Agents to settle and nothing-to-settle marks: do~12~11~11~soa.page.view
soa.no_carry.use~Ask for no carry-forward: do~12~11~11~soa.page.view
rep.bookings.view~Reports: Bookings (by lane, by customer): see~13~74~75~
rep.bookings.export.use~Export the Bookings reports: do~13~74~75~rep.bookings.view
rep.shipments.view~Reports: Shipments and containers (by customer, line, agent): see~13~74~3~
rep.shipments.export.use~Export Shipments and containers: do~13~74~3~rep.shipments.view
rep.gp.view~Reports: Gross profit: see~13~11~75~
rep.gp.export.use~Export gross profit: do~13~11~75~rep.gp.view
rep.profit_agent.view~Reports: Profit by agent: see~13~76~3~
rep.receivables.view~Reports: Receivables ageing: see~13~76~77~
rep.receivables.export.use~Export receivables ageing: do~13~76~77~rep.receivables.view
rep.overdue.view~Reports: Overdue invoices: see~13~76~3~
rep.exceptions.view~Reports: Open exceptions: see~13~76~3~
rep.freedays_k.view~Reports: Free days: see~13~3~75~
rep.more_k.view~Reports: Payables, MNR, fleet: see~13~3~75~
rep.kreports.view~Reports: Volume, profit, BL, cut-offs, SOA: see~13~3~75~
rep.export_k.use~Export a Kinetic report (payables, MNR, CSC, volume and others): do~13~3~75~rep.more_k.view
appr.page.view~Approvals page (the queue): see~14~11~78~
appr.export.use~Export the approvals list: do~14~11~78~appr.page.view
appr.requests_page.use~Portal requests page (booking requests, document requests): do~14~3~78~appr.page.view
appr.type.invoice_note.view~Approval type: Credit and debit notes: see~14~11~78~
appr.type.invoice_note.use~Approval type: Credit and debit notes: do~14~79~80~
appr.type.booking_change.view~Approval type: Booking changes: see~14~11~78~
appr.type.booking_change.use~Approval type: Booking changes: do~14~79~80~
appr.type.booking_resume.view~Approval type: Booking resume: see~14~11~78~
appr.type.booking_resume.use~Approval type: Booking resume: do~14~79~80~
appr.type.booking_reuse.view~Approval type: Booking reuse: see~14~11~78~
appr.type.booking_reuse.use~Approval type: Booking reuse: do~14~79~80~
appr.type.vendor_bill_variance.view~Approval type: Vendor bill variance: see~14~11~78~
appr.type.vendor_bill_variance.use~Approval type: Vendor bill variance: do~14~79~80~
appr.type.invoice_release.view~Approval type: Document release: see~14~11~78~
appr.type.invoice_release.use~Approval type: Document release: do~14~79~80~
appr.type.master_change.view~Approval type: Master changes: see~14~11~78~
appr.type.master_change.use~Approval type: Master changes: do~14~79~80~
appr.type.booking_close.view~Approval type: Close booking: see~14~11~3~
appr.type.booking_close.use~Approval type: Close booking: do~14~79~3~
appr.type.booking_reopen.view~Approval type: Edit closed booking: see~14~11~3~
appr.type.booking_reopen.use~Approval type: Edit closed booking: do~14~79~3~
appr.type.master_addition.view~Approval type: New master entries: see~14~11~3~
appr.type.master_addition.use~Approval type: New master entries: do~14~79~3~
appr.type.invoice_identity.view~Approval type: Invoice identity (name, tax, bank): see~14~11~78~
appr.type.invoice_identity.use~Approval type: Invoice identity (name, tax, bank): do~14~79~80~
appr.type.portal_account.view~Approval type: Portal logins: see~14~11~78~
appr.type.portal_account.use~Approval type: Portal logins: do~14~79~80~
appr.type.invoice.view~Approval type: Invoices: see~14~3~78~
appr.type.invoice.use~Approval type: Invoices: do~14~3~80~
appr.type.mark_as_paid.view~Approval type: Mark as paid (payments): see~14~11~78~
appr.type.mark_as_paid.use~Approval type: Mark as paid (payments): do~14~79~80~
appr.type.credit_note.view~Approval type: Invoice changes (credit note): see~14~3~78~
appr.type.credit_note.use~Approval type: Invoice changes (credit note): do~14~3~80~
appr.type.detention_waiver_early.view~Approval type: Detention waivers: see~14~3~78~
appr.type.detention_waiver_early.use~Approval type: Detention waivers: do~14~3~80~
appr.type.agent_charges.view~Approval type: Agent charges: see~14~11~78~
appr.type.agent_charges.use~Approval type: Agent charges: do~14~79~80~
appr.type.soa_no_carry.view~Approval type: SOA no carry-forward: see~14~11~78~
appr.type.soa_no_carry.use~Approval type: SOA no carry-forward: do~14~79~80~
appr.type.discount.view~Approval type: Discounts: see~14~11~78~
appr.type.discount.use~Approval type: Discounts: do~14~79~80~
appr.type.credit_hold.view~Approval type: Credit hold: see~14~3~78~
appr.type.credit_hold.use~Approval type: Credit hold: do~14~3~80~
appr.type.booking_request.view~Approval type: Booking requests (portal): see~14~3~78~
appr.type.booking_request.use~Approval type: Booking requests (portal): do~14~3~80~
appr.type.document_request.view~Approval type: Document requests (portal): see~14~3~78~
appr.type.document_request.use~Approval type: Document requests (portal): do~14~3~80~
appr.type.bl_edit.view~Approval type: BL edits: see~14~3~78~
appr.type.bl_edit.use~Approval type: BL edits: do~14~3~80~
appr.type.amendment_request.view~Approval type: BL amendments: see~14~3~78~
appr.type.amendment_request.use~Approval type: BL amendments: do~14~3~80~
appr.type.repair_estimate.view~Approval type: Repair estimates (MNR): see~14~3~78~
appr.type.repair_estimate.use~Approval type: Repair estimates (MNR): do~14~3~80~
appr.type.booking_field_edit.view~Approval type: Booking field edits: see~14~3~78~
appr.type.booking_field_edit.use~Approval type: Booking field edits: do~14~3~80~
appr.type.ff_field_edit.view~Approval type: Freight forwarding field edits: see~14~3~78~
appr.type.ff_field_edit.use~Approval type: Freight forwarding field edits: do~14~3~80~
appr.type.party_document.view~Approval type: Party documents: see~14~11~78~
appr.type.party_document.use~Approval type: Party documents: do~14~79~80~
appr.type.identity_change.view~Approval type: Party name, tax, bank change: see~14~11~78~
appr.type.identity_change.use~Approval type: Party name, tax, bank change: do~14~79~80~
appr.type.hazardous_cargo.view~Approval type: Hazardous cargo: see~14~11~78~
appr.type.hazardous_cargo.use~Approval type: Hazardous cargo: do~14~79~80~
appr.type.sanctions_check.view~Approval type: Sanctions check: see~14~11~78~
appr.type.sanctions_check.use~Approval type: Sanctions check: do~14~79~80~
appr.type.oog_cargo.view~Approval type: Out-of-gauge cargo: see~14~11~78~
appr.type.oog_cargo.use~Approval type: Out-of-gauge cargo: do~14~79~80~
appr.type.blacklist.view~Approval type: Blacklist: see~14~11~78~
appr.type.blacklist.use~Approval type: Blacklist: do~14~79~80~
appr.type.agent_gate.view~Approval type: Agent gate: see~14~11~78~
appr.type.agent_gate.use~Approval type: Agent gate: do~14~79~80~
master.parties.view~Parties (customers, shippers, consignees): see~15~11~81~
master.parties.use~Parties (customers, shippers, consignees): do~15~11~82~
master.parties.remove.use~Parties (customers, shippers, consignees): remove or archive an entry: do~15~11~82~master.parties.view
master.parties.export.use~Parties (customers, shippers, consignees): export: do~15~11~81~master.parties.view
master.agents.view~Agents master: see~15~11~81~
master.agents.use~Agents master: do~15~11~82~
master.agents.remove.use~Agents master: remove or archive an entry: do~15~11~82~master.agents.view
master.vendors.view~Vendors: see~15~11~81~
master.vendors.use~Vendors: do~15~11~82~
master.vendors.remove.use~Vendors: remove or archive an entry: do~15~11~82~master.vendors.view
master.cfs.view~CFS: see~15~11~81~
master.cfs.use~CFS: do~15~11~82~
master.cfs.remove.use~CFS: remove or archive an entry: do~15~11~82~master.cfs.view
master.empty_yards.view~Empty yards and vendor groups: see~15~11~81~
master.empty_yards.use~Empty yards and vendor groups: do~15~11~82~
master.empty_yards.remove.use~Empty yards and vendor groups: remove or archive an entry: do~15~11~82~master.empty_yards.view
master.lifecycle_steps.view~Lifecycle steps: see~15~11~81~
master.lifecycle_steps.use~Lifecycle steps: do~15~11~82~
master.lifecycle_steps.remove.use~Lifecycle steps: remove or archive an entry: do~15~11~82~master.lifecycle_steps.view
master.lines.view~Shipping lines: see~15~11~81~
master.lines.use~Shipping lines: do~15~11~82~
master.lines.remove.use~Shipping lines: remove or archive an entry: do~15~11~82~master.lines.view
master.vessels.view~Vessels and voyages: see~15~11~81~
master.vessels.use~Vessels and voyages: do~15~11~82~
master.vessels.remove.use~Vessels and voyages: remove or archive an entry: do~15~11~82~master.vessels.view
master.containers.view~Containers and fleet: see~15~11~81~
master.containers.use~Containers and fleet: do~15~11~82~
master.containers.remove.use~Containers and fleet: remove or archive an entry: do~15~11~82~master.containers.view
master.containers.export.use~Containers and fleet: export: do~15~11~81~master.containers.view
master.empty_depots.view~Empty depots: see~15~11~81~
master.empty_depots.use~Empty depots: do~15~11~82~
master.empty_depots.remove.use~Empty depots: remove or archive an entry: do~15~11~82~master.empty_depots.view
master.invoice_items.view~Invoice items: see~15~11~81~
master.invoice_items.use~Invoice items: do~15~11~82~
master.invoice_items.remove.use~Invoice items: remove or archive an entry: do~15~11~82~master.invoice_items.view
master.invoice_items.export.use~Invoice items: export: do~15~11~81~master.invoice_items.view
master.hs_codes.view~HS codes: see~15~11~81~
master.hs_codes.use~HS codes: do~15~11~82~
master.hs_codes.remove.use~HS codes: remove or archive an entry: do~15~11~82~master.hs_codes.view
master.document_fees.view~Document fees: see~15~11~81~
master.document_fees.use~Document fees: do~15~11~82~
master.document_fees.remove.use~Document fees: remove or archive an entry: do~15~11~82~master.document_fees.view
master.payment_terms.view~Payment terms: see~15~11~81~
master.payment_terms.use~Payment terms: do~15~11~82~
master.payment_terms.remove.use~Payment terms: remove or archive an entry: do~15~11~82~master.payment_terms.view
master.incoterms.view~Incoterms: see~15~11~81~
master.incoterms.use~Incoterms: do~15~11~82~
master.incoterms.remove.use~Incoterms: remove or archive an entry: do~15~11~82~master.incoterms.view
master.surveyors.view~Surveyors: see~15~11~81~
master.surveyors.use~Surveyors: do~15~11~82~
master.surveyors.remove.use~Surveyors: remove or archive an entry: do~15~11~82~master.surveyors.view
master.chas.view~CHAs: see~15~11~81~
master.chas.use~CHAs: do~15~11~82~
master.chas.remove.use~CHAs: remove or archive an entry: do~15~11~82~master.chas.view
master.sea_ports.view~Sea ports: see~15~11~81~
master.sea_ports.use~Sea ports: do~15~11~82~
master.sea_ports.remove.use~Sea ports: remove or archive an entry: do~15~11~82~master.sea_ports.view
master.icds.view~ICDs: see~15~11~81~
master.icds.use~ICDs: do~15~11~82~
master.icds.remove.use~ICDs: remove or archive an entry: do~15~11~82~master.icds.view
master.air_ports.view~Air ports: see~15~11~81~
master.air_ports.use~Air ports: do~15~11~82~
master.air_ports.remove.use~Air ports: remove or archive an entry: do~15~11~82~master.air_ports.view
master.uom.view~Units of measurement: see~15~11~81~
master.uom.use~Units of measurement: do~15~11~82~
master.uom.remove.use~Units of measurement: remove or archive an entry: do~15~11~82~master.uom.view
master.package_types.view~Package types: see~15~11~81~
master.package_types.use~Package types: do~15~11~82~
master.package_types.remove.use~Package types: remove or archive an entry: do~15~11~82~master.package_types.view
master.currencies.view~Currencies: see~15~11~81~
master.currencies.use~Currencies: do~15~11~82~
master.currencies.remove.use~Currencies: remove or archive an entry: do~15~11~82~master.currencies.view
master.hub.view~Master Data home (the list of masters): see~15~11~81~
master.banks.view~Banks (bank accounts of the company): see~15~1~83~
master.banks.use~Banks (bank accounts of the company): do~15~1~84~
master.company.view~Company settings (name, address, logo): see~15~11~85~
master.company.use~Company settings (name, address, logo): do~15~11~11~
master.parties.import.use~Import parties and other masters from a file: do~15~11~82~master.parties.view
master.parties.merge.use~Merge duplicate parties: do~15~11~82~master.parties.view
master.parties.add_branch_person.use~Parties: branches, authorised persons, documents: do~15~11~82~master.parties.view
master.parties.zoho_link.use~Link a party to Zoho: do~15~11~86~master.parties.view
master.parties.identity_change_request.use~Ask to change a party name, tax number or bank: do~15~11~82~master.parties.view
master.parties.history.use~Party history tab: do~15~11~11~master.parties.view
master.cfs.mail.use~CFS mail settings (job order mail address): do~15~11~11~master.cfs.view
settings.page.view~Settings page: see~16~87~87~
settings.invoice_identity.view~Invoice identity (address, LUT, bank, IFSC, terms): see~16~88~88~
settings.invoice_identity.use~Invoice identity (address, LUT, bank, IFSC, terms): do~16~89~89~
settings.zoho.view~Zoho connection (client ID, secret, grant code): see~16~49~49~
settings.zoho.use~Zoho connection (client ID, secret, grant code): do~16~50~50~
settings.option_lists.view~Option lists (dropdown values): see~16~3~11~
settings.option_lists.use~Option lists (dropdown values): do~16~3~11~
settings.security_policy.view~Security policy: see~16~3~11~
settings.security_policy.use~Security policy: do~16~3~11~
settings.workspace.view~Workspace settings: see~16~3~11~
settings.workspace.use~Workspace settings: do~16~3~11~
settings.safety_readiness.view~Bin and year close: Readiness: see~16~11~3~
settings.safety_readiness.use~Bin and year close: Readiness: do~16~11~3~
settings.safety_bin.view~Bin and year close: Bin (list, restore, purge): see~16~11~3~
settings.safety_bin.use~Bin and year close: Bin (list, restore, purge): do~16~11~3~
settings.safety_close.view~Bin and year close: Financial year close and period reopen: see~16~11~3~
settings.safety_close.use~Bin and year close: Financial year close and period reopen: do~16~11~3~
settings.safety_export.view~Bin and year close: Monthly export: see~16~11~3~
settings.safety_export.use~Bin and year close: Monthly export: do~16~11~3~
settings.safety_email.view~Bin and year close: Email jobs: see~16~11~3~
settings.safety_email.use~Bin and year close: Email jobs: do~16~11~3~
settings.restricted_lanes.view~Restricted lanes: see~16~11~11~
settings.restricted_lanes.use~Restricted lanes: do~16~11~11~
settings.maintenance.view~Maintenance mode: see~16~11~11~
settings.maintenance.use~Maintenance mode: do~16~11~11~
settings.export_log.view~Export log (who exported what): see~16~11~11~
settings.error_log.view~Error log: see~16~11~11~
hr.employees.view~HR: Employees: see~17~3~90~
hr.employees.use~HR: Employees: do~17~3~91~
hr.employees.export.use~Export employees: do~17~3~90~hr.employees.view
hr.profile.view~Employee profile and documents: see~17~3~90~
hr.profile.use~Employee profile and documents: do~17~3~91~
hr.compensation.view~Employee compensation: see~17~3~92~
hr.compensation.use~Employee compensation: do~17~3~91~
hr.leave.view~Leave requests and balances: see~17~3~90~
hr.leave.use~Leave requests and balances: do~17~3~91~
hr.leave.export.use~Export leave requests: do~17~3~90~hr.leave.view
hr.holidays.view~Holiday calendar: see~17~3~90~
hr.holidays.use~Holiday calendar: do~17~3~91~
hr.payroll.view~Payroll: see~17~3~92~
hr.payroll.use~Payroll: do~17~3~91~
hr.payroll.export.use~Export payroll: do~17~3~92~hr.payroll.view
hr.audit.view~Employee audit log tab: see~17~3~11~
mnr.fleet.view~MNR: Fleet: see~18~3~93~
mnr.fleet.use~MNR: Fleet: do~18~3~94~
mnr.jobs.view~MNR: Repair jobs: see~18~3~93~
mnr.jobs.use~MNR: Repair jobs: do~18~3~94~
mnr.jobs.photos.use~Upload gate-in and damage photos: do~18~3~94~mnr.jobs.view
mnr.jobs.estimate.use~Raise a repair estimate for approval: do~18~3~94~mnr.jobs.view
mnr.alerts.view~MNR: Alerts (CSC expiry, idle containers): see~18~3~93~
mnr.alerts.use~MNR: Alerts (CSC expiry, idle containers): do~18~3~94~
mnr.cost.view~MNR: Repair cost sheet: see~18~3~93~
mnr.position.view~Container position report: see~18~3~93~
mnr.export.use~Export an MNR list or report: do~18~3~93~mnr.fleet.view
search.global.view~Global search (bookings, parties, containers): see~19~95~95~
comments.record.view~Comments on records (add, mention): see~19~95~95~
comments.record.use~Comments on records (add, mention): do~19~95~95~
notifications.bell.view~Notification bell and alerts: see~19~95~95~$cat$, E'
')) with ordinality as l(line, n);
insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
  select c.key,
         case when r1.rule = '-' then 'kinetic' when r2.rule = '-' then 'rks' else 'both' end,
         p.page, c.label, case when c.key like '%.use' then 'use' else 'view' end,
         case when c.key like '%.use' then coalesce(c.needs, regexp_replace(c.key, '.use$', '.view')) end, c.sort
    from _cat c join _pages p on p.id = c.page join _rules r1 on r1.id = c.rks join _rules r2 on r2.id = c.kin order by c.sort;
insert into public.access_legacy_rules (key, rks, kin)
  select c.key, r1.rule, r2.rule from _cat c join _rules r1 on r1.id = c.rks join _rules r2 on r2.id = c.kin;

-- The screen matrix (src/lib/rbac.ts ROLE_MATRIX), copied as it is today. It is what the sidebar uses at both companies.
create or replace function public.legacy_matrix(p_role text, p_module text) returns text
language sql immutable set search_path = public as $$
  select coalesce((select v.a from (values
('admin', 'nvocc', 'full'),
('admin', 'freight', 'full'),
('admin', 'mnr', 'full'),
('admin', 'accounts', 'full'),
('admin', 'master', 'full'),
('admin', 'approvals', 'full'),
('admin', 'customers', 'full'),
('admin', 'agents', 'full'),
('admin', 'rks_agents', 'full'),
('admin', 'soa', 'full'),
('admin', 'reports', 'full'),
('admin', 'hr', 'full'),
('admin', 'settings', 'full'),
('admin', 'users', 'full'),
('admin', 'tracker', 'full'),
('admin', 'home', 'full'),
('ops', 'nvocc', 'full'),
('ops', 'freight', 'full'),
('ops', 'mnr', 'view'),
('ops', 'accounts', 'none'),
('ops', 'master', 'full'),
('ops', 'approvals', 'full'),
('ops', 'customers', 'view'),
('ops', 'agents', 'view'),
('ops', 'rks_agents', 'view'),
('ops', 'soa', 'none'),
('ops', 'reports', 'full'),
('ops', 'hr', 'none'),
('ops', 'settings', 'view'),
('ops', 'users', 'none'),
('ops', 'tracker', 'full'),
('ops', 'home', 'full'),
('finance', 'nvocc', 'view'),
('finance', 'freight', 'view'),
('finance', 'mnr', 'view'),
('finance', 'accounts', 'full'),
('finance', 'master', 'view'),
('finance', 'approvals', 'full'),
('finance', 'customers', 'view'),
('finance', 'agents', 'view'),
('finance', 'rks_agents', 'view'),
('finance', 'soa', 'none'),
('finance', 'reports', 'full'),
('finance', 'hr', 'view'),
('finance', 'settings', 'view'),
('finance', 'users', 'none'),
('finance', 'tracker', 'view'),
('finance', 'home', 'full'),
('sales', 'nvocc', 'full'),
('sales', 'freight', 'full'),
('sales', 'mnr', 'none'),
('sales', 'accounts', 'none'),
('sales', 'master', 'view'),
('sales', 'approvals', 'none'),
('sales', 'customers', 'full'),
('sales', 'agents', 'none'),
('sales', 'rks_agents', 'none'),
('sales', 'soa', 'none'),
('sales', 'reports', 'full'),
('sales', 'hr', 'none'),
('sales', 'settings', 'view'),
('sales', 'users', 'none'),
('sales', 'tracker', 'full'),
('sales', 'home', 'full'),
('mnr', 'nvocc', 'view'),
('mnr', 'freight', 'none'),
('mnr', 'mnr', 'full'),
('mnr', 'accounts', 'none'),
('mnr', 'master', 'view'),
('mnr', 'approvals', 'full'),
('mnr', 'customers', 'none'),
('mnr', 'agents', 'none'),
('mnr', 'rks_agents', 'none'),
('mnr', 'soa', 'none'),
('mnr', 'reports', 'full'),
('mnr', 'hr', 'none'),
('mnr', 'settings', 'view'),
('mnr', 'users', 'none'),
('mnr', 'tracker', 'view'),
('mnr', 'home', 'full'),
('hr', 'nvocc', 'none'),
('hr', 'freight', 'none'),
('hr', 'mnr', 'none'),
('hr', 'accounts', 'none'),
('hr', 'master', 'none'),
('hr', 'approvals', 'full'),
('hr', 'customers', 'none'),
('hr', 'agents', 'none'),
('hr', 'rks_agents', 'none'),
('hr', 'soa', 'none'),
('hr', 'reports', 'full'),
('hr', 'hr', 'full'),
('hr', 'settings', 'view'),
('hr', 'users', 'none'),
('hr', 'tracker', 'none'),
('hr', 'home', 'none'),
('documentation', 'nvocc', 'full'),
('documentation', 'freight', 'full'),
('documentation', 'mnr', 'view'),
('documentation', 'accounts', 'none'),
('documentation', 'master', 'full'),
('documentation', 'approvals', 'full'),
('documentation', 'customers', 'none'),
('documentation', 'agents', 'none'),
('documentation', 'rks_agents', 'full'),
('documentation', 'soa', 'none'),
('documentation', 'reports', 'view'),
('documentation', 'hr', 'none'),
('documentation', 'settings', 'view'),
('documentation', 'users', 'none'),
('documentation', 'tracker', 'view'),
('documentation', 'home', 'full'),
('management', 'nvocc', 'view'),
('management', 'freight', 'view'),
('management', 'mnr', 'view'),
('management', 'accounts', 'view'),
('management', 'master', 'view'),
('management', 'approvals', 'view'),
('management', 'customers', 'view'),
('management', 'agents', 'view'),
('management', 'rks_agents', 'none'),
('management', 'soa', 'none'),
('management', 'reports', 'view'),
('management', 'hr', 'none'),
('management', 'settings', 'view'),
('management', 'users', 'none'),
('management', 'tracker', 'view'),
('management', 'home', 'full'),
('customer', 'nvocc', 'none'),
('customer', 'freight', 'none'),
('customer', 'mnr', 'none'),
('customer', 'accounts', 'none'),
('customer', 'master', 'none'),
('customer', 'approvals', 'none'),
('customer', 'customers', 'none'),
('customer', 'agents', 'none'),
('customer', 'rks_agents', 'none'),
('customer', 'soa', 'none'),
('customer', 'reports', 'none'),
('customer', 'hr', 'none'),
('customer', 'settings', 'none'),
('customer', 'users', 'none'),
('customer', 'tracker', 'none'),
('customer', 'home', 'none'),
('agent', 'nvocc', 'none'),
('agent', 'freight', 'none'),
('agent', 'mnr', 'none'),
('agent', 'accounts', 'none'),
('agent', 'master', 'none'),
('agent', 'approvals', 'none'),
('agent', 'customers', 'none'),
('agent', 'agents', 'none'),
('agent', 'rks_agents', 'none'),
('agent', 'soa', 'none'),
('agent', 'reports', 'none'),
('agent', 'hr', 'none'),
('agent', 'settings', 'none'),
('agent', 'users', 'none'),
('agent', 'tracker', 'none'),
('agent', 'home', 'none')
  ) v(r, m, a) where v.r = p_role and v.m = p_module), 'none')
$$;

-- The role lists of the existing can_*() helpers, as they are today.
create or replace function public.access_fn_roles(p_fn text) returns text[]
language sql immutable set search_path = public as $$
  select case p_fn
    when 'can_enter_vendor_bills' then array['admin','ops','finance']
    when 'can_read_accounts' then array['admin','finance','management']
    when 'can_read_ff' then array['admin','ops','finance','sales','documentation','management']
    when 'can_read_hr' then array['admin','hr','finance']
    when 'can_read_masters' then array['admin','ops','finance','sales','mnr','documentation','management']
    when 'can_read_mnr' then array['admin','ops','finance','mnr','documentation','management']
    when 'can_read_nvocc' then array['admin','ops','finance','sales','mnr','documentation','management']
    when 'can_write_accounts' then array['admin','finance']
    when 'can_write_documents' then array['admin','ops','sales','documentation']
    when 'can_write_ff' then array['admin','ops','sales']
    when 'can_write_hr' then array['admin','hr']
    when 'can_write_masters' then array['admin','ops','sales','documentation']
    when 'can_write_mnr' then array['admin','mnr']
    when 'can_write_nvocc' then array['admin','ops','sales']
    else null end
$$;

-- One word of a legacy rule, for a person in a company. tab_effective and sensitive_effective are the existing functions (role defaults + ticks).
create or replace function public.access_legacy_term(p_ten uuid, p_user uuid, p_role text, p_term text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare k text := split_part(p_term, ':', 1); a text := case when position(':' in p_term) > 0 then substr(p_term, position(':' in p_term) + 1) else '' end; r text[];
begin
  if p_role is null then return false; end if;
  if k = 'admin' then return p_role = 'admin'; end if;
  if k = 'any' then return true; end if;
  if k = 'roles' then return p_role = any (string_to_array(a, ',')); end if;
  if k = 'fn' then r := public.access_fn_roles(a); if r is null then raise exception 'unknown helper %', a; end if; return p_role = any (r); end if;
  if k = 'mx' then return public.legacy_matrix(p_role, a) <> 'none'; end if;
  if k = 'mxF' then return public.legacy_matrix(p_role, a) = 'full'; end if;
  if k = 'tabV' then return public.tab_effective(p_ten, p_user, p_role, a, false); end if;
  if k = 'tabE' then return public.tab_effective(p_ten, p_user, p_role, a, true); end if;
  if k = 'sens' then return public.sensitive_effective(p_ten, p_user, p_role, a, false); end if;
  if k = 'sensE' then return public.sensitive_effective(p_ten, p_user, p_role, a, true); end if;
  if k = 'appr' then return p_role = 'admin' or exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_ten and m.is_approver); end if;
  raise exception 'unknown legacy term %', p_term;
end $$;

-- Today's answer for one key: its rule for this company, and for a Use also the View it needs. Null = the key does not exist for this company.
create or replace function public.access_old(p_ten uuid, p_user uuid, p_role text, p_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare c record; v_rule text; t text;
begin
  select cat.requires, lr.rks, lr.kin into c from public.access_catalogue cat join public.access_legacy_rules lr on lr.key = cat.key where cat.key = p_key;
  if not found then raise exception 'unknown key %', p_key; end if;
  v_rule := case when public.ff_rules_tenant(p_ten) then c.rks else c.kin end;
  if v_rule = '-' then return null; end if;
  foreach t in array string_to_array(v_rule, '&') loop
    if not public.access_legacy_term(p_ten, p_user, p_role, t) then return false; end if;
  end loop;
  if c.requires is not null and not coalesce(public.access_old(p_ten, p_user, p_role, c.requires), false) then return false; end if;
  return true;
end $$;
revoke all on function public.access_legacy_term(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.access_old(uuid, uuid, text, text) from public, anon, authenticated;

-- The new answer for a person: Admin yes, else the grant row (a Use needs its View row too).
create or replace function public.access_new(p_ten uuid, p_user uuid, p_role text, p_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_req text;
begin
  if p_role is null or p_role in ('customer', 'agent') then return false; end if;
  select requires into v_req from public.access_catalogue where key = p_key;
  if not found then return false; end if;
  if p_role = 'admin' then return true; end if;
  if not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = p_key) then return false; end if;
  if v_req is not null and not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = v_req) then return false; end if;
  return true;
end $$;
revoke all on function public.access_new(uuid, uuid, text, text) from public, anon, authenticated;

-- THE check. Every rule from A3 on asks this and nothing else. A key that is not in the catalogue is refused for everyone, so a typo cannot open anything.
create or replace function public.can(p_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  return public.access_new(public.auth_tenant_id(), auth.uid(), public.auth_role(), p_key);
end $$;
revoke all on function public.can(text) from public, anon;
grant execute on function public.can(text) to authenticated;

create or replace function public.my_access() returns table (key text) language sql stable security definer set search_path = public as $$
  select c.key from public.access_catalogue c where auth.uid() is not null and public.can(c.key) order by c.sort
$$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- Shadow mode: every key where today's answer and the grants disagree, for every staff member of the company the Admin is in. Empty = identical.
create or replace function public.access_shadow_diff() returns table (user_id uuid, person text, role text, key text, today_answer boolean, grant_answer boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = 'insufficient_privilege'; end if;
  return query
    select m.user_id, p.name, m.role, c.key, public.access_old(m.tenant_id, m.user_id, m.role, c.key), public.access_new(m.tenant_id, m.user_id, m.role, c.key)
      from public.memberships m join public.profiles p on p.id = m.user_id cross join public.access_catalogue c
     where m.tenant_id = public.auth_tenant_id() and m.role not in ('admin', 'customer', 'agent')
       and public.access_old(m.tenant_id, m.user_id, m.role, c.key) is not null
       and public.access_old(m.tenant_id, m.user_id, m.role, c.key) is distinct from public.access_new(m.tenant_id, m.user_id, m.role, c.key);
end $$;
revoke all on function public.access_shadow_diff() from public, anon;
grant execute on function public.access_shadow_diff() to authenticated;

-- Fill: each staff member gets a grant row for every key that is true for them today. Admins get none (they pass every check).
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, c.key, 'A1: copy of access as it was on 8 Dec 2026'
  from public.memberships m cross join public.access_catalogue c
 where m.role not in ('admin', 'customer', 'agent')
   and public.access_old(m.tenant_id, m.user_id, m.role, c.key) is true;


create or replace function public.zz_rule(p_key text, p_ten uuid) returns text language sql stable security definer set search_path = public as $z$
  select case when public.ff_rules_tenant(p_ten) then rks else kin end from public.access_legacy_rules where key = p_key $z$;
-- the REAL old functions, one rule at a time, as whoever is signed in
create or replace function public.zz_real(p_rule text) returns boolean language plpgsql stable set search_path = public as $z$
declare t text; v boolean; r text := public.auth_role();
begin
  foreach t in array string_to_array(p_rule, '&') loop
    v := case split_part(t, ':', 1)
      when 'admin' then r = 'admin'
      when 'any' then r is not null
      when 'roles' then r = any (string_to_array(substr(t, 7), ','))
      when 'mx' then public.legacy_matrix(r, substr(t, 4)) <> 'none'
      when 'mxF' then public.legacy_matrix(r, substr(t, 5)) = 'full'
      when 'tabV' then public.has_tab(substr(t, 6))
      when 'tabE' then public.has_tab_edit(substr(t, 6))
      when 'sens' then public.has_sensitive(substr(t, 6), false)
      when 'sensE' then public.has_sensitive(substr(t, 7), true)
      when 'appr' then public.is_approver()
      when 'fn' then (case substr(t, 4)
        when 'can_enter_vendor_bills' then public.can_enter_vendor_bills() when 'can_read_accounts' then public.can_read_accounts() when 'can_read_ff' then public.can_read_ff()
        when 'can_read_hr' then public.can_read_hr() when 'can_read_masters' then public.can_read_masters() when 'can_read_mnr' then public.can_read_mnr()
        when 'can_read_nvocc' then public.can_read_nvocc() when 'can_write_accounts' then public.can_write_accounts() when 'can_write_documents' then public.can_write_documents()
        when 'can_write_ff' then public.can_write_ff() when 'can_write_hr' then public.can_write_hr() when 'can_write_masters' then public.can_write_masters()
        when 'can_write_mnr' then public.can_write_mnr() when 'can_write_nvocc' then public.can_write_nvocc() else null end)
      else null end;
    if v is null then raise exception 'unreadable term %', t; end if;
    if not v then return false; end if;
  end loop;
  return true;
end $z$;
grant execute on function public.zz_rule(text, uuid) to authenticated;
grant execute on function public.zz_real(text) to authenticated;

do $proof$
declare
  m record; c record; v_rule text; v_old boolean; v_new boolean;
  v_pairs int; v_true int; v_bad int; v_report text := ''; v_bads text; v_total_bad int := 0;
  v_cat int; v_admin_n int; v_shut text := ''; v_x int; v_me uuid;
begin
  select count(*) into v_cat from public.access_catalogue;
  v_report := 'catalogue=' || v_cat || E'\n';

  -- people shut out today stay shut out (checked BEFORE the proof makes them Active)
  for m in select mm.user_id, mm.tenant_id, mm.role, p.name, p.status from public.memberships mm join public.profiles p on p.id = mm.user_id
            where mm.role not in ('admin','customer','agent') and (p.status <> 'Active' or public.data_use_pending(mm.user_id)) loop
    update public.profiles set active_tenant_id = m.tenant_id where id = m.user_id;
    perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_x from public.access_catalogue c2 where public.can(c2.key);
    reset role;
    v_shut := v_shut || m.name || ' (' || m.status || ', ' || m.role || ') can() true for ' || v_x || ' keys' || E'\n';
  end loop;
  v_report := v_report || 'SHUT OUT BEFORE:' || E'\n' || v_shut;

  -- make everyone Active and past the data-use notice INSIDE this rolled-back transaction, so their role-level answers can be compared too
  update public.profiles set status = 'Active' where id in (select user_id from public.memberships);
  insert into public.data_use_acceptances (user_id, tenant_id, version)
    select mm.user_id, mm.tenant_id, 'v1' from public.memberships mm join public.tenants tn on tn.id = mm.tenant_id and tn.name ilike 'rks%'
     where mm.role not in ('customer','agent') and not exists (select 1 from public.data_use_acceptances a where a.user_id = mm.user_id and a.tenant_id = mm.tenant_id and a.version = 'v1');

  for m in select mm.user_id, mm.tenant_id, mm.role, p.name, tn.name tname from public.memberships mm join public.profiles p on p.id = mm.user_id join public.tenants tn on tn.id = mm.tenant_id
            where mm.role not in ('admin','customer','agent') order by tn.name, mm.role, p.name loop
    update public.profiles set active_tenant_id = m.tenant_id where id = m.user_id;
    perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    v_pairs := 0; v_true := 0; v_bad := 0; v_bads := '';
    for c in select cat.key, cat.requires from public.access_catalogue cat order by cat.sort loop
      v_rule := public.zz_rule(c.key, m.tenant_id);
      v_new := public.can(c.key);
      if v_rule = '-' then
        if v_new then v_bad := v_bad + 1; v_bads := v_bads || ' ' || c.key || '(key does not exist for this company but is granted)'; end if;
        continue;
      end if;
      v_old := public.zz_real(v_rule) and (c.requires is null or coalesce(public.zz_real(public.zz_rule(c.requires, m.tenant_id)), false));
      v_pairs := v_pairs + 1;
      if v_new then v_true := v_true + 1; end if;
      if v_old is distinct from v_new then v_bad := v_bad + 1; v_bads := v_bads || ' ' || c.key || '(old=' || v_old::text || ',new=' || v_new::text || ')'; end if;
    end loop;
    reset role;
    v_total_bad := v_total_bad + v_bad;
    v_report := v_report || m.tname || ' | ' || m.name || ' (' || m.role || '): keys compared=' || v_pairs || ', granted=' || v_true || ', MISMATCHES=' || v_bad || case when v_bad > 0 then ' :' || left(v_bads, 700) else '' end || E'\n';
  end loop;

  -- Admins: every key true without any row, a made-up key false, shadow function works
  for m in select distinct mm.user_id, mm.tenant_id, p.name from public.memberships mm join public.profiles p on p.id = mm.user_id where mm.role = 'admin' and p.name in ('Ameya', 'Siddharth Singh') loop
    update public.profiles set active_tenant_id = m.tenant_id where id = m.user_id;
    perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_admin_n from public.access_catalogue c3 where public.can(c3.key);
    select count(*) into v_x from public.access_shadow_diff();
    v_report := v_report || 'ADMIN ' || m.name || ': can() true for ' || v_admin_n || ' of ' || v_cat || ' keys; made-up key=' || public.can('no.such.key')::text || '; shadow diff rows=' || v_x || E'\n';
    reset role;
  end loop;

  select mm.user_id into v_me from public.memberships mm join public.profiles p on p.id = mm.user_id where mm.role = 'documentation' and p.name = 'Chitra Lad' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_me, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform * from public.access_shadow_diff(); v_report := v_report || 'STAFF shadow call: NOT refused (BAD)' || E'\n'; exception when insufficient_privilege then v_report := v_report || 'STAFF shadow call refused: ok' || E'\n'; end;
  select count(*) into v_x from public.access_grants; v_report := v_report || 'STAFF sees grant rows: ' || v_x || ' (own only)' || E'\n';
  select count(*) into v_x from public.access_legacy_rules; v_report := v_report || 'STAFF sees legacy rules: ' || v_x || ' (must be 0)' || E'\n';
  reset role;
  select count(*) into v_x from public.access_grants; v_report := v_report || 'TOTAL grant rows=' || v_x || E'\n';
  raise exception 'PROOF_RESULT: total mismatches=% %', v_total_bad, E'\n' || v_report;
end $proof$;
