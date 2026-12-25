/**
 * Kinetic NVOCC domain types and pure helpers (P1). Adapted from Siddharth's pack (code/kinetic-domain.ts).
 * Mirrors supabase/migrations 1000-1049 so the screens and the database use the same names.
 * The database stays the judge: these helpers only grey out buttons and show previews.
 * Tested by tests/kinetic/run.mjs.
 */

// ---------------------------------------------------------------------------
// Tenants and settings
// ---------------------------------------------------------------------------
export const KINETIC_TENANT_ID = '346b813c-572d-487a-ba55-e800f04753fd';
export const RKS_TENANT_ID = '1aca8f16-a17c-4a99-96a9-a67302d0a430';

/** Rows of kl_settings, as settled by Siddharth on 11 Dec 2026 (see docs/decisions_and_data.md). */
export interface KlSettings {
  kinetic_rules: boolean;
  commission_basis: 'per_agreement';              // 1: basis and scope live on each agency agreement
  import_dnd_start: 'discharge';                  // 2: import clock starts at discharge
  import_slabs_from: 'standard_free_days';        // 2: import slabs count on the tariff's standard free days
  hbl_issuer: 'mumbai_only';                      // 3: agents request changes, approved as a new version
  // 4: empty repositioning is not a booking; empty moves are depot moves (no setting)
  house_igm_filer: 'surveyor';                    // 5: the surveyor files; the ERP builds the file
  quotes_in_erp: false;                           // 6: quotes stay outside the ERP for now
  credit_limits: false;                           // 7: none
  fx_mode: 'per_invoice';                         // 8: default, not answered
  hbl_equals_booking_no: false;                   // 9: HBL keeps its own KLMTD series
  csc_missing_blocks: boolean;                    // false until CSC dates are loaded
}

// ---------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------
export const DOC_PREFIXES = ['KLNVO', 'KLMTD', 'KLF', 'KLPF', 'KLINV', 'KLCN', 'KLDN'] as const;  // KLMTD = house BL (own series)
export type DocPrefix = (typeof DOC_PREFIXES)[number];

/** Financial year code: Apr 2026 to Mar 2027 = '2627'. Same rule as the live fy_code(). */
export function fyCode(d: Date = new Date()): string {
  const y = d.getFullYear() % 100;
  const start = d.getMonth() >= 3 ? y : (y + 99) % 100;
  return String(start).padStart(2, '0') + String((start + 1) % 100).padStart(2, '0');
}
export function docNo(prefix: DocPrefix, fy: string, n: number): string {
  return prefix + fy + String(n).padStart(6, '0');
}
export const DOC_NO_RE = /^(KLNVO|KLMTD|KLF|KLPF|KLINV|KLCN|KLDN)(\d{4})(\d{6})$/;
/** CRO reference: booking no + size group, e.g. KLNVO2627000001_CRO_2X20 */
export function croRef(bookingNo: string, qty: number, size: '20' | '40' | '45'): string {
  return `${bookingNo}_CRO_${qty}X${size}`;
}

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------
export const FLEET_STATUSES = [
  'available', 'empty_out', 'full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out',
  'empty_returned', 'damaged', 'off_hire', 'total_loss', 'hold', 'leased_out',
] as const;
export type FleetStatus = (typeof FLEET_STATUSES)[number];

export const FLEET_STATUS_LABEL: Record<FleetStatus, string> = {
  available: 'Available', empty_out: 'Empty out', full_in: 'Full in', on_vessel: 'On vessel',
  in_transshipment: 'In transshipment', discharged: 'Discharged', full_out: 'Full out',
  empty_returned: 'Empty returned, awaiting survey', damaged: 'Damaged / under repair', off_hire: 'Off-hire',
  total_loss: 'Total loss / sold', hold: 'Hold', leased_out: 'Leased out',
};

