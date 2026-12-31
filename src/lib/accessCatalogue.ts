/**
 * A1 (Admin/Staff access plan): THE permission catalogue. Every page, tab, button and export that shows or changes data is one key here.
 * Nothing in the app reads this yet (A1 changes no screen); A2 builds the Admin screen from it and A3 to A8 switch enforcement to can(key).
 *
 * Shape of a key: `<thing>.view` (see it) or `<thing>.use` (do it: create, edit, send, upload, archive, export). A `.use` always needs a View:
 * `requires` names it. There are NO group ticks: every master, every tab, every approval type is its own key.
 *
 * `rks` / `kin` are the TODAY rules used only to fill each staff member's grants so old = new (shadow mode). They are not enforcement.
 * Rule words (joined with &, all must hold):
 *   admin            only the admin role passes today
 *   any              any active staff role
 *   roles:a,b        the person's role is one of these (copied from the policy or screen check named in the note)
 *   fn:can_x         the existing database helper can_x() (can_read_ff, can_write_masters ...)
 *   mx:module        the screen matrix ROLE_MATRIX lets the role see the module (not 'none')
 *   mxF:module       ... with full access
 *   tabV:t / tabE:t  the tab tick (View / Edit) of tab_grants incl. role defaults (RKS); always true at Kinetic
 *   sens:i / sensE:i the Sensitive item (View / Edit) incl. person ticks and role defaults
 *   appr             admin, or a member marked is_approver
 * '-' means the key does not exist for that company.
 */
export type CatCompany = 'rks' | 'kinetic' | 'both' | 'fedrex'
export type CatKind = 'view' | 'use'
export interface CatalogueKey { key: string; company: CatCompany; page: string; label: string; kind: CatKind; requires: string | null; rks: string; kin: string; sort: number }
type R = string | { r?: string; k?: string }

export const ADMIN_ONLY_FIXED = [
  'Users & Roles (every tab on that page, incl. members, KYC, portal logins, roles, audit trail, outbox, login history, security)',
  'Company access (which companies a person may enter)',
  'Access changes (ticking, copying, templates)',
  'Preview as user',
  'The access audit log',
  'The closing override (close a shipment without its documents)',
  'SOA reopen and statement reopen (approval types soa_reopen, statement_reopen and the reopen buttons)',
] as const

/**
 * SQL 3333 (F189): no screen and no database rule reads these keys, so the Permissions page no longer offers them (access_catalogue.retired).
 * To use one again, make something read it and clear `retired` in the same change. tests/access/run.mjs keeps this list and the code in step.
 */
export const RETIRED_KEYS: readonly string[] = [
  'home.page.view', 'home.export.use', 'home.card.fx.view', 'tracker.mark_milestone.use',
  'tracker.export.use', 'detention.export.use', 'rb.shipment.key_change_request.use', 'rb.shipment.cha.use',
  'rb.invoicing.amounts.view', 'rb.invoicing.amounts.use', 'rb.documents.download.use', 'rb.documents.generate_pdf.use',
  'rb.documents.generate_word.use', 'rb.on_soa_chip.use', 'acc.invoice.pdf.use', 'acc.receipts.mark_paid_request.use',
  'acc.payables.decide.use', 'acc.invoice_amounts.use', 'cust.statement.export.use', 'cust.credit_limit.view',
  'cust.credit_limit.use', 'cust.sanctions.view', 'cust.sanctions.use', 'cust.portal.view',
  'cust.audit.view', 'cust.notifications.view', 'cust.notifications.use', 'agents.reports.export.use',
  'rep.shipments.export.use', 'rep.profit_agent.view', 'appr.export.use', 'master.containers.export.use',
  'master.invoice_items.export.use', 'master.hub.view', 'master.parties.history.use', 'master.cfs.mail.use',
  'settings.page.view', 'settings.restricted_lanes.view', 'search.global.view', 'comments.record.view',
  'comments.record.use', 'notifications.bell.view',
  // SQL 3622, Kinetic
  'kb.customer_uploads.use', 'kb.documents.bl_amend.use', 'kb.documents.bl_issue.use', 'kb.documents.letters.use',
  'kb.documents.manifest.use', 'kb.documents.pdf.use', 'kb.documents.signing.use', 'kb.documents.vgm.use', 'kb.hold.use', 'kb.parties.use',
  'kb.parties.view', 'kb.product.use', 'kb.product.view', 'kb.roll_cargo.use', 'kb.yard.use', 'kb.yard.view', 'kbookings.quotations.use',
  'kbookings.rate_cards.use', 'kf.activities.use', 'kf.activities.view', 'kf.agents.use', 'kf.agents.view', 'kf.overview.use',
  'kf.overview.view', 'kf.product.use', 'kf.product.view', 'kf.rates.use', 'kf.rates.view', 'kf.yard.use', 'kf.yard.view',
  'mnr.alerts.use', 'mnr.cost.view', 'mnr.export.use', 'mnr.jobs.estimate.use', 'mnr.jobs.photos.use', 'mnr.position.view',
]

const out: CatalogueKey[] = []
let sort = 0
const split = (x: R | null | undefined): [string, string] => (x == null ? ['-', '-'] : typeof x === 'string' ? [x, x] : [x.r ?? '-', x.k ?? '-'])
const coOf = (r: string, k: string): CatCompany => (r !== '-' && k !== '-' ? 'both' : r !== '-' ? 'rks' : 'kinetic')

/** One thing with an optional View and an optional Use. Keys are `${id}.view` and `${id}.use`. */
function E(page: string, id: string, label: string, view: R | null, use: R | null, useRequires?: string) {
  const [vr, vk] = split(view)
  const [ur, uk] = split(use)
  if (view != null) out.push({ key: `${id}.view`, company: coOf(vr, vk), page, label: `${label}: see`, kind: 'view', requires: null, rks: vr, kin: vk, sort: sort++ })
  if (use != null) out.push({ key: `${id}.use`, company: coOf(ur, uk), page, label: `${label}: do`, kind: 'use', requires: view != null ? `${id}.view` : (useRequires ?? null), rks: ur, kin: uk, sort: sort++ })
}
/** A single action that needs the View of another key. */
function U(page: string, id: string, label: string, use: R, requires: string) { E(page, id, label, null, use, requires) }
/** A single view-only item. */
function V(page: string, id: string, label: string, view: R) { E(page, id, label, view, null) }

const BW = 'roles:admin,documentation,ops,sales' // ff_shipments / rate lines / containers write (policies write ff_shipments, write ff rate lines, write ff containers)
const MONEYR = 'roles:admin,finance' // money roles of the policies (vendor_bills, purchase_payments, fx, banks)

// ───────────────────────── Home ─────────────────────────
E('Home', 'home.page', 'Home page', 'mx:home', null)
V('Home', 'home.cards.money', 'Money cards on Home (receivables, overdue)', { r: 'roles:admin,finance', k: 'mx:home' })
// SQL 2430 (Ameya, 21 Dec): one tick per RKS Home card. A staff login holding any of them gets the Admin Home with only those cards.
V('Home', 'home.card.todo', 'Home card: Needs you today', { r: 'admin', k: '-' })
V('Home', 'home.card.week', 'Home card: Arriving and sailing this week', { r: 'admin', k: '-' })
V('Home', 'home.card.freight', 'Home card: Freight invoices not raised', { r: 'admin', k: '-' })
V('Home', 'home.card.odex', 'Home card: Shipments to be filed on Odex', { r: 'admin', k: '-' })
V('Home', 'home.card.joborders', 'Home card: Job orders to be sent', { r: 'admin', k: '-' })
V('Home', 'home.card.containers', 'Home card: Containers at destination', { r: 'admin', k: '-' })
V('Home', 'home.card.pendency', 'Home card: ICD pendency', { r: 'admin', k: '-' })
V('Home', 'home.card.money', 'Home card: Money (customers owe us, proformas, unbilled, collected)', { r: 'admin', k: '-' })
V('Home', 'home.card.zoho', 'Home card: Not booked in Zoho yet', { r: 'admin', k: '-' })
V('Home', 'home.card.fx', 'Exchange rate card on Home (no longer shown; see the top bar button)', { r: 'admin', k: '-' })
// SQL 2950: not a home.card tick, so it does not switch a staff login to the Admin Home
V('Home', 'topbar.fx', 'Exchange rate button in the top bar', { r: 'admin', k: '-' })
// SQL 3600: standard and customers' own local charges. Given to nobody until the owner says so; changing them is for Admins only.
V('Accounts / Invoicing', 'local_charges.page', "Local charges page (standard and customers' own rates)", { r: 'admin', k: 'admin' })
V('Home', 'home.card.missing', 'Home card: Missing on open bookings', { r: 'admin', k: '-' })
E('Home', 'home.fx_rate', 'Daily exchange rate card (and entering the rate with its proof)', { r: 'sens:home_fx_rate', k: '-' }, { r: 'sensE:home_fx_rate', k: '-' })
U('Home', 'mail.arrival', 'Queue arrival notices to customers (sending is off)', { r: 'admin', k: '-' }, 'home.page.view')
V('Home', 'mail.inbox', 'Mail inbox (forwarded mails and document reader)', { r: 'admin', k: '-' })
U('Home', 'mail.inbox', 'Mail inbox: match a mail to a booking, read documents', { r: 'admin', k: '-' }, 'mail.inbox.view')
U('Home', 'mail.digest', 'Month-end checklist and queue the Monday digest (sending is off)', { r: 'admin', k: '-' }, 'home.page.view')
U('Home', 'home.export', 'Export the Home summary', { r: 'mx:home', k: 'mx:home' }, 'home.page.view')
E('Home', 'home.work', 'My work list (tasks assigned to me, comments)', { r: '-', k: 'mx:home' }, { r: '-', k: 'mx:home' })
E('Home', 'home.bookings_k', 'Kinetic bookings list (All, NVOCC, Freight forwarding)', { r: '-', k: 'mx:home' }, null)

// ───────────────────────── Tracker, Detention, DSR ─────────────────────────
E('Tracker', 'tracker.page', 'Tracker page', 'mx:tracker&fn:can_read_ff', null)
U('Tracker', 'tracker.mark_milestone', 'Tick a milestone from the Tracker', 'mxF:tracker&tabE:lifecycle&fn:can_read_ff', 'tracker.page.view')
U('Tracker', 'tracker.export', 'Export the Tracker (all rows or selected)', 'mx:tracker&fn:can_read_ff', 'tracker.page.view')
E('Detention', 'detention.page', 'Free days and detention page', 'mx:tracker&fn:can_read_ff', null)
U('Detention', 'detention.export', 'Export free days and detention', 'mx:tracker&fn:can_read_ff', 'detention.page.view')
U('Detention', 'detention.waive_request', 'Ask for a detention waiver', 'mxF:tracker&fn:can_write_ff', 'detention.page.view')
E('DSR', 'dsr.import', 'Import DSR tab', { r: 'mx:freight&fn:can_read_ff', k: '-' }, null)
E('DSR', 'dsr.export', 'Export DSR tab', { r: 'mx:freight&fn:can_read_ff', k: '-' }, null)
E('DSR', 'dsr.sheets', 'Customer sheet (DSR)', { r: 'mx:freight&fn:can_read_ff', k: '-' }, null)
U('DSR', 'dsr.download_xlsx', 'Download a DSR as Excel', { r: 'mx:freight&fn:can_read_ff', k: '-' }, 'dsr.import.view')
U('DSR', 'dsr.download_pdf', 'Download a DSR or arrival sheet as PDF', { r: 'mx:freight&fn:can_read_ff', k: '-' }, 'dsr.import.view')