/** Tiles on K08 Fleet and the agent portal P03. Same as SQL kl_fleet_group(). */
export type FleetGroup = 'Available' | 'Out with customer' | 'Laden at port' | 'On water' | 'M&R' | 'On hold' | 'Leased out' | 'Out of fleet';
/** Change 9 (19 Dec): the group's value stays 'On water' (matches SQL kl_fleet_group); screens show it as "On board". */
export const fleetGroupLabel = (g: string): string => (g === 'On water' ? 'On board' : g);
export function fleetGroup(s: FleetStatus | null): FleetGroup | 'Unknown' {
  switch (s) {
    case 'available': return 'Available';
    case 'empty_out': case 'full_out': return 'Out with customer';
    case 'full_in': case 'discharged': return 'Laden at port';
    case 'on_vessel': case 'in_transshipment': return 'On water';
    case 'empty_returned': case 'damaged': return 'M&R';
    case 'hold': return 'On hold';
    case 'leased_out': return 'Leased out';
    case 'off_hire': case 'total_loss': return 'Out of fleet';
    default: return 'Unknown';
  }
}

export const CONTAINER_EVENTS = [
  'on_hire', 'gate_out_depot', 'cancel_pickup', 'gate_in_port', 'load', 'ts_discharge', 'ts_load', 'discharge',
  'gate_out_port', 'gate_in_depot', 'survey_sound', 'survey_damaged', 'repair_passed', 'lease_out', 'lease_return',
  'off_hire', 'total_loss', 'hold', 'release_hold', 'repo_out', 'repo_in',
] as const;
export type ContainerEvent = (typeof CONTAINER_EVENTS)[number];

export interface Transition { from: FleetStatus | 'new' | '*'; event: ContainerEvent; to: FleetStatus | null; adminOnly: boolean; needsBooking: boolean; label: string; }

/** Same rows as container_status_transitions (002). The database is the judge; this is for the UI to grey out buttons. */
export const TRANSITIONS: Transition[] = [
  { from: 'new', event: 'on_hire', to: 'available', adminOnly: true, needsBooking: false, label: 'On-hire (box joins the fleet)' },
  { from: 'available', event: 'gate_out_depot', to: 'empty_out', adminOnly: false, needsBooking: true, label: 'Empty picked up from depot' },
  { from: 'empty_out', event: 'cancel_pickup', to: 'empty_returned', adminOnly: false, needsBooking: false, label: 'Pickup cancelled, empty back' },
  { from: 'empty_out', event: 'gate_in_port', to: 'full_in', adminOnly: false, needsBooking: true, label: 'Full gated in at port' },
  { from: 'full_in', event: 'load', to: 'on_vessel', adminOnly: false, needsBooking: true, label: 'Loaded on vessel' },
  { from: 'on_vessel', event: 'ts_discharge', to: 'in_transshipment', adminOnly: false, needsBooking: true, label: 'Discharged at transshipment port' },
  { from: 'in_transshipment', event: 'ts_load', to: 'on_vessel', adminOnly: false, needsBooking: true, label: 'Loaded on connecting vessel' },
  { from: 'on_vessel', event: 'discharge', to: 'discharged', adminOnly: false, needsBooking: true, label: 'Discharged at POD' },
  { from: 'discharged', event: 'gate_out_port', to: 'full_out', adminOnly: false, needsBooking: true, label: 'Full delivered to consignee' },
  { from: 'full_out', event: 'gate_in_depot', to: 'empty_returned', adminOnly: false, needsBooking: false, label: 'Empty returned to depot' },
  { from: 'discharged', event: 'gate_in_depot', to: 'empty_returned', adminOnly: false, needsBooking: false, label: 'Empty repositioned box into depot' },
  { from: 'empty_returned', event: 'survey_sound', to: 'available', adminOnly: false, needsBooking: false, label: 'Survey: sound' },
  { from: 'empty_returned', event: 'survey_damaged', to: 'damaged', adminOnly: false, needsBooking: false, label: 'Survey: damaged, to M&R' },
  { from: 'damaged', event: 'repair_passed', to: 'available', adminOnly: false, needsBooking: false, label: 'Repair passed' },
  { from: 'available', event: 'lease_out', to: 'leased_out', adminOnly: true, needsBooking: false, label: 'Leased out' },
  { from: 'leased_out', event: 'lease_return', to: 'empty_returned', adminOnly: true, needsBooking: false, label: 'Lease return' },
  { from: 'available', event: 'off_hire', to: 'off_hire', adminOnly: true, needsBooking: false, label: 'Off-hire' },
  { from: 'damaged', event: 'off_hire', to: 'off_hire', adminOnly: true, needsBooking: false, label: 'Off-hire' },
  { from: 'empty_returned', event: 'off_hire', to: 'off_hire', adminOnly: true, needsBooking: false, label: 'Off-hire' },
  { from: '*', event: 'total_loss', to: 'total_loss', adminOnly: true, needsBooking: false, label: 'Total loss' },
  { from: '*', event: 'hold', to: 'hold', adminOnly: true, needsBooking: false, label: 'Put on hold (customs, legal or claim)' },
  { from: 'hold', event: 'release_hold', to: null, adminOnly: true, needsBooking: false, label: 'Release hold' },
  // P10 (1011): empty repositioning, recorded only from Box balance and leasing (K11)
  { from: 'available', event: 'repo_out', to: 'on_vessel', adminOnly: true, needsBooking: false, label: 'Empty repositioning: sailed' },
  { from: 'on_vessel', event: 'repo_in', to: 'available', adminOnly: true, needsBooking: false, label: 'Empty repositioning: arrived' },
];
/** Moves recorded only from K11 (a lease or an empty move), never from the free depot-move form. */
export const K11_ONLY_EVENTS: ContainerEvent[] = ['lease_out', 'lease_return', 'repo_out', 'repo_in'];