// ───────────────────────── Bookings list (RKS Freight, Kinetic NVOCC / Freight) ─────────────────────────
E('Bookings (RKS)', 'bookings.list', 'Bookings list', { r: 'mx:freight&fn:can_read_ff&tabV:freight', k: '-' }, null)
U('Bookings (RKS)', 'bookings.export', 'Export the bookings list to Excel', { r: 'mx:freight&fn:can_read_ff&tabV:freight', k: '-' }, 'bookings.list.view')
U('Bookings (RKS)', 'bookings.new', 'Create a booking (New booking)', { r: `mxF:freight&${BW}&tabE:freight`, k: '-' }, 'bookings.list.view')
U('Bookings (RKS)', 'bookings.quotations', 'Quotations (list, new, send, accept, lost, convert)', { r: 'mx:freight&fn:can_read_ff', k: '-' }, 'bookings.list.view')
U('Bookings (RKS)', 'bookings.rate_cards', 'Rate cards', { r: 'admin', k: '-' }, 'bookings.list.view')
E('Bookings (Kinetic)', 'kbookings.nvocc_list', 'NVOCC bookings list', { r: '-', k: 'mx:nvocc&fn:can_read_nvocc' }, null)
U('Bookings (Kinetic)', 'kbookings.nvocc_export', 'Export NVOCC bookings', { r: '-', k: 'mx:nvocc&fn:can_read_nvocc' }, 'kbookings.nvocc_list.view')
U('Bookings (Kinetic)', 'kbookings.nvocc_new', 'Create an NVOCC booking', { r: '-', k: 'mxF:nvocc&fn:can_write_nvocc' }, 'kbookings.nvocc_list.view')
E('Bookings (Kinetic)', 'kbookings.ff_list', 'Freight forwarding bookings list', { r: '-', k: 'mx:freight&fn:can_read_ff' }, null)
U('Bookings (Kinetic)', 'kbookings.ff_export', 'Export freight forwarding bookings', { r: '-', k: 'mx:freight&fn:can_read_ff' }, 'kbookings.ff_list.view')
U('Bookings (Kinetic)', 'kbookings.ff_new', 'Create a freight forwarding booking', { r: '-', k: 'mxF:freight&fn:can_write_ff' }, 'kbookings.ff_list.view')
E('Bookings (Kinetic)', 'kbookings.quotations', 'Quotations (list, new, send, accept, lost, convert)', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_ff' })
U('Bookings (Kinetic)', 'kbookings.rate_cards', 'Rate cards', { r: '-', k: 'mxF:freight&fn:can_write_ff' }, 'kbookings.ff_list.view')
E('Bookings (Kinetic)', 'kbookings.leads', 'Leads', { r: '-', k: 'mx:nvocc&fn:can_read_nvocc' }, { r: '-', k: 'mxF:nvocc&fn:can_write_nvocc' })

// ───────────────────────── RKS booking page: tabs and the things inside them ─────────────────────────
const RB = 'Booking (RKS)'
const FV = 'mx:freight&fn:can_read_ff&tabV:freight'
E(RB, 'rb.overview', 'Overview tab', { r: FV, k: '-' }, null)
E(RB, 'rb.shipment', 'Shipment details tab (parties, ports, vessel, dates, agent details)', { r: FV, k: '-' }, { r: `mxF:freight&${BW}&tabE:freight`, k: '-' })
U(RB, 'rb.shipment.key_change_request', 'Ask for a change to a key field (party, POL, POD, direction, incoterm, line)', { r: `mxF:freight&${BW}&tabE:freight`, k: '-' }, 'rb.shipment.view')
U(RB, 'rb.shipment.cha', 'Pick the CHA on the booking', { r: `mxF:freight&${BW}&tabE:freight`, k: '-' }, 'rb.shipment.view')
U(RB, 'rb.shipment.add_master', 'Masters: add (needs approval)', { r: `mxF:freight&${BW}&tabE:freight`, k: '-' }, 'rb.shipment.view')
E(RB, 'rb.container', 'Container info tab (containers, container dates)', { r: 'mx:freight&roles:admin,documentation,ops,sales,finance,management&tabV:containers', k: '-' }, { r: `mxF:freight&${BW}&tabE:containers`, k: '-' })
U(RB, 'rb.container.repairs', 'Container repairs (cost, who pays, settled)', { r: `mxF:freight&${BW}&tabE:containers`, k: '-' }, 'rb.container.view') // 3342
U(RB, 'rb.container.remove', 'Remove a container from a booking', { r: 'admin', k: '-' }, 'rb.container.view') // 4018
E(RB, 'rb.rates', 'Rates tab: customer rate lines', { r: 'mx:freight&fn:can_read_ff&sens:rates_customer', k: '-' }, { r: `${BW}&sensE:rates_customer`, k: '-' })
E(RB, 'rb.rates.agent', 'Rates tab: agent sell, buy and rebate', { r: 'sens:rates_agent', k: '-' }, { r: 'sensE:rates_agent', k: '-' })
E(RB, 'rb.rates.profit', 'Rates tab: profit figures', { r: 'sens:rates_profit', k: '-' }, null)
U(RB, 'rb.rates.prefill', 'Prefill a sales invoice from the rates', { r: 'mxF:accounts&roles:admin,finance&tabE:accounts', k: '-' }, 'rb.rates.view')
E(RB, 'rb.costing', 'Costing sheet (review)', { r: 'roles:admin', k: '-' }, { r: 'roles:admin', k: '-' })
E(RB, 'rb.invoicing', 'Invoicing tab (invoices of this booking)', { r: 'mx:accounts&fn:can_read_accounts&tabV:accounts', k: '-' }, { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: '-' })
E(RB, 'rb.invoicing.amounts', 'Invoicing tab: invoice amounts, payment proof and UTR', { r: 'sens:invoicing_amounts', k: '-' }, { r: 'sensE:invoicing_amounts', k: '-' })
// SQL 2760 (Siddharth, 22 Dec): only Sudarshan sir among staff; a new sales invoice starts with Ocean Freight at the agent sell rate
V(RB, 'rb.invoicing.freight_sell', 'Invoicing tab: new sales invoice starts with Ocean Freight at the sell rate (shows the sell rate)', { r: 'admin', k: '-' })
E(RB, 'rb.documents', 'Documents tab (the 13 import / 10 export lists)', { r: 'fn:can_read_ff&tabV:documents', k: '-' }, { r: 'fn:can_write_documents&tabE:documents', k: '-' })
U(RB, 'rb.documents.upload', 'Upload a document file', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.download', 'Open or download a document file', { r: 'fn:can_read_ff&tabV:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.remove', 'Remove a document file (to archive)', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.approve_file', 'Approve a document file (e.g. HBL draft)', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.share_portal', 'Share a document with the customer portal', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.generate', 'Generate a document (HBL draft, CAN, freight certificate, DO and other letters)', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.generate_pdf', 'Download a generated document as PDF', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.generate_word', 'Download a generated document as Word', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.print_identity', 'Print with company address, LUT, terms and bank details', { r: 'sens:print_identity', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.check_bl', 'Read and check a BL file against the booking', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
U(RB, 'rb.documents.issue', 'Issue (finalise) a document with its number', { r: 'fn:can_write_documents&tabE:documents', k: '-' }, 'rb.documents.view')
// SQL 4069 (siddharth, 30 Dec): Sudarshan sir makes freight certificates, and no other document
U(RB, 'rb.documents.freight_cert', 'Make the freight certificate, no other document', { r: 'admin', k: '-' }, 'rb.documents.view')
E(RB, 'rb.comments', 'Comments tab', { r: 'fn:can_read_ff', k: '-' }, { r: 'fn:can_read_ff', k: '-' })
E(RB, 'rb.history', 'History tab (change history of this booking)', { r: 'admin', k: '-' }, null)
E(RB, 'rb.lifecycle', 'Lifecycle (the steps of the booking)', { r: 'fn:can_read_ff&tabV:lifecycle', k: '-' }, { r: 'tabE:lifecycle&fn:can_read_ff', k: '-' })
U(RB, 'rb.lifecycle.untick', 'Untick a lifecycle step', { r: 'tabE:lifecycle&fn:can_read_ff', k: '-' }, 'rb.lifecycle.view')
U(RB, 'rb.lifecycle.skip', 'Skip a lifecycle step', { r: 'tabE:lifecycle&fn:can_read_ff', k: '-' }, 'rb.lifecycle.view')
U(RB, 'rb.lifecycle.step_files', 'Upload files on a lifecycle step', { r: 'tabE:lifecycle&fn:can_read_ff', k: '-' }, 'rb.lifecycle.view')
U(RB, 'rb.lifecycle.container_dates', 'Set container dates on a lifecycle step', { r: 'tabE:lifecycle&fn:can_read_ff', k: '-' }, 'rb.lifecycle.view')
E(RB, 'rb.lifecycle.invoice_steps', 'Lifecycle invoice steps (import 19 to 23, export 16 to 20)', { r: 'sens:lifecycle_invoice_steps', k: '-' }, { r: 'sensE:lifecycle_invoice_steps', k: '-' })
U(RB, 'rb.job_order.send', 'Send the job order mail to the CFS', { r: 'roles:admin,documentation,ops', k: '-' }, 'rb.lifecycle.view')
V(RB, 'rb.job_order.mails', 'Mails sent list', { r: 'roles:admin,documentation,ops', k: '-' })
V(RB, 'rb.at_risk', 'At-risk badge and filter on bookings', { r: 'admin', k: '-' })
U(RB, 'rb.hold', 'Put a booking on hold or resume it', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.request_resume', 'Ask for a held booking to be resumed', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.close', 'Close a booking (request to close)', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.request_edit_closed', 'Ask to edit a closed booking', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.reuse', 'Reuse booking', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.cancel', 'Cancel a booking', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.exceptions', 'Raise and close an exception', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.flags', 'Set booking flags (hazardous, OOG and others)', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.copy', 'Copy a booking', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.overview.view')
U(RB, 'rb.unlock', 'Unlock or lock a closed booking', { r: 'admin', k: '-' }, 'rb.overview.view')
U(RB, 'rb.discount_request', 'Ask for a discount', { r: `${BW}&tabE:freight`, k: '-' }, 'rb.rates.view')
U(RB, 'rb.on_soa_chip', 'See whether a booking is on a statement', { r: 'admin', k: '-' }, 'rb.overview.view')
E(RB, 'rb.vendor_bills', 'Vendor bills panel (buy side)', { r: 'roles:admin,finance,ops&tabV:accounts', k: '-' }, { r: 'fn:can_enter_vendor_bills&tabE:accounts', k: '-' })
U(RB, 'rb.vendor_bills.mark_paid', 'Mark a vendor bill paid', { r: 'roles:admin,finance&tabE:accounts', k: '-' }, 'rb.vendor_bills.view')

// ───────────────────────── Kinetic booking page (NVOCC) ─────────────────────────
const KB = 'Booking (Kinetic NVOCC)'
const NV = 'mx:nvocc&fn:can_read_nvocc'
const NW = 'mxF:nvocc&fn:can_write_nvocc'
E(KB, 'kb.overview', 'Overview tab (with milestones)', { r: '-', k: NV }, { r: '-', k: NW })
E(KB, 'kb.parties', 'Parties tab', { r: '-', k: NV }, { r: '-', k: NW })
E(KB, 'kb.shipment', 'Shipment details (O+D) tab', { r: '-', k: NV }, { r: '-', k: NW })
E(KB, 'kb.product', 'Product info tab (HS lines)', { r: '-', k: NV }, { r: '-', k: NW })
E(KB, 'kb.container', 'Container info tab', { r: '-', k: NV }, { r: '-', k: NW })
E(KB, 'kb.yard', 'Container yard and activities tab', { r: '-', k: NV }, { r: '-', k: NW })
E(KB, 'kb.invoicing', 'Invoicing tab', { r: '-', k: 'mx:accounts&fn:can_read_accounts' }, { r: '-', k: 'mxF:accounts&fn:can_write_accounts' })
E(KB, 'kb.documents', 'Documents tab (document centre, BL)', { r: '-', k: NV }, { r: '-', k: 'mxF:nvocc&fn:can_write_documents' })
U(KB, 'kb.documents.bl_issue', 'Issue and release a BL', { r: '-', k: 'mxF:nvocc&fn:can_write_documents' }, 'kb.documents.view')
U(KB, 'kb.documents.bl_amend', 'Request or approve a BL amendment', { r: '-', k: 'mxF:nvocc&fn:can_write_documents' }, 'kb.documents.view')
U(KB, 'kb.documents.vgm', 'VGM panel', { r: '-', k: 'roles:admin,documentation,ops' }, 'kb.documents.view')
U(KB, 'kb.documents.manifest', 'Manifest panel', { r: '-', k: 'mxF:nvocc&fn:can_write_documents' }, 'kb.documents.view')
U(KB, 'kb.documents.letters', 'Letters panel', { r: '-', k: 'mxF:nvocc&fn:can_write_documents' }, 'kb.documents.view')
U(KB, 'kb.documents.signing', 'Signing panel', { r: '-', k: 'mxF:nvocc&fn:can_write_documents' }, 'kb.documents.view')
U(KB, 'kb.documents.pdf', 'Download a document as PDF', { r: '-', k: NV }, 'kb.documents.view')
U(KB, 'kb.hold', 'Put a booking on hold or resume it', { r: '-', k: NW }, 'kb.overview.view')
U(KB, 'kb.copy', 'Copy a booking', { r: '-', k: NW }, 'kb.overview.view')
U(KB, 'kb.roll_cargo', 'Roll cargo to another vessel', { r: '-', k: NW }, 'kb.overview.view')
U(KB, 'kb.customer_uploads', 'Decide customer uploads', { r: '-', k: NW }, 'kb.overview.view')
V(KB, 'kb.audit', 'Booking history (audit)', { r: '-', k: 'admin' })
E('Booking (Kinetic Freight)', 'kf.overview', 'Overview tab', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_ff' })
E('Booking (Kinetic Freight)', 'kf.container', 'Container info tab', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_ff' })
E('Booking (Kinetic Freight)', 'kf.product', 'Product info tab', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_ff' })
E('Booking (Kinetic Freight)', 'kf.shipment', 'Shipment details (O+D) tab', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_ff' })
E('Booking (Kinetic Freight)', 'kf.agents', 'Agent details tab', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_ff' })
E('Booking (Kinetic Freight)', 'kf.yard', 'Container yard tab', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_ff' })
E('Booking (Kinetic Freight)', 'kf.activities', 'Container activities tab', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_ff' })
E('Booking (Kinetic Freight)', 'kf.rates', 'Rate lines (customer)', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&roles:admin,documentation,ops,sales' })
E('Booking (Kinetic Freight)', 'kf.invoicing', 'Invoicing tab', { r: '-', k: 'mx:accounts&fn:can_read_accounts' }, { r: '-', k: 'mxF:accounts&fn:can_write_accounts' })
E('Booking (Kinetic Freight)', 'kf.documents', 'Documents tab', { r: '-', k: 'mx:freight&fn:can_read_ff' }, { r: '-', k: 'mxF:freight&fn:can_write_documents' })

// ───────────────────────── Invoicing and accounts ─────────────────────────
const AC = 'Accounts / Invoicing'
E(AC, 'acc.invoices', 'Invoices list (all, sales, purchase, debit note, credit note)', { r: 'mx:accounts&fn:can_read_accounts&tabV:accounts', k: 'mx:accounts&fn:can_read_accounts' }, null)
U(AC, 'acc.export', 'Export the invoices list', { r: 'mx:accounts&fn:can_read_accounts&tabV:accounts', k: 'mx:accounts&fn:can_read_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.create', 'Create an invoice', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.edit', 'Edit a draft invoice', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.delete', 'Delete a draft invoice (to the deleted list)', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.restore', 'See deleted invoices and restore one', { r: 'mxF:accounts&roles:admin,finance&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.tax_invoice', 'Turn a proforma into a Tax Invoice (allocate the number)', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.po', 'Customer PO number and document on an invoice', { r: 'admin', k: '-' }, 'acc.invoices.view')
U(AC, 'acc.invoice.pdf', 'Download an invoice PDF', { r: 'mx:accounts&fn:can_read_accounts&tabV:accounts', k: 'mx:accounts&fn:can_read_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.request_release', 'Ask for documents to be released (invoice release)', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.override_release', 'Override the release rule (documents out before payment)', { r: 'admin', k: 'admin' }, 'acc.invoices.view')
U(AC, 'acc.invoice.credit_debit_note', 'Raise a credit or debit note', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.discount_request', 'Ask for a discount on an invoice', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.request_change', 'Ask to change an issued invoice', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
U(AC, 'acc.invoice.publish', 'Publish an invoice to the customer portal', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.invoices.view')
E(AC, 'acc.receipts', 'Payments received (receipts)', { r: 'mx:accounts&fn:can_read_accounts&tabV:accounts', k: 'mx:accounts&fn:can_read_accounts' }, { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' })
U(AC, 'acc.receipts.void', 'Void a receipt', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.receipts.view')
U(AC, 'acc.receipts.mark_paid_request', 'Ask for an invoice to be marked paid', { r: 'mxF:accounts&fn:can_write_accounts&tabE:accounts', k: 'mxF:accounts&fn:can_write_accounts' }, 'acc.receipts.view')
E(AC, 'acc.ageing', 'Receivables ageing page', { r: 'mx:accounts&fn:can_read_accounts&tabV:accounts', k: 'mx:accounts&fn:can_read_accounts' }, null)
U(AC, 'acc.ageing.export', 'Export receivables ageing', { r: 'mx:accounts&fn:can_read_accounts&tabV:accounts', k: 'mx:accounts&fn:can_read_accounts' }, 'acc.ageing.view')
E(AC, 'acc.payables', 'Payables page (purchase bills)', { r: 'mx:accounts&roles:admin,finance&tabV:accounts', k: 'mx:accounts&roles:admin,finance' }, null)
U(AC, 'acc.payables.pay', 'Record a payment on a purchase bill', { r: 'mxF:accounts&roles:admin,finance&tabE:accounts', k: 'mxF:accounts&roles:admin,finance' }, 'acc.payables.view')
U(AC, 'acc.payables.decide', 'Approve or reject a purchase bill variance', { r: 'mxF:accounts&roles:admin,finance&tabE:accounts', k: 'mxF:accounts&roles:admin,finance' }, 'acc.payables.view')
U(AC, 'acc.payables.edit', 'Edit a purchase bill (admin correction)', { r: 'admin', k: 'admin' }, 'acc.payables.view')
E(AC, 'acc.zoho', 'Zoho controls on invoices (send, link, allow before tax)', { r: 'sens:settings_zoho', k: 'mx:accounts&fn:can_read_accounts' }, { r: 'sensE:settings_zoho', k: 'mxF:accounts&fn:can_write_accounts' })
E(AC, 'acc.invoice_amounts', 'Invoice amounts, payment proof and UTR (anywhere)', { r: 'sens:invoicing_amounts', k: 'mx:accounts&fn:can_read_accounts' }, { r: 'sensE:invoicing_amounts', k: 'mxF:accounts&fn:can_write_accounts' })
E(AC, 'acc.fx_rate_k', 'Daily FX rate (Kinetic, in Settings)', { r: '-', k: 'roles:admin,finance,ops' }, { r: '-', k: 'roles:admin,finance,ops' })

// ───────────────────────── Customers and parties ─────────────────────────
const CU = 'Customers / Parties'
E(CU, 'cust.list', 'Customers list', { r: 'mx:customers&fn:can_read_masters&tabV:customers', k: 'mx:customers&fn:can_read_masters' }, null)
U(CU, 'cust.export', 'Export customers', { r: 'mx:customers&fn:can_read_masters&tabV:customers', k: 'mx:customers&fn:can_read_masters' }, 'cust.list.view')
U(CU, 'cust.add', 'Add a new customer (staff need Admin approval)', { r: 'admin', k: '-' }, 'cust.list.view')
E(CU, 'cust.profile', 'Customer profile (general, contacts, commercial terms)', { r: 'mx:customers&fn:can_read_masters&tabV:customers', k: 'mx:customers&fn:can_read_masters' }, { r: 'mxF:customers&fn:can_write_masters&tabE:customers', k: 'mxF:customers&fn:can_write_masters' })
E(CU, 'cust.shipments', 'Customer: Bookings and statement tab', { r: 'mx:customers&fn:can_read_masters&tabV:customers', k: 'mx:customers&fn:can_read_masters' }, null)
E(CU, 'cust.statement', 'Customer statement (view, CSV, PDF)', { r: 'roles:admin,finance&mx:customers', k: 'roles:admin,finance&mx:customers' }, null)
U(CU, 'cust.statement.export', 'Export a customer statement (CSV and PDF)', { r: 'roles:admin,finance&mx:customers', k: 'roles:admin,finance&mx:customers' }, 'cust.statement.view')
E(CU, 'cust.credit_limit', 'Credit limit', { r: 'mx:customers&fn:can_read_masters&tabV:customers', k: 'mx:customers&fn:can_read_masters' }, { r: 'roles:admin,finance&tabE:customers', k: 'roles:admin,finance' })
E(CU, 'cust.sanctions', 'Sanctions check', { r: 'mx:customers&fn:can_read_masters&tabV:customers', k: 'mx:customers&fn:can_read_masters' }, { r: 'roles:admin,documentation&tabE:customers', k: 'roles:admin,documentation' })
E(CU, 'cust.portal', 'Customer portal access tab', { r: 'admin', k: 'admin' }, { r: 'admin', k: 'admin' })
E(CU, 'cust.audit', 'Customer audit log tab', { r: 'admin', k: 'admin' }, null)
E(CU, 'cust.documents', 'Customer documents and compliance tab', { r: 'mx:customers&fn:can_read_masters&tabV:customers', k: 'mx:customers&fn:can_read_masters' }, { r: 'mxF:customers&fn:can_write_masters&tabE:customers', k: 'mxF:customers&fn:can_write_masters' })
E(CU, 'cust.notifications', 'Customer notification settings tab', { r: 'mx:customers&fn:can_read_masters&tabV:customers', k: 'mx:customers&fn:can_read_masters' }, { r: 'mxF:customers&fn:can_write_masters&tabE:customers', k: 'mxF:customers&fn:can_write_masters' })

// ───────────────────────── Agents (RKS agents page, Kinetic agents and agent logins) ─────────────────────────
const AG = 'Agents'
E(AG, 'agents.list', 'Agents list', { r: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales&tabV:rks_agents', k: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales' }, null)
U(AG, 'agents.export', 'Export agents', { r: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales&tabV:rks_agents', k: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales' }, 'agents.list.view')
U(AG, 'agents.add', 'Add a new agent (staff need Admin approval)', { r: 'admin', k: '-' }, 'agents.list.view')
E(AG, 'agents.profile', 'Agent profile (details, contacts, notes)', { r: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales&tabV:rks_agents', k: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales' }, { r: 'mxF:rks_agents&roles:admin,documentation&tabE:rks_agents', k: 'mxF:rks_agents&roles:admin,documentation' })
U(AG, 'agents.contacts', 'Add or change agent contacts', { r: 'mxF:rks_agents&roles:admin,documentation&tabE:rks_agents', k: 'mxF:rks_agents&roles:admin,documentation' }, 'agents.profile.view')
U(AG, 'agents.notes', 'Add agent notes', { r: 'mxF:rks_agents&roles:admin,documentation,ops&tabE:rks_agents', k: 'mxF:rks_agents&roles:admin,documentation,ops' }, 'agents.profile.view')
E(AG, 'agents.documents', 'Agent documents (files)', { r: 'roles:admin,documentation,ops&tabV:rks_agents', k: 'roles:admin,documentation,ops' }, { r: 'fn:can_write_masters&tabE:rks_agents', k: 'fn:can_write_masters' })
E(AG, 'agents.agreement', 'Agent agreement, agreed charges and detention slabs', { r: 'sens:agents_agreement', k: 'roles:admin,documentation,finance,management' }, { r: 'sensE:agents_agreement', k: 'roles:admin' })
U(AG, 'agents.agreement.request_change', 'Ask for an agent charge change', { r: 'sensE:agents_agreement', k: 'roles:admin,documentation' }, 'agents.agreement.view')
E(AG, 'agents.reports', 'Agent Reports tab (bookings of the agent)', { r: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales&tabV:rks_agents', k: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales' }, null)
U(AG, 'agents.reports.export', 'Export the agent bookings', { r: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales&tabV:rks_agents', k: 'mx:rks_agents&roles:admin,documentation,finance,management,ops,sales' }, 'agents.reports.view')
V(AG, 'agents.money_totals', 'Agent money totals', { r: 'sens:rates_profit', k: 'roles:admin,finance' })
V(AG, 'agents.soa_tab', 'Agent SOA tab', { r: 'admin', k: 'admin' })
V(AG, 'agents.invoices', 'Agent invoices', { r: 'mx:accounts&fn:can_read_accounts', k: 'mx:accounts&fn:can_read_accounts' })
E(AG, 'agents.delete', 'Delete an agent', null, { r: 'admin', k: 'admin' }, 'agents.list.view')
E(AG, 'agent_logins.page', 'Agent logins page (portal logins and documents)', { r: '-', k: 'mx:agents' }, { r: '-', k: 'mxF:agents' })

// ───────────────────────── SOA ─────────────────────────
const SO = 'SOA (statements of account)'
E(SO, 'soa.page', 'SOA page (statements, months)', { r: 'admin', k: 'admin' }, null)
U(SO, 'soa.statement.new', 'New statement', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.statement.payments', 'Payments and adjustments on a statement', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.statement.finalise', 'Finalise a statement', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.statement.export_pdf', 'Export a statement as PDF', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.month.import', 'Import a monthly SOA file and save its mapping', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.month.lines', 'Add or change lines on a monthly SOA', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.month.giveback', 'Giveback import, disputes and notes', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.month.purchase_bills', 'Purchase invoices tab', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.month.export', 'Export a monthly SOA (PDF)', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.year.statement', 'Year-end statement (data, record, sign, PDF)', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.settle', 'Agents to settle and nothing-to-settle marks', { r: 'admin', k: 'admin' }, 'soa.page.view')
U(SO, 'soa.no_carry', 'Ask for no carry-forward', { r: 'admin', k: 'admin' }, 'soa.page.view')

// ───────────────────────── Reports ─────────────────────────
const RP = 'Reports'
E(RP, 'rep.bookings', 'Reports: Bookings (by lane, by customer)', { r: 'sens:reports_ops', k: 'mx:reports' }, null)
U(RP, 'rep.bookings.export', 'Export the Bookings reports', { r: 'sens:reports_ops', k: 'mx:reports' }, 'rep.bookings.view')
E(RP, 'rep.shipments', 'Reports: Shipments and containers (by customer, line, agent)', { r: 'sens:reports_ops', k: '-' }, null)
U(RP, 'rep.shipments.export', 'Export Shipments and containers', { r: 'sens:reports_ops', k: '-' }, 'rep.shipments.view')
E(RP, 'rep.gp', 'Reports: Gross profit', { r: 'admin', k: 'mx:reports' }, null)
U(RP, 'rep.gp.export', 'Export gross profit', { r: 'admin', k: 'mx:reports' }, 'rep.gp.view')
E(RP, 'rep.profit_agent', 'Reports: Profit by agent', { r: 'sens:reports_finance', k: '-' }, null)
E(RP, 'rep.receivables', 'Reports: Receivables ageing', { r: 'sens:reports_finance', k: 'mx:reports&roles:admin,finance,management' }, null)
U(RP, 'rep.receivables.export', 'Export receivables ageing', { r: 'sens:reports_finance', k: 'mx:reports&roles:admin,finance,management' }, 'rep.receivables.view')
E(RP, 'rep.overdue', 'Reports: Overdue invoices', { r: 'sens:reports_finance', k: '-' }, null)
E(RP, 'rep.exceptions', 'Reports: Open exceptions', { r: 'sens:reports_finance', k: '-' }, null)
E(RP, 'rep.freedays_k', 'Reports: Free days', { r: '-', k: 'mx:reports' }, null)
E(RP, 'rep.more_k', 'Reports: Payables, M&R, fleet', { r: '-', k: 'mx:reports' }, null)
E(RP, 'rep.kreports', 'Reports: Volume, profit, BL, cut-offs, SOA', { r: '-', k: 'mx:reports' }, null)
U(RP, 'rep.export_k', 'Export a Kinetic report (payables, MNR, CSC, volume and others)', { r: '-', k: 'mx:reports' }, 'rep.more_k.view')

// ───────────────────────── Approvals ─────────────────────────
const AP = 'Approvals'
E(AP, 'appr.page', 'Approvals page (the queue)', { r: 'admin', k: 'mx:approvals' }, null)
U(AP, 'appr.export', 'Export the approvals list', { r: 'admin', k: 'mx:approvals' }, 'appr.page.view')
U(AP, 'appr.requests_page', 'Portal requests page (booking requests, document requests)', { r: '-', k: 'mx:approvals' }, 'appr.page.view')
// One tick per approval type, money included. View = see requests of this type; Use = approve or reject it (nobody decides their own request).
const APPROVAL_TYPES: [string, string, 'both' | 'rks' | 'kinetic'][] = [
  ['invoice_note', 'Credit and debit notes', 'both'], ['booking_change', 'Booking changes', 'both'], ['booking_resume', 'Booking resume', 'both'], ['booking_hold', 'Booking hold', 'rks'],
  ['booking_reuse', 'Booking reuse', 'both'], ['vendor_bill_variance', 'Vendor bill variance', 'both'], ['invoice_release', 'Document release', 'both'],
  ['master_change', 'Master changes', 'both'], ['booking_close', 'Close booking', 'rks'], ['booking_reopen', 'Edit closed booking', 'rks'],
  ['master_addition', 'New master entries', 'rks'], ['invoice_identity', 'Invoice identity (name, tax, bank)', 'both'], ['portal_account', 'Portal logins', 'both'],
  ['invoice', 'Invoices', 'kinetic'], ['mark_as_paid', 'Mark as paid (payments)', 'both'], ['credit_note', 'Invoice changes (credit note)', 'kinetic'],
  ['detention_waiver_early', 'Detention waivers', 'kinetic'], ['dnd_waiver', 'Detention waiver (days)', 'kinetic'], ['do_release', 'Release before payment', 'kinetic'], ['bl_draft_to_real', 'BL for our signature', 'kinetic'], ['agent_charges', 'Agent charges', 'both'], ['soa_no_carry', 'SOA no carry-forward', 'both'], ['soa_reopen', 'SOA reopen', 'both'], ['statement_reopen', 'Agent statement reopen', 'both'],
  ['discount', 'Discounts', 'both'], ['credit_hold', 'Credit hold', 'kinetic'], ['booking_request', 'Booking requests (portal)', 'kinetic'],
  ['document_request', 'Document requests (portal)', 'kinetic'], ['bl_edit', 'BL edits', 'kinetic'], ['amendment_request', 'BL amendments', 'kinetic'],
  ['repair_estimate', 'Repair estimates (MNR)', 'kinetic'], ['booking_field_edit', 'Booking field edits', 'kinetic'], ['ff_field_edit', 'Freight forwarding field edits', 'kinetic'],
  ['party_document', 'Party documents', 'both'], ['identity_change', 'Party name, tax, bank change', 'both'], ['hazardous_cargo', 'Hazardous cargo', 'both'],
  ['sanctions_check', 'Sanctions check', 'both'], ['oog_cargo', 'Out-of-gauge cargo', 'both'], ['blacklist', 'Blacklist', 'both'], ['agent_gate', 'Agent gate', 'both'],
]
for (const [t, label, co] of APPROVAL_TYPES) {
  const v: R = { r: co === 'kinetic' ? '-' : 'admin', k: co === 'rks' ? '-' : 'mx:approvals' }
  const u: R = { r: co === 'kinetic' ? '-' : 'appr&admin', k: co === 'rks' ? '-' : 'mxF:approvals&appr' }
  E(AP, `appr.type.${t}`, `Approval type: ${label}`, v, u)
}

// ───────────────────────── Masters ─────────────────────────
const MA = 'Masters'
const MR = { r: 'admin', k: 'mx:master&fn:can_read_masters' } // RKS staff never see the Control group today (sidebar), so Masters are Admin only at RKS
const MW = { r: 'admin', k: 'mxF:master&fn:can_write_masters' }
const masters: [string, string, boolean][] = [
  ['parties', 'Parties (customers, shippers, consignees)', true], ['agents', 'Agents master', false], ['vendors', 'Vendors', false], ['cfs', 'CFS', false], ['empty_yards', 'Empty yards and vendor groups', false],
  ['lifecycle_steps', 'Lifecycle steps', false], ['lines', 'Shipping lines', false], ['vessels', 'Vessels and voyages', false], ['containers', 'Containers and fleet', true],
  ['empty_depots', 'Empty depots', false], ['invoice_items', 'Invoice items', true], ['hs_codes', 'HS codes', false], ['document_fees', 'Document fees', false],
  ['payment_terms', 'Payment terms', false], ['incoterms', 'Incoterms', false], ['surveyors', 'Surveyors', false], ['chas', 'CHAs', false],
  ['sea_ports', 'Sea ports', false], ['icds', 'ICDs', false], ['air_ports', 'Air ports', false], ['uom', 'Units of measurement', false], ['package_types', 'Package types', false], ['currencies', 'Currencies', false],
]
for (const [id, label, exp] of masters) {
  E(MA, `master.${id}`, label, MR, MW)
  U(MA, `master.${id}.remove`, `${label}: remove or archive an entry`, MW, `master.${id}.view`)
  if (exp) U(MA, `master.${id}.export`, `${label}: export`, MR, `master.${id}.view`)
}
V(MA, 'master.hub', 'Master Data home (the list of masters)', MR)
E(MA, 'master.banks', 'Banks (bank accounts of the company)', { r: MONEYR, k: 'mx:master&roles:admin,finance' }, { r: MONEYR, k: 'mxF:master&roles:admin,finance' })
E(MA, 'master.company', 'Company settings (name, address, logo)', { r: 'admin', k: 'mx:master' }, { r: 'admin', k: 'admin' })
U(MA, 'master.parties.import', 'Import parties and other masters from a file', MW, 'master.parties.view')
U(MA, 'master.parties.merge', 'Merge duplicate parties', MW, 'master.parties.view')
U(MA, 'master.parties.add_branch_person', 'Parties: branches, authorised persons, documents', MW, 'master.parties.view')
U(MA, 'master.parties.zoho_link', 'Link a party to Zoho', { r: 'admin', k: 'mxF:master&fn:can_write_accounts' }, 'master.parties.view')
U(MA, 'master.identity.change', 'Change a filled-in name, GSTIN, PAN, IEC or bank detail directly, without a request', { r: 'admin', k: '-' }, 'master.parties.view')
U(MA, 'master.delete', 'Delete a master entry, or make it inactive when it is used', { r: 'admin', k: '-' }, 'master.parties.view')
U(MA, 'master.parties.identity_change_request', 'Ask to change a party name, tax number or bank', MW, 'master.parties.view')
U(MA, 'master.parties.history', 'Party history tab', { r: 'admin', k: 'admin' }, 'master.parties.view')
U(MA, 'master.cfs.mail', 'CFS mail settings (job order mail address)', { r: 'admin', k: 'admin' }, 'master.cfs.view')

// ───────────────────────── Settings and safety ─────────────────────────
const ST = 'Settings'
E(ST, 'settings.page', 'Settings page', { r: 'mx:settings', k: 'mx:settings' }, null)
E(ST, 'settings.invoice_identity', 'Invoice identity (address, LUT, bank, IFSC, terms)', { r: 'sens:settings_invoice_identity', k: 'sens:settings_invoice_identity' }, { r: 'sensE:settings_invoice_identity', k: 'sensE:settings_invoice_identity' })
E(ST, 'settings.zoho', 'Zoho connection (client ID, secret, grant code)', { r: 'sens:settings_zoho', k: 'sens:settings_zoho' }, { r: 'sensE:settings_zoho', k: 'sensE:settings_zoho' })
E(ST, 'settings.option_lists', 'Option lists (dropdown values)', { r: '-', k: 'admin' }, { r: '-', k: 'admin' })
E(ST, 'settings.security_policy', 'Security policy', { r: '-', k: 'admin' }, { r: '-', k: 'admin' })
E(ST, 'settings.workspace', 'Workspace settings', { r: '-', k: 'admin' }, { r: '-', k: 'admin' })
E(ST, 'settings.safety_readiness', 'Bin and year close: Readiness', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E(ST, 'settings.safety_bin', 'Bin and year close: Bin (list, restore, purge)', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E(ST, 'settings.safety_close', 'Bin and year close: Year close and reopen', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E(ST, 'settings.safety_export', 'Bin and year close: Monthly export', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E(ST, 'settings.safety_email', 'Bin and year close: Emails', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E(ST, 'settings.restricted_lanes', 'Restricted lanes', { r: 'admin', k: 'admin' }, { r: 'admin', k: 'admin' })
E(ST, 'settings.maintenance', 'Maintenance mode', { r: 'admin', k: 'admin' }, { r: 'admin', k: 'admin' })
E(ST, 'settings.export_log', 'Export log (who exported what)', { r: 'admin', k: 'admin' }, null)
E(ST, 'settings.error_log', 'Error log', { r: 'admin', k: 'admin' }, null)

// ───────────────────────── HR (Kinetic) ─────────────────────────
const HR = 'HR'
E(HR, 'hr.employees', 'HR: Employees', { r: '-', k: 'mx:hr&fn:can_read_hr' }, { r: '-', k: 'mxF:hr&fn:can_write_hr' })
U(HR, 'hr.employees.export', 'Export employees', { r: '-', k: 'mx:hr&fn:can_read_hr' }, 'hr.employees.view')
E(HR, 'hr.profile', 'Employee profile and documents', { r: '-', k: 'mx:hr&fn:can_read_hr' }, { r: '-', k: 'mxF:hr&fn:can_write_hr' })
E(HR, 'hr.compensation', 'Employee compensation', { r: '-', k: 'mx:hr&roles:admin,hr' }, { r: '-', k: 'mxF:hr&fn:can_write_hr' })
E(HR, 'hr.leave', 'Leave requests and balances', { r: '-', k: 'mx:hr&fn:can_read_hr' }, { r: '-', k: 'mxF:hr&fn:can_write_hr' })
U(HR, 'hr.leave.export', 'Export leave requests', { r: '-', k: 'mx:hr&fn:can_read_hr' }, 'hr.leave.view')
E(HR, 'hr.holidays', 'Holiday calendar', { r: '-', k: 'mx:hr&fn:can_read_hr' }, { r: '-', k: 'mxF:hr&fn:can_write_hr' })
E(HR, 'hr.payroll', 'Payroll', { r: '-', k: 'mx:hr&roles:admin,hr' }, { r: '-', k: 'mxF:hr&fn:can_write_hr' })
U(HR, 'hr.payroll.export', 'Export payroll', { r: '-', k: 'mx:hr&roles:admin,hr' }, 'hr.payroll.view')
E(HR, 'hr.audit', 'Employee audit log tab', { r: '-', k: 'admin' }, null)

// ───────────────────────── MNR (Kinetic) ─────────────────────────
const MN = 'M&R (repairs)' // 18 Dec: M&R is repairs; MNR is box tracking
E(MN, 'mnr.fleet', 'M&R: Fleet', { r: '-', k: 'mx:mnr&fn:can_read_mnr' }, { r: '-', k: 'mxF:mnr&fn:can_write_mnr' })
E(MN, 'mnr.jobs', 'M&R: Repair jobs', { r: '-', k: 'mx:mnr&fn:can_read_mnr' }, { r: '-', k: 'mxF:mnr&fn:can_write_mnr' })
U(MN, 'mnr.jobs.photos', 'Upload gate-in and damage photos', { r: '-', k: 'mxF:mnr&fn:can_write_mnr' }, 'mnr.jobs.view')
U(MN, 'mnr.jobs.estimate', 'Raise a repair estimate for approval', { r: '-', k: 'mxF:mnr&fn:can_write_mnr' }, 'mnr.jobs.view')
E(MN, 'mnr.alerts', 'M&R: Alerts (CSC expiry, idle containers)', { r: '-', k: 'mx:mnr&fn:can_read_mnr' }, { r: '-', k: 'mxF:mnr&fn:can_write_mnr' })
E(MN, 'mnr.cost', 'M&R: Repair cost sheet', { r: '-', k: 'mx:mnr&fn:can_read_mnr' }, null)
E(MN, 'mnr.position', 'Container position report', { r: '-', k: 'mx:mnr&fn:can_read_mnr' }, null)
U(MN, 'mnr.export', 'Export an M&R list or report', { r: '-', k: 'mx:mnr&fn:can_read_mnr' }, 'mnr.fleet.view')

// ───────────────────────── Everywhere ─────────────────────────
// ───────────────────────── Finance (RKS, 12 Dec, SQL 0940): one View and one Use box per Finance page and report. Today: Admin only; all start unticked. ─────────────────────────
E('Finance', 'fin.home', 'Home: owner dashboard (month\'s GP, overdue, payables due, GP per TEU), profit trend, overdue by customer', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.unmatched_bills', 'Home: Bills not yet matched in Zoho list', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.overview', 'Overview: profit and loss, profit by month', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.booking_profit', 'Booking profit: estimated and actual GP per booking and per month', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.sales', 'Sales: by customer, service and lane, billed on proforma', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.receivables', 'Receivables: open invoices and ageing', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.payables', 'Payables: open vendor bills by vendor', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.purchases', 'Purchases and expenses: vendor bills per month, other expenses', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.agents', 'Agents: agent profit and rebate, rebate by booking', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.taxes', 'Taxes (GST, TDS from Zoho)', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.office', 'Office expenses: monthly bills, TDS to deposit and yearly renewals', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.drill', 'Click a figure to open the bookings behind it and one booking\'s money (invoices, bills, profit)', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.gp_per_teu', 'Report: GP per TEU', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.fx_gain_loss', 'Report: Exchange gain/loss', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.leakage', 'Report: Leakage', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.cash_forecast', 'Report: Cash forecast', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.tds', 'Report: TDS', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.unbilled_jobs', 'Report: Unbilled jobs', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.margin_alerts', 'Report: Margin alerts', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.cash_collections', 'Report: Cash and collections (overdue invoices)', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.agent_scorecard', 'Report: Agent scorecard', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })
E('Finance', 'fin.rep.customer_profit', 'Report: Customer profitability', { r: 'admin', k: '-' }, { r: 'admin', k: '-' })

const EV = 'Everywhere'
V(EV, 'search.global', 'Global search (bookings, parties, containers)', { r: 'any', k: 'any' })
E(EV, 'comments.record', 'Comments on records (add, mention)', { r: 'any', k: 'any' }, { r: 'any', k: 'any' })
V(EV, 'notifications.bell', 'Notification bell and alerts', { r: 'any', k: 'any' })

// ───────────────────────── Fedrex (CFS): the cfs.* group. Same rows as migration 0400; presets are in cfs_access_presets (Operations, Documentation, Accounts, Management). ─────────────────────────
const FX: [string, string, string][] = [
  ['cfs.home.view', 'Home', 'Home page: see'],
  ['cfs.jo.view', 'Job orders', 'Job orders: see'], ['cfs.jo.use', 'Job orders', 'Job orders: create and edit'], ['cfs.jo.change_type.use', 'Job orders', 'Change a job order type (with reason)'],
  ['cfs.jo.mail.use', 'Job orders', 'Send the job order to the CFS'], ['cfs.jo.hold.use', 'Job orders', 'Put a job order on hold or release it'], ['cfs.dsr.view', 'Job orders', 'DSR page: see'],
  ['cfs.pipeline.view', 'Ops', 'Pipeline (pending): see'], ['cfs.port.view', 'Ops', 'Port pendency: see'], ['cfs.port.use', 'Ops', 'Port pendency: record port-in date'],
  ['cfs.incfs.view', 'Ops', 'In CFS: see'], ['cfs.incfs.use', 'Ops', 'In CFS: record CFS IN date'], ['cfs.docs.view', 'Ops', 'Delivery documents: see'], ['cfs.docs.use', 'Ops', 'Delivery documents: tick'],
  ['cfs.customs.view', 'Ops', 'Customs status: see'], ['cfs.customs.use', 'Ops', 'Customs status: tick examination and scanning'],
  ['cfs.noc.view', 'Delivery', 'NOC for gate pass: see'], ['cfs.noc.use', 'Delivery', 'NOC for gate pass: create and edit'],
  ['cfs.out.view', 'Delivery', 'CFS OUT: see'], ['cfs.out.use', 'Delivery', 'CFS OUT: record'], ['cfs.out.override.use', 'Delivery', 'CFS OUT: override missing steps with a reason'],
  ['cfs.reports.view', 'Reports', 'Reports: see'], ['cfs.reports.use', 'Reports', 'Reports: export to Excel and PDF'], ['cfs.reports.revenue.view', 'Reports', 'Customer reports: revenue columns'], ['cfs.unbilled.view', 'Reports', 'Unbilled cargo list'],
  ['cfs.masters.view', 'Setup', 'Masters: see'], ['cfs.masters.use', 'Setup', 'Masters: add from a job order or an invoice, edit customers, vendors and lists'], ['cfs.tariffs.view', 'Setup', 'Tariffs: see (money)'], ['cfs.tariffs.use', 'Setup', 'Tariffs: create versions and edit (money)'],
  ['cfs.invoices.view', 'Billing', 'Sales invoices: see (money)'], ['cfs.invoices.use', 'Billing', 'Sales invoices: create, edit, final (money)'], ['cfs.bills.view', 'Billing', 'Purchase bills: see (money)'], ['cfs.bills.use', 'Billing', 'Purchase bills: enter (money)'],
  ['cfs.notes.view', 'Billing', 'Credit and debit notes: see (money)'], ['cfs.notes.use', 'Billing', 'Credit and debit notes: raise (money)'], ['cfs.finance.view', 'Billing', 'Finance page: see (money)'],
  ['cfs.office.view', 'Billing', 'Office expenses: monthly bills, TDS to deposit and yearly renewals: see (money)'], ['cfs.office.use', 'Billing', 'Office expenses: add, change, upload the bill, remove, renew (money)'],
  ['cfs.nodues.view', 'Billing', 'No-dues certificates: see'], ['cfs.nodues.use', 'Billing', 'No-dues certificates: mark asked or received, upload the certificate'],
  ['cfs.margin.view', 'Billing', 'Margin per container (Admin)'],
  ['cfs.approvals.view', 'Setup', 'Approvals: see'], ['cfs.approvals.use', 'Setup', 'Approvals: decide'], ['cfs.bank.view', 'Setup', 'Bank (view only, money)'], ['cfs.bank.use', 'Setup', 'Bank: approve match suggestions (money)'],
  ['cfs.zoho.view', 'Setup', 'Zoho connection: see'], ['cfs.zoho.use', 'Setup', 'Zoho connection: change (Admin)'], ['cfs.settings.view', 'Setup', 'Company settings: see'], ['cfs.settings.use', 'Setup', 'Company settings: change'], ['cfs.readiness.view', 'Setup', 'Go-live readiness: see'],
]
for (const [key, page, label] of FX) {
  const use = key.endsWith('.use')
  out.push({ key, company: 'fedrex', page: `Fedrex: ${page}`, label, kind: use ? 'use' : 'view', requires: key === 'cfs.office.view' || key === 'cfs.nodues.view' ? 'cfs.finance.view' : key === 'cfs.masters.use' ? 'cfs.jo.view' : use ? (FX.some(([k]) => k === key.replace(/\.use$/, '.view')) ? key.replace(/\.use$/, '.view') : key.startsWith('cfs.out') ? 'cfs.out.view' : 'cfs.jo.view') : null, rks: '-', kin: '-', sort: sort++ })
}

/** Every key, in the order a person reads them. */
export const CATALOGUE: CatalogueKey[] = out
export const CATALOGUE_KEYS = new Set(out.map((k) => k.key))