/** Events the UI may offer for a box. Exact match wins over '*', as in the SQL trigger. */
export function allowedEvents(current: FleetStatus | null, isAdmin: boolean): Transition[] {
  const from = current ?? 'new';
  const exact = TRANSITIONS.filter(t => t.from === from);
  // '*' rows never apply to a box already in that status, to a written-off box or to a box not yet on hire (same as the SQL trigger)
  const any = TRANSITIONS.filter(t => t.from === '*' && !exact.some(e => e.event === t.event)
    && t.to !== from && from !== 'total_loss' && from !== 'new');
  return [...exact, ...any].filter(t => isAdmin || !t.adminOnly);
}

/** ISO 6346 check digit. Same as the live iso6346_valid(). */
export function iso6346Valid(raw: string): boolean {
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z]{4}[0-9]{7}$/.test(s)) return false;
  const v = [10, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 34, 35, 36, 37, 38];
  let total = 0;
  for (let i = 0; i < 10; i++) {
    const ch = s[i];
    const val = /[A-Z]/.test(ch) ? v[ch.charCodeAt(0) - 65] : Number(ch);
    total += val * 2 ** i;
  }
  return (total % 11) % 10 === Number(s[10]);
}
export function normaliseContainerNo(raw: string): string { return raw.toUpperCase().replace(/[^A-Z0-9]/g, ''); }
/** Display form used on the mockups: KLNU 200136 1 */
export function displayContainerNo(no: string): string { const s = normaliseContainerNo(no); return `${s.slice(0, 4)} ${s.slice(4, 10)} ${s.slice(10)}`; }

/** '20 FT' + 'GP' -> '20GP'. Live type HD is mapped to GP (330 boxes); REF -> RF. Same as kl_size_group(). */
export function sizeGroup(size: string | null, type: string | null): string {
  const n = (size ?? '').match(/\d+/)?.[0] ?? '';
  const t = (type ?? '').toUpperCase();
  return n + (t === 'REF' ? 'RF' : t === 'HD' || t === '' ? 'GP' : t);
}
export type EquipmentClass = 'standard' | 'special';
export function equipmentClass(type: string | null): EquipmentClass {
  return ['REF', 'RF', 'RH', 'OT', 'FR', 'FL', 'PL', 'TK'].includes((type ?? '').toUpperCase()) ? 'special' : 'standard';
}

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------
export type Direction = 'Export' | 'Import';
export type BookingType = 'cargo';  // decision 4: no empty repositioning booking; empty moves are depot moves
export const BOOKING_STATUSES = ['Booked', 'CRO issued', 'Empty out', 'Gated in', 'BL approved', 'Sailed', 'BL released',
  'Arrived', 'Delivered', 'Empty returned', 'Closed', 'Hold', 'Cancelled'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export type CargoClass = 'General' | 'Hazardous' | 'Reefer' | 'OOG';

// ---------------------------------------------------------------------------
// Detention (mirror of kl_box_clock / kl_dnd_amount, for previews; the DB is the source of truth)
// ---------------------------------------------------------------------------
export interface DndSlab { fromDay: number; toDay: number | null; rate20: number; rate40: number; }
export interface DndTariff { direction: Direction; equipmentClass: EquipmentClass; freeDays: number; currency: string; slabs: DndSlab[]; }

/** Default printed on the CRO today (seeded by 004). Slab days count after the slab base (see slabBaseDays). */
export const DEFAULT_TARIFFS: Record<EquipmentClass, Omit<DndTariff, 'direction'>> = {
  standard: { equipmentClass: 'standard', freeDays: 7, currency: 'USD', slabs: [
    { fromDay: 1, toDay: 7, rate20: 30, rate40: 60 }, { fromDay: 8, toDay: 14, rate20: 40, rate40: 80 },
    { fromDay: 15, toDay: 21, rate20: 60, rate40: 120 }, { fromDay: 22, toDay: 28, rate20: 75, rate40: 150 },
    { fromDay: 29, toDay: null, rate20: 90, rate40: 180 }] },
  special: { equipmentClass: 'special', freeDays: 5, currency: 'USD', slabs: [
    { fromDay: 1, toDay: 7, rate20: 75, rate40: 150 }, { fromDay: 8, toDay: 14, rate20: 100, rate40: 200 },
    { fromDay: 15, toDay: 21, rate20: 125, rate40: 250 }, { fromDay: 22, toDay: 28, rate20: 150, rate40: 300 },
    { fromDay: 29, toDay: null, rate20: 200, rate40: 400 }] },
};

const DAY = 86_400_000;
/** Whole calendar days between two YYYY-MM-DD dates, start day counted. */
export function daysInclusive(startIso: string, endIso: string): number {
  return Math.round((Date.parse(endIso) - Date.parse(startIso)) / DAY) + 1;
}
export function addDays(iso: string, n: number): string { return new Date(Date.parse(iso) + n * DAY).toISOString().slice(0, 10); }

export interface BoxClock { daysUsed: number; freeDays: number; freeLeft: number; chargeableDays: number; firstChargeDate: string; }
export function boxClock(startIso: string, endIso: string, freeDays: number): BoxClock {
  const used = Math.max(0, daysInclusive(startIso, endIso));
  return { daysUsed: used, freeDays, freeLeft: Math.max(freeDays - used, 0), chargeableDays: Math.max(used - freeDays, 0), firstChargeDate: addDays(startIso, freeDays) };
}
/**
 * Days counted before slab day 1 (decision 2). Export: the box's free days. Import: the tariff's standard
 * free days, so a customer's extra free days do not restart the slabs. Same as kl_box_clock.slab_base_days.
 */
export function slabBaseDays(direction: Direction, tariffFreeDays: number, boxFreeDays: number): number {
  return direction === 'Import' ? Math.min(boxFreeDays, tariffFreeDays) : boxFreeDays;
}
/**
 * Amount for calendar days [fromIso, toIso] of one box, skipping free days. `freeDays` defaults to the
 * tariff's; pass a customer override and the direction to apply the import slab rule.
 */
export function dndAmount(t: Omit<DndTariff, 'direction'>, size: '20' | '40', clockStartIso: string, fromIso: string, toIso: string,
                          freeDays: number = t.freeDays, direction: Direction = 'Export'): number {
  const base = slabBaseDays(direction, t.freeDays, freeDays);
  let total = 0;
  for (let d = fromIso < clockStartIso ? clockStartIso : fromIso; d <= toIso; d = addDays(d, 1)) {
    const day = daysInclusive(clockStartIso, d);
    const n = day - base;
    if (day <= freeDays || n < 1) continue;
    const s = t.slabs.find(x => x.fromDay <= n && (x.toDay === null || x.toDay >= n));
    total += s ? (size === '40' ? s.rate40 : s.rate20) : 0;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Access (K20). Only Admin and Staff exist; Ops, Docs, Accts, MNR and Sales are tick PRESETS on Users & Roles.
// Money that must stay Admin only is never a tick (database: kl_money_key in 1001).
// ---------------------------------------------------------------------------
export type KlPreset = 'Ops' | 'Docs' | 'Accts' | 'MNR' | 'Sales'
/** The ticks each preset puts on a person. The Admin still sees and can change every box after applying one. */
export const KL_PRESETS: Record<KlPreset, readonly string[]> = {
  Ops: ['kbookings.nvocc_list.view', 'kbookings.nvocc_new.use', 'kb.overview.view', 'kb.shipment.view', 'kb.shipment.use', 'kb.container.view', 'kb.container.use',
    'kl.fleet.view', 'kl.equipment.use', 'kl.dnd.view', 'tracker.page.view', 'bookings.list.view', 'rb.overview.view', 'rb.shipment.view', 'rb.shipment.use',
    'rb.container.view', 'rb.container.use', 'rb.lifecycle.view', 'rb.lifecycle.use', 'dsr.export.view', 'dsr.import.view', 'detention.page.view'],
  Docs: ['kbookings.nvocc_list.view', 'kb.overview.view', 'kb.documents.view', 'kb.documents.use', 'kl.equipment.use', 'kl.bl_manifest.view', 'kl.do_desk.use', 'kl.portal_requests.use',
    'bookings.list.view', 'rb.overview.view', 'rb.documents.view', 'rb.documents.use', 'tracker.page.view'],
  Accts: ['kbookings.nvocc_list.view', 'kb.overview.view', 'kb.invoicing.view', 'kb.invoicing.use', 'kl.amounts.view', 'kl.dnd.view', 'acc.invoices.view',
    'rb.invoicing.view', 'rb.invoicing.use', 'bookings.list.view', 'rb.overview.view'],
  MNR: ['mnr.jobs.view', 'mnr.jobs.use', 'mnr.fleet.view', 'mnr.alerts.view', 'kl.fleet.view', 'kl.equipment.use', 'kl.dnd.view'],
  Sales: ['kbookings.nvocc_list.view', 'kb.overview.view', 'bookings.list.view', 'rb.overview.view', 'tracker.page.view', 'cust.list.view', 'cust.profile.view', 'cust.shipments.view'],
}

export const KL_PRESET_NAMES: readonly KlPreset[] = ['Ops', 'Docs', 'Accts', 'MNR', 'Sales']
/** K20 "What each role can see" (spec section 5). Admin always has every row and it cannot be unticked; a row with no preset is Admin only.
    kinetic marks the rows Kinetic added to the RKS matrix. */
export const KL_ROLE_MATRIX: readonly { area: string; kinetic: boolean; presets: readonly KlPreset[] }[] = [
  { area: 'NVOCC bookings and freight jobs (no money)', kinetic: false, presets: ['Ops', 'Docs', 'Accts', 'Sales'] },
  { area: 'Rates: sell, buy, rebate', kinetic: false, presets: [] },
  { area: 'Profit', kinetic: false, presets: [] },
  { area: 'SOA and agent settlement', kinetic: false, presets: [] },
  { area: 'Agency agreements and commission', kinetic: true, presets: [] },
  { area: 'D&D and M&R amounts', kinetic: true, presets: ['Accts'] },
  { area: 'Invoices: raise and see amounts', kinetic: false, presets: ['Accts'] },
  { area: 'Equipment, empty box moves, M&R work', kinetic: true, presets: ['Ops', 'Docs', 'MNR'] },
  { area: 'Approve M&R estimates, D&D waivers', kinetic: true, presets: [] },
  { area: 'Release BL or DO before payment', kinetic: true, presets: [] },
  { area: 'Master data: change', kinetic: false, presets: [] },
  { area: 'Approvals: decide', kinetic: false, presets: [] },
  { area: 'Users and roles', kinetic: false, presets: [] },
]

/** Fields the API must never send to a non-Admin, whatever the screen shows. */
export const ADMIN_ONLY_FIELDS = ['sell', 'buy', 'rebate', 'profit', 'margin', 'commission', 'agent_share_pct', 'per_diem',
  'quoted_sell', 'sell_amount', 'buy_amount', 'soa_net', 'lease_rate', 'days_of_credit', 'sales_owner_id', 'exchange_rate'] as const
/** A staff member with the kl.amounts.view tick may also see these; nobody else but Admin. */
export const AMOUNT_FIELDS = ['invoice_total', 'tax_total', 'dnd_amount', 'mnr_estimate_total', 'labour_amount', 'material_amount', 'amount', 'total'] as const

export interface MoneySight { seesProfit: boolean; seesAmounts: boolean }
/** Strip money from any object before it is shown or exported (belt and braces; RLS and the masked reads are the real lock). */
export function stripMoney<T extends Record<string, unknown>>(row: T, sight: MoneySight): Partial<T> {
  if (sight.seesProfit) return row
  const blocked = new Set<string>([...ADMIN_ONLY_FIELDS, ...(sight.seesAmounts ? [] : AMOUNT_FIELDS)])
  return Object.fromEntries(Object.entries(row).filter(([k]) => !blocked.has(k))) as Partial<T>
}

// ---------------------------------------------------------------------------
// Approvals and portal requests
// ---------------------------------------------------------------------------
export const APPROVAL_TYPES = [
  // live today
  'booking_change', 'master_addition', 'master_change', 'party_document',
  // new for Kinetic
  'hazardous_booking', 'release_before_payment', 'mnr_estimate', 'dnd_waiver', 'dnd_override', 'agent_hbl_change',
  'portal_si', 'portal_vgm', 'portal_bl_approve', 'portal_bl_change', 'portal_waiver', 'portal_do_request', 'portal_payment_proof',
  'portal_gate_event', 'portal_survey', 'portal_soa_dispute', 'portal_soa_confirm', 'portal_hbl_change',
] as const;
export type ApprovalType = (typeof APPROVAL_TYPES)[number];
export type ApprovalTab = 'All' | 'Money' | 'Documentation' | 'MNR' | 'Portal';
export function approvalTab(t: ApprovalType): Exclude<ApprovalTab, 'All'> {
  if (t.startsWith('portal_')) return t === 'portal_waiver' || t === 'portal_soa_dispute' ? 'Money' : 'Portal';
  if (t === 'mnr_estimate') return 'MNR';
  if (t === 'release_before_payment' || t === 'dnd_waiver' || t === 'dnd_override') return 'Money';
  return 'Documentation';
}
export type PortalKind = 'customer' | 'agent';
export const PORTAL_REQUEST_TYPES: Record<PortalKind, string[]> = {
  customer: ['si', 'vgm', 'bl_approve', 'bl_change', 'waiver', 'do_request', 'payment_proof'],
  agent: ['gate_event', 'survey', 'soa_dispute', 'soa_confirm', 'hbl_change', 'do_request'],
};

// ---------------------------------------------------------------------------
// Agency agreements and SOA
// ---------------------------------------------------------------------------
export type AgentRole = 'forwarding' | 'port_agent' | 'canvassing';
export type CommissionBasis = 'pct_ocean_freight' | 'per_box' | 'per_bl';
export type SoaLineStatus = 'open' | 'agreed' | 'disputed' | 'settled' | 'excluded';
/** Event keys make each SOA line post once (unique index in 006). */
export const soaKey = {
  commission: (bookingId: string) => `commission:${bookingId}`,
  localCharge: (bookingId: string, charge: string) => `local:${bookingId}:${charge}`,
  dndShare: (dndBillingId: string) => `dnd_share:${dndBillingId}`,
  handling: (containerEventId: string) => `handling:${containerEventId}`,
  agentInvoice: (agentInvoiceNo: string) => `agent_inv:${agentInvoiceNo}`,
};

// ---------------------------------------------------------------------------
// RPC signatures (007 and others), for a typed supabase.rpc wrapper
// ---------------------------------------------------------------------------
export interface Rpc {
  kl_next_no: { args: { p_prefix: DocPrefix }; returns: string };
  kl_pickup_box: { args: { p_booking: string; p_container_no: string; p_depot: string | null; p_at?: string }; returns: string };
  kl_attach_import_box: { args: { p_booking: string; p_container_no: string }; returns: string };
  kl_cancel_last_event: { args: { p_event_id: string; p_reason: string }; returns: null };
  kl_booking_status: { args: { p_booking: string }; returns: BookingStatus };
  kl_box_clock: { args: { p_booking: string }; returns: Array<{ container_id: string; container_no: string; size_group: string; equipment_class: EquipmentClass;
    clock_start: string | null; clock_end: string | null; days_used: number; free_days: number; free_left: number; chargeable_days: number; first_charge_date: string | null; tariff_id: string;
    slab_base_days: number }> };
  kl_dnd_amount: { args: { p_booking: string; p_container: string; p_from: string; p_to: string }; returns: number };
  kl_raise_detention: { args: { p_booking: string; p_container: string; p_up_to?: string }; returns: string };
  kl_mnr_send_for_approval: { args: { p_estimate: string }; returns: string };
  kl_mnr_decide: { args: { p_estimate: string; p_approve: boolean; p_reason?: string }; returns: null };
  kl_post_commission: { args: { p_booking: string }; returns: string | null };
  kl_portal_request: { args: { p_type: string; p_booking: string | null; p_payload: Record<string, unknown> }; returns: string };
  kl_portal_request_booking: { args: { p_payload: Record<string, unknown> }; returns: string };
  kl_customer_my_bookings: { args: Record<string, never>; returns: Array<{ booking_id: string; booking_ref: string; direction: Direction; pol: string; pod: string;
    etd: string | null; eta: string | null; status: BookingStatus; boxes: number; open_requests: number }> };
  kl_customer_box_clock: { args: { p_booking: string }; returns: Array<{ container_no: string; size_group: string; clock_start: string | null; days_used: number;
    free_days: number; free_left: number; first_charge_date: string | null; rate_from_first_charge: number | null; currency: string | null }> };
  kl_agent_boxes_at_my_port: { args: Record<string, never>; returns: Array<{ container_no: string; size_group: string; fleet_status: FleetStatus; fleet_group: FleetGroup;
    port: string | null; booking_ref: string | null; last_event: ContainerEvent | null; last_event_at: string | null; days_since_last_move: number | null }> };
  kl_agent_report_gate_move: { args: { p_container_no: string; p_event: ContainerEvent; p_event_at: string; p_depot_name?: string; p_eir_path?: string; p_note?: string }; returns: string };
  kl_agent_my_statement: { args: { p_month: string }; returns: Array<{ line_id: string; line_date: string; bl_no: string; container_no: string | null; section: string;
    charge: string; amount_usd: number | null; status: SoaLineStatus }> };
  kl_agent_dispute_soa_line: { args: { p_line: string; p_note: string }; returns: string };
  kl_decide_portal_request: { args: { p_approval: string; p_accept: boolean; p_reason?: string }; returns: null };
}
