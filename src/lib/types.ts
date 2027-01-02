/* ── Domain types ────────────────────────────────────────────────
   Shapes mirror the future Postgres tables named in the Workflow
   v3 reference (leads, quotes, bookings, booking_charges,
   booking_milestones, bl_versions, booking_documents,
   cro_documents, invoices, approvals, container_activities) so
   the mock layer swaps to Supabase without touching components. */

export type Role =
  | 'admin'
  | 'ops'
  | 'staff'
  | 'finance'
  | 'sales'
  | 'mnr'
  | 'hr'
  | 'documentation'
  | 'management'
  | 'customer'
  | 'agent'

/* ── Masters ─────────────────────────────────────────────────── */

export interface Customer {
  id: string
  name: string
  kind: 'Local' | 'Overseas'
}

export interface AgentMaster {
  id: string
  name: string
  country: string
  role: 'origin' | 'destination' | 'both'
}

export interface VesselMaster {
  id: string
  name: string
  voyageNo: string
  carrier: string
  pol: string
  pod: string
  etd: string
  eta: string
}

export interface VendorMaster {
  id: string
  name: string
  kind: 'Shipping line' | 'Surveyor' | 'CFS' | 'Repair' | 'Trucker' | 'Broker'
}

export interface DepotMaster {
  id: string
  name: string
  location: string
}


/* ── Parties master (Workflow: Master data, Pass 1) ──────────────
   One record per company/individual/BL-control-phrase, tagged by role
   rather than split into separate Customer/Agent/Shipper tables — see
   supabase/migrations/0015_parties_master.sql. */

export type PartyType = 'Local' | 'Overseas' | 'Control'
export type PartyStatus = 'Active' | 'Inactive'
export type PartyRole = 'Exporter' | 'Importer' | 'Forwarder'

export interface Party {
  id: string // Supabase uuid
  code: string // PTY-00001, immutable
  legalName: string
  displayName: string
  partyType: PartyType
  roles: string[]
  addressLine: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  country: string | null
  addressRaw: string | null
  pan: string | null
  gstin: string | null
  iec: string | null
  taxId: string | null
  email: string | null
  phone: string | null
  salesPerson: string | null
  accountingCode: string | null
  partyCodeLegacy: string | null
  status: PartyStatus
  isSelf: boolean
  createdAt: string
  // Pass 2 — KYC + legacy-form fields (0016_party_details.sql)
  partyPrefix: string | null
  legacyUsername: string | null
  legacyPassword: string | null
  clientCoordinator: string | null
  exporterImporterClass: string | null
  exporterImporterType: string | null
  typeOfFirm: string | null
  industry?: string | null
  msmeType: string | null
  msmeNo: string | null
  cin: string | null
  tin: string | null
  bin: string | null
  dobOrIncorporationDate: string | null
  remarks: string | null
  partyRole: PartyRole | null
  // 1268 (17 Dec): finance side of a party. Optional: before SQL 1268 runs the columns are not there.
  customerType?: 'Business' | 'Individual' | null
  /** Zoho Books gst_treatment code, see lib/gstTreatment */
  gstTreatment?: string | null
  tdsSection?: string | null
  /** INR, plus = the party owes us (Dr), minus = we owe the party (Cr) */
  openingBalance?: number | null
  openingBalanceDate?: string | null
}

/** One row of the "HO/Branches" table — a party can have several
    addresses, each with its own GST registration and bank details. */
export interface PartyBranch {
  id: string
  partyId: string
  addressType: 'Head Office' | 'Branch'
  srNo: number
  city: string | null
  address: string | null
  state: string | null
  country: string | null
  postalCode: string | null
  gstNumber: string | null
  contactPerson: string | null
  email: string | null
  phone: string | null
  fax: string | null
  bankBranch: string | null
  accountType: string | null
  accountNumber: string | null
  ifsc: string | null
}

export interface PartyAuthorizedPerson {
  id: string
  partyId: string
  name: string
  designation: string | null
  contactNumber: string | null
  email: string | null
  location: string | null
}

export interface PartyDocument {
  id: string
  partyId: string
  documentName: string
  storagePath: string
  uploadedBy: string | null
  uploadedAt: string
  /** SQL 1209: papers a customer sent from the portal wait for staff to accept or reject them. */
  fromPortal?: boolean
  reviewStatus?: 'Waiting' | 'Accepted' | 'Rejected' | null
  reviewNote?: string | null
  docKind?: string | null
  expiresOn?: string | null
}

/* ── Containers master (Pass 1 — "Container" subfield only) ──────
   Physical fleet imported from the legacy container register. CMC and
   Container Items/Damage Codes are planned subfields not yet built —
   see supabase/migrations/0018_containers_master.sql. */

export interface ContainerRecord {
  id: string
  containerNo: string
  status: string | null
  lastActivityDate: string | null
  port: string | null
  depot: string | null
  principal: string | null
  owner: string | null
  size: string | null
  containerType: string | null
  isoType: string | null
  maxGrossWt: number | null
  tareWeight: number | null
  capacity: number | null
  hireStatus: string | null
  remarks: string | null
  freeDays: number
  createdAt: string
  /** Container Position Report fields — new concepts with no legacy-import
      equivalent, assigned by Ops going forward (MNR → Container report). */
  reportLocation: ContainerReportLocation | null
  opStatus: ContainerOpStatus | null
  /** K14 fleet register */
  manufactureYear: number | null
  lastCargo: string | null
  plateNo: string | null
  inspectionDue: string | null
  onHireDate: string | null
  offHireDate: string | null
  perDiem: number | null
  perDiemCurrency: string | null
  /** Kinetic fleet (SQL 1002): the state and the port of the last move */
  fleetStatus?: string | null
  fleetPort?: string | null
}

export type ContainerReportLocation = 'NSA' | 'MUN' | 'BND' | 'SOHAR' | 'JEA' | 'BND_STAR_MARINE' | 'AL_MARSA'

export const CONTAINER_REPORT_LOCATIONS: { value: ContainerReportLocation; label: string }[] = [
  { value: 'NSA', label: 'NSA' },
  { value: 'MUN', label: 'MUN' },
  { value: 'BND', label: 'BND' },
  { value: 'SOHAR', label: 'SOHAR' },
  { value: 'JEA', label: 'JEA' },
  { value: 'BND_STAR_MARINE', label: 'BND Star Marine' },
  { value: 'AL_MARSA', label: 'Al Marsa' },
]

export type ContainerOpStatus =
  | 'MT'
  | 'IMP_LOADED'
  | 'DO_ISSUE'
  | 'EXP_PICKUP'
  | 'INTRANSIT'
  | 'LOADED_IN_CFS'
  | 'LOADED_IN_PORT'

export const CONTAINER_OP_STATUSES: { value: ContainerOpStatus; label: string }[] = [
  { value: 'MT', label: 'MT' },
  { value: 'IMP_LOADED', label: 'Imp Loaded' },
  { value: 'DO_ISSUE', label: 'DO Issue' },
  { value: 'EXP_PICKUP', label: 'Exp Pick Up' },
  { value: 'INTRANSIT', label: 'Intransit' },
  { value: 'LOADED_IN_CFS', label: 'Loaded in CFS' },
  { value: 'LOADED_IN_PORT', label: 'Loaded in Port' },
]

export interface VesselRecord {
  id: string
  legacyId: string | null
  name: string
  code: string | null
  vesselType: string | null
  nationality: string | null
  buildYear: number | null
  grt: number | null
  nrt: number | null
  deadWeight: number | null
  lengthOverall: number | null
  beam: number | null
  summerDraft: number | null
  winterDraft: number | null
  noOfTanks: number | null
  imoCode: string | null
  owner: string | null
  masterName: string | null
  serviceName: string | null
  createdAt: string
}

export interface VesselVoyageRecord {
  id: string
  vesselId: string
  voyage: string | null
  eta: string | null
  etd: string | null
  igmNo: string | null
  igmDate: string | null
  terminal: string | null
  createdAt: string
}

/* ── Ports / ICDs / Terminals master — the only place these can be
   added or edited; booking flows read from here, never free text. ── */

export interface SeaPortRecord {
  id: string
  name: string
  /** Other spellings, " | " between them (Genoa, Cenova): every port box finds the port by them. */
  otherNames?: string | null
  code: string | null
  country: string | null
  createdAt: string
}

export interface SeaPortTerminalRecord {
  id: string
  portId: string
  name: string
  code: string | null
  operatorName: string | null
  createdAt: string
}

/* ── Container Master → Empty Depots — the only place empty container
   return/pickup yards can be added or edited; booking flows read from
   here, never free text. ── */

export interface EmptyDepotRecord {
  id: string
  name: string
  code: string | null
  city: string | null
  country: string | null
  createdAt: string
}

/* ── Miscellaneous → Package types — the only place package type codes
   can be added or removed; booking flows read from here, never
   free-text/inline-add. ── */

export interface PackageTypeRecord {
  id: string
  code: string
  createdAt: string
  name: string
  active: boolean
  isCustom: boolean
  common: boolean
  mapsTo: string | null
}

/* ── Miscellaneous → Units of Measurement — the only place UOM codes can
   be added or removed; cargo/charge/rate entry reads from here. ── */

export interface UnitOfMeasurementRecord {
  id: string
  code: string
  name: string
  category: string | null
  createdAt: string
}

export const UOM_CATEGORIES = [
  'Weight',
  'Volume',
  'Length',
  'Area',
  'Quantity',
  'Container',
  'Freight basis',
  'Time',
] as const

/* ── Miscellaneous → Currencies — the only place currency codes can be
   added or removed; invoicing and charge lines read from here. ── */

export interface CurrencyRecord {
  id: string
  code: string
  name: string
  symbol: string | null
  country: string | null
  /** Minor-unit digits — 2 for most, 3 for Gulf dinars/rial, 0 for JPY/VND/KRW. */
  decimals: number
  /** Offered on invoices only while active (REQ-167). */
  active: boolean
  createdAt: string
}

export interface IcdRecord {
  id: string
  name: string
  code: string | null
  locode: string | null
  city: string | null
  country: string | null
  createdAt: string
}

export interface AirPortRecord {
  id: string
  name: string
  code: string | null
  locode: string | null
  city: string | null
  country: string | null
  createdAt: string
}

/** One leg of a booking's vessel schedule — a booking can have several
    (transhipment), each with its own dates. vesselId/voyage picked from
    the Vessels master pre-fill etdOrigin/etaDestination/terminal from
    that voyage's schedule ("date taken from the master"); etaOrigin has
    no master equivalent and is always entered by hand. */
export interface VesselLeg {
  id: string
  vesselId: string | null
  vesselName: string
  voyageNo: string
  etaOrigin: string | null
  etdOrigin: string | null
  etaDestination: string | null
  /** Sea port this leg's terminal belongs to — from the Ports/ICDs/
      Terminals master (sea_ports). Scopes the Terminal dropdown; both are
      master-managed, never free text. */
  portId: string | null
  terminal: string | null
  plannedGateOpen: string | null
  plannedGateClose: string | null
  plannedSiCutoff: string | null
  plannedVgmCutoff: string | null
  plannedCyCutoff: string | null
  /** Kinetic (SQL 2480): the vessel_voyages row this leg sails on. The database keeps the leg and the voyage in sync both ways. */
  voyageId?: string | null
  /** Berthing and sailing from the voyage master, India time "YYYY-MM-DDTHH:MM". */
  berthingAt?: string | null
  sailingAt?: string | null
  /** this booking keeps its own POL ETA, POL ETD and POD ETA for this vessel (SQL 4076) */
  ownDates?: boolean | null
}

/* ── Booking (doc §1–2) ──────────────────────────────────────── */

export type Direction = 'Export' | 'Import'
export type FreightTerms = 'Prepaid' | 'Collect'

/** Manually-selectable operational status (Workflow v3 §9), distinct from the
    milestone-computed lifecycle status below. Ops set this by hand; the Cycle %
    stays milestone-driven. */
export type BookingWorkflowStatus =
  | 'Booked'
  | 'In Progress'
  | 'Cancelled'
  | 'Back to Town'
  | 'Hold'

/** Product info — hazardous cargo declaration. 'Haz' unlocks the IMDG detail block. */
export type HazmatStatus = 'Non-Haz' | 'Haz'

export interface HazmatDetails {
  unNo: string
  imoClass: string
  subClass: string
  packagingGroup: string
  mfagNo: string
  emsNo: string
  flashPoint: string
  phValue: string
  spGravity: string
  classifications: string
  specialProductText: string
  remarks: string
}

export const HAZMAT_FIELD_LABELS: Record<keyof HazmatDetails, string> = {
  unNo: 'UN No.',
  imoClass: 'IMO Class',
  subClass: 'Sub Class',
  packagingGroup: 'Packaging Group',
  mfagNo: 'MFAG No.',
  emsNo: 'EMS No.',
  flashPoint: 'Flash Point',
  phValue: 'pH Value',
  spGravity: 'Sp. Gravity',
  classifications: 'Classifications',
  specialProductText: 'Special Product Text/HS Code',
  remarks: 'Remarks',
}

export type BookingStatus =
  | 'Booked'
  | 'Container allocated'
  | 'Documentation'
  | 'Awaiting BL approval'
  | 'Ready to sail'
  | 'Sailed'
  | 'Arrived'
  | 'Under clearance'
  | 'Delivered'
  | 'Financial closure'
  | 'Closed'
  | 'Cancelled'

/** One row of the per-container detail table on the Container info tab —
    count driven by Booking.numberOfContainers. Numeric-looking fields stay
    strings (same convention as the rest of this file's free-text fields)
    since they're plain editable inputs, not computed/validated numbers. */
export interface ContainerLineItem {
  containerNo: string
  containerType: string
  emptyLaden: 'Empty' | 'Laden'
  noOfPkgs: string
  pkgUnit: string
  grossWeight: string // kg, formatted to 2 decimals on blur
  netWeight: string // kg, formatted to 2 decimals on blur
  cargoWeight: string // kg, formatted to 2 decimals on blur
  sealNo: string
  customSealNo: string
  pickupDate: string | null // ISO date
  gateIn: string | null // ISO date
  sob: string | null // ISO date — Shipped On Board
}

export interface Booking {
  id: string
  bookingRef: string // KINEXP-XXXX / KINIMP-XXXX
  module: 'nvocc' | 'ff' | 'agency'
  direction: Direction
  /** Kinetic cross-trade: neither port is in India. Stored with direction 'Export' so every box, CRO and D&D rule runs as an export. */
  crossTrade?: boolean
  // Header (doc §1 field grid)
  bookingPartyId: string
  bookingPartyName: string
  bookingDate: string
  principal: string
  shipper: string
  consignee: string
  notifyParty: string
  /** NVOCC booking form ticks (SQL 1340). The BL prints TO ORDER / SAME AS CONSIGNEE from these. */
  consigneeToOrder?: boolean
  notifySameAsConsignee?: boolean
  originAgentId: string | null
  destinationAgentId: string | null
  /** Free-text (alphanumeric) agent field — for a transshipment-port agent, no master record. */
  transshipmentAgent?: string
  /** Free-text (alphanumeric) empty-yard fields, distinct from the depot-master `emptyYardId`. */
  emptyContainerYardOrigin?: string
  emptyContainerYardDestination?: string
  freeDaysOrigin: number
  freeDaysDest: number
  /** Kinetic NVOCC: the three free days by container type (SQL 3571, lib/klFreeDays); null on bookings made before, which hold the two numbers above. */
  freeDays?: import('./klFreeDays').FreeByType | null
  freeDaysCheckedAt?: string | null
  transitTime: number
  vesselId: string | null
  vesselName: string
  voyageNo: string
  /** Ports section (Shipment details O+D), in journey order:
      Port of Receipt -> pol ("Port of Loading") -> pod ("Port of
      Destination") -> Final Place of Discharge. */
  portOfReceipt?: string
  pol: string
  pod: string
  finalPlaceOfDischarge?: string
  /** Yes/No flag — distinct from transshipmentAgent (free-text agent name). */
  transhipment?: 'Yes' | 'No'
  etd: string
  eta: string
  /** PREPAID or COLLECT. Nullable because "nobody has chosen yet" is a real
      state (spec v2): the wizard no longer defaults it, and a non-draft BL is
      blocked until it is set. Not the same as the Incoterm. */
  freightTerms: FreightTerms | null
  surveyorId: string | null
  emptyYardId: string | null | undefined
  terminal?: string | null
  mblNo?: string | null
  /** Planned/target dates for the first export milestones — shown in the
      Shipment details header, distinct from the actual completedAt dates
      recorded when each milestone is marked done below. */
  plannedGateOpen?: string
  plannedGateClose?: string
  plannedSiCutoff?: string
  plannedVgmCutoff?: string
  plannedCyCutoff?: string
  /** Vessel section (Shipment details O+D) — one entry per vessel leg
      (transhipment support), each with its own ETA at origin / ETD-SOB
      origin/ETA destination and terminal/planned-dates. Undefined/empty
      on legacy bookings; the UI falls back to a single leg built from
      the flat vesselName/voyageNo/etd/eta/terminal/plannedX fields above
      until the first edit materializes this array. */
  vesselLegs?: VesselLeg[]
  /** Kinetic (SQL 2470/2480): the voyage-master row of the first vessel. */
  voyageId?: string | null
  // Container / product info tabs
  containerType: string // e.g. "40HC"
  containerQty: number
  containerNos: string[]
  commodity: string
  hsCode: string
  packages: number
  packageType: string
  grossWeightKg: number
  sealNo: string
  /** Free-text (alphanumeric) container info fields — editable on Container info tab. */
  numberOfContainers?: string
  sizeOfContainer?: string
  customSealNo?: string
  /** One row per container — length driven by numberOfContainers, resized
      (padded/truncated) as that count changes. Optional/missing on
      legacy/seed records; treat as an empty array. */
  containerDetails?: ContainerLineItem[]
  /** Product info — hazardous cargo. Optional on legacy/seed records; treat
      missing as 'Non-Haz'. `hazmatDetails` only applies when status is 'Haz'. */
  hazmatStatus?: HazmatStatus
  hazmatDetails?: Partial<HazmatDetails>
  /* ── Document fields ───────────────────────────────────────────
     Every value the six generated documents print comes from here.
     Siddharth's rule: documents read the booking, and anything the
     booking cannot supply gets added here for the user to fill in --
     never typed onto the document itself. `cargoDescription` is the
     single exception he asked to keep manual. */
  preCarriageBy?: string
  freightPayableAt?: string
  measurementM3?: number | null
  otherParticulars?: string
  cargoDescription?: string
  /** The customer's own reference, distinct from bookingRef. */
  customerReference?: string
  shippingLine?: string
  shipmentType?: string
  shipmentTerms?: string
  cfs?: string
  netWeightKg?: number | null
  /** Vessel sailed — printed as POL / SOB on the Onboard Confirmation. */
  shippedOnBoard?: string | null
  hblDate?: string | null
  mblDate?: string | null
  igmNo?: string
  igmDate?: string | null
  itemNumber?: string
  arrivalDate?: string | null
  chaId?: string | null
  destuffingType?: string
  placeOfSurvey?: string
  doNumber?: string
  doTo?: string
  doValidUpto?: string | null
  doType?: string
  /** Where empties go back; distinct from the pick-up yard. */
  returnDepotId?: string | null
  croValidTill?: string | null
  /** Costing is not final yet; blocks BL issue until cleared (REQ-065). */
  costingLater?: boolean
  /** General, Reefer or Oversize; Haz is the separate hazmat status (REQ-073). */
  cargoClass?: 'General' | 'Reefer' | 'Oversize'
  reeferSetTempC?: number | null
  reeferVentilation?: string
  reeferHumidityPct?: number | null
  reeferGenset?: boolean
  reeferPretripDone?: boolean
  leoDate?: string | null
  sbPortCode?: string
  rolledCount?: number
  oogEquipment?: string
  afRequired?: boolean
  afCountry?: string
  afRef?: string
  afDate?: string | null
  oversizeLengthCm?: number | null
  oversizeWidthCm?: number | null
  oversizeHeightCm?: number | null
  overHeight?: boolean
  overWidth?: boolean
  sbNumber?: string
  sbDate?: string | null
  /** Master links. The legacy emptyYardId/surveyorId hold mock ids. */
  depotId?: string | null
  /** The POD Agent (spec v2), from the Agents master. Prints into the BL's
      Overseas Agent box, which the BL maker cannot type over. Distinct from
      the older destinationAgentId, which is text and still holds party ids. */
  podAgentId?: string | null
  surveyorRefId?: string | null
  /* Stopping a booking. `cancelled` stays the flag that halts it either way;
     these record which of the two happened, why, and who decided (spec F5). */
  voided?: boolean
  voidReason?: string | null
  voidedAt?: string | null
  voidedBy?: string | null
  cancelReason?: string | null
  cancelledAt?: string | null
  cancelledBy?: string | null

  /** Seeded from the historical CSV and never written to Postgres. These
      rows are shown so the list is not empty, but they are not live data:
      they carry a DEMO badge and are kept out of every KPI. */
  demo?: boolean
  /** A test record (flagged in the database): hidden from lists and figures unless an Admin asks to see them. */
  isTest?: boolean

  // System
  hblNo: string | null
  cancelled: boolean
  createdAt: string
  /** Manual operational status (Workflow v3 §9). Optional on legacy/seed records —
      normalise with `workflowStatusOf()` which falls back to cancelled → Booked. */
  workflowStatus?: BookingWorkflowStatus
  /** Supabase row id (uuid), present only once this booking has actually been
      persisted to the real `bookings` table — undefined for legacy/demo
      bookings that only ever existed in mock data. `id` above stays the
      human bookingRef everywhere in the app (routes, charge/milestone keys);
      this is purely the internal DB key used to attach child rows (charges,
      documents, etc.) to the real record. */
  dbId?: string
}

/* ── Charges / costing (doc §2, booking_charges) ─────────────── */

export interface ChargeLine {
  id: string
  bookingId: string
  chargeCodeId: string
  chargeName: string
  type: 'buy' | 'sell'
  amount: number
  currency: 'USD' | 'INR'
  vendorId: string | null
  /** Real Supabase row id, once persisted — see Booking.dbId for the same pattern. */
  dbId?: string
}

/* ── Milestones (doc §6, booking_milestones) ─────────────────── */

export interface MilestoneDef {
  key: string
  label: string
}

export interface MilestoneEntry {
  bookingId: string
  key: string
  completedAt: string | null
  completedBy: string | null
}

/* ── Documents tab (doc §5, booking_documents) ───────────────── */

export type DocType =
  // Carrier paperwork a forwarder receives rather than issues. RKS has no BL
  // system of its own, so these are the documents its shipments actually
  // carry.
  | 'Master BL'
  | 'AWB'
  | 'LR'
  | 'CRO'
  | 'SI'
  | 'VGM'
  | 'CLP'
  | 'Shipping Bill'
  | 'BL'
  | 'SOB'
  | 'Offloading Letter'
  | 'DO'
  | 'CAN'
  | 'Commercial Invoice + Packing List'
  | 'Certificate of Origin'
  | 'MSDS'
  | 'Non-Haz Declaration'

export type DocStatus = 'pending' | 'uploaded' | 'approved'

export interface BookingDocument {
  id: string
  bookingId: string
  docType: DocType
  status: DocStatus
  uploadedBy: string | null
  uploadedAt: string | null
  /** Path within the `booking-documents` Storage bucket — set only for
      real uploads (uploadDocumentFile); undefined for the old fake/local
      status-only entries (e.g. generateCro's placeholder CRO doc row). */
  storagePath?: string
}

/* ── CRO (doc §3, cro_documents) ─────────────────────────────── */

export type CroStatus = 'Draft' | 'Issued' | 'Container picked up'

export interface CroDocument {
  id: string
  bookingId: string
  status: CroStatus
  containerNo: string | null
  issuedAt: string | null
  validUntil: string | null // ISO date — CRO validity/expiry
}

/* ── BL (doc §4, bl_versions) ────────────────────────────────── */

export type BlLifecycle =
  | 'Draft'
  | 'Edited'
  | 'Awaiting approval'
  | 'Approved'
  | 'Released'

/** Full Bill of Lading field set — the only fields the BL panel exposes. */
export interface BlFields {
  shipper: string
  consignee: string
  notifyParty: string
  overseasAgent: string
  vessel: string
  voyage: string
  placeOfReceipt: string
  portOfLoading: string
  placeOfDischarge: string
  finalPlaceOfDelivery: string
  blDate: string
  shippedOnBoard: string
  placeOfIssue: string
  numberOfOriginals: string
  blNumber: string
  blNumberManual: string
  movementType: string
  blType: string
  shipmentReference: string
  containers: string
  packagesAndDescription: string
  weight: string
  measurement: string
  otherParticulars: string
  freight: string
  freightPayableAt: string
  collectCharges: string
  releaseType: string
  annexure: string
  signingAgent: string
  lockBlForClient: string
  destinationAgentAccess: string
  transhipmentAgentAccess: string
}

export interface BlVersion {
  id: string
  bookingId: string
  version: number
  fields: BlFields
  editedBy: string
  editedByRole: Role
  editedAt: string
  amendment: boolean
}

export interface BlState {
  bookingId: string
  lifecycle: BlLifecycle
  releaseType: 'Original' | 'Telex' | 'Seaway' | null
  currentFields: BlFields
  /** The allocated BL number, from the `bl_number` COLUMN.
      It is NOT inside currentFields -- that holds the editable BL fields and
      never carried the number, which is why global search could not find a
      BL and the booking Overview showed the old hbl_no instead. */
  blNumber?: string | null
  blType?: string | null
}

/* ── Container activities (doc §2/§9, container_activities) ──── */

export interface ContainerActivity {
  key: string
  label: string
  section: 'origin' | 'destination'
  completedAt: string | null
}

/** One container's completion mark for one activity key — an activity's
    ContainerActivity.completedAt is derived from these (set once every
    container in the booking has a mark). */
export interface ContainerActivityMark {
  key: string
  containerNo: string
  completedAt: string | null
  markedBy?: string | null
}

/* ── Invoices (doc §8) ───────────────────────────────────────── */

export type InvoiceStatus =
  | 'Draft'
  | 'Pending approval'
  | 'Approved'
  | 'Zoho synced'
  | 'Emailed'
  | 'Partially paid'
  | 'Paid'
  | 'Overdue'
  | 'Cancelled'

export interface InvoiceLine {
  chargeLineId: string
  chargeName: string
  amount: number
  currency: 'USD' | 'INR'
}

export interface Invoice {
  id: string
  invoiceNo: string
  bookingId: string
  type: 'AR' | 'AP'
  status: InvoiceStatus
  lines: InvoiceLine[]
  zohoInvoiceId: string | null
  createdAt: string
}

/* ── Approvals engine (doc §11, approvals) ───────────────────── */

export type ApprovalEntityType =
  | 'bl_edit'
  | 'invoice'
  | 'repair_estimate'
  | 'booking_request'
  | 'credit_note'
  | 'credit_hold'
  | 'booking_delete'
  | 'booking_change'
  | 'master_addition'
  | 'invoice_identity'
  | 'booking_close'
  | 'booking_reopen'
  | 'booking_resume'
  | 'booking_hold'
  | 'booking_reuse'
  | 'invoice_note'
  | 'agent_charges'
  | 'soa_reopen'
  | 'statement_reopen'
  | 'soa_no_carry'
  | 'detention_waiver_early'
  | 'dnd_waiver'
  | 'do_release'
  | 'bl_draft_to_real'
  | 'hazardous_cargo'
  | 'sanctions_check'
  | 'oog_cargo'
  | 'blacklist'
  | 'agent_gate'
  | 'leave_request'
  | 'booking_field_edit'
  | 'ff_field_edit'
  | 'party_document'
  | 'booking_costing'
  | 'mark_as_paid'
  | 'amendment_request'
  | 'master_change'
  | 'portal_account'
  | 'quotation_margin'
  | 'vendor_bill_variance'
  | 'discount'
  | 'invoice_release'
  | 'identity_change'
  // P9 (SQL 1010): Kinetic portal requests, decided by kl_decide_portal_request
  | 'portal_si'
  | 'portal_vgm'
  | 'portal_bl_approve'
  | 'portal_bl_change'
  | 'portal_waiver'
  | 'portal_do_request'
  | 'portal_payment_proof'
  | 'portal_gate_event'
  | 'portal_survey'
  | 'portal_soa_dispute'
  | 'portal_soa_confirm'
  | 'portal_hbl_change'

export type ApprovalStatus = 'Pending' | 'Approved' | 'Rejected'

export interface Approval {
  id: string
  entityType: ApprovalEntityType
  entityId: string
  bookingId: string | null
  summary: string
  requestedBy: string
  requestedAt: string
  status: ApprovalStatus
  /** Who approved or rejected it. The one rule this queue enforces is that
      nobody decides their own request, so the decider is worth keeping. */
  decidedBy?: string
  /** Why it was rejected; required when status is Rejected. */
  rejectReason?: string
  /** When it was decided (K21 "Decided today"). */
  decidedAt?: string
  /** For bl_edit: proposed field changes awaiting ops approval */
  payload?: Partial<BlFields>
  /** For booking_field_edit: a single non-admin field-level change awaiting
      Admin approval (e.g. changing container type on an existing booking). */
  fieldChange?: { field: string; value: string }
  /** For booking_costing: one or more charge lines (initial wizard costing,
      or a single ad-hoc line from the Invoicing tab) awaiting Admin approval
      before they're applied to the booking's charge sheet. */
  chargePayload?: Omit<ChargeLine, 'id'>[]
}

/* ── Activity log (append-only) ──────────────────────────────── */

export interface ActivityEntry {
  id: string
  bookingId: string
  at: string
  actor: string
  action: string
}

/* ── MNR module (MNR Requirements v2 + flowchart) ────────────── */

export type ContainerStatus =
  | 'Available'
  | 'On Hire'
  | 'Under Repair'
  | 'Off Hire'
  | 'Hold'
  | 'Scrapped'
  | 'Lost'

export type OwnershipType = 'Owned' | 'Leased-in' | 'Sub-leased'

export interface FleetContainer {
  id: string
  containerNo: string // ISO 6346
  isoType: string // 20GP / 40HC / 40RF / OT / FR / Tank
  ownership: OwnershipType
  lessor: string | null
  manufactureDate: string
  cscExpiry: string
  status: ContainerStatus
  depotId: string | null
  custodianBookingRef: string | null
  insuredValue: number
  warrantyRef: string | null
  isReefer: boolean
  /** Last date this container moved (gate-in/out, hire, etc.) — drives the
      Alerts tab's "idle 6+ months" flag. */
  lastUsedDate: string
}

export type MnrStage =
  | 'Initial Inspection'
  | 'Damage Survey'
  | 'Estimate'
  | 'Approval'
  | 'Repair Execution'
  | 'Quality Control'
  | 'Finance Posting'
  | 'Closed'

export type DamageSeverity = 'Minor' | 'Major' | 'Structural'
export type ResponsibleParty = 'Carrier' | 'Customer' | 'Terminal' | 'Unknown'

export interface DamagePoint {
  id: string
  panel: string // front / rear / left / right / roof / floor / doors / corner castings
  damageCode: string
  component: string
  dims: string // L×W×D
  severity: DamageSeverity
  photos: number // min 2 gate
  preExisting: boolean
  responsibleParty: ResponsibleParty
  qcPass: boolean | null
}

export interface MnrEstimate {
  version: number
  vendorId: string
  labour: number
  material: number
  tax: number
  total: number
  validUntil: string
  revisionReason: string | null
  status: 'Submitted' | 'Auto-approved' | 'Approved' | 'Rejected'
  approverBand: string
}

export interface ChecklistItem {
  key: string
  label: string
  pass: boolean | null
}

export type WarrantyClaimStatus = 'None' | 'Claimed' | 'Under Review' | 'Reimbursed' | 'Rejected'
export type MnrOutcome = 'Available' | 'Off-Hire' | 'Scrap'

export interface MnrJob {
  id: string
  containerId: string
  containerNo: string
  bookingRef: string | null // null = free-in movement
  depotId: string
  stage: MnrStage
  // Gate-in (flow 1)
  ocrMatched: boolean
  overrideReason: string | null
  sealIntact: boolean | null // null = not an import full container
  gateInPhotos: number // min 6 gate
  eirSigned: boolean
  gateInAt: string
  // Initial inspection
  checklist: ChecklistItem[]
  cleanliness: 'Clean' | 'Broom clean' | 'Requires cleaning' | 'Requires washing' | null
  cscExpiringSoon: boolean
  ptiPass: boolean | null // reefer only
  contamination: boolean
  // Survey (flow 2)
  damagePoints: DamagePoint[]
  engineeringRequired: boolean
  // Estimate / approval (flows 2–3)
  estimates: MnrEstimate[]
  lessorNotified: boolean
  // Repair execution (flow 4)
  progressPct: number
  materialsDeviation: boolean
  additionalDamagePending: boolean
  // QC (flow 4)
  cscRecertDone: boolean
  ptiRepeatDone: boolean
  punchList: string[]
  qcSignedOff: boolean
  // Finance (flow 5)
  vendorBill: number | null
  rootCause: ResponsibleParty | null
  debitNoteIssued: boolean
  warrantyClaim: WarrantyClaimStatus
  costClass: 'Capitalize' | 'Expense' | null
  outcome: MnrOutcome | null
}

/** A real uploaded MNR photo — replaces the old gateInPhotos/
    DamagePoint.photos plain counts. Used for both gate-in inspection
    photos (keyed by MnrJob id) and damage survey photos (keyed by
    DamagePoint id). Stored in the mnr-photos bucket; the keys are local
    mock ids (MNR jobs/damage points aren't real Supabase tables yet). */
export interface MnrPhoto {
  id: string
  storagePath: string
  uploadedBy: string | null
  uploadedAt: string
}

/* ── Freight Forwarding module (FF flowchart, 6 flows) ───────── */

export type FfMode = 'Sea FCL' | 'Sea LCL' | 'Air' | 'Road' | 'Multimodal'

export type FfStage =
  | 'Booking'
  | 'Carrier & Pickup'
  | 'Documentation'
  | 'Export & Transit'
  | 'Arrival & Delivery'
  | 'Financial Close'
  | 'Closed'

export type FfVendorRole = 'Carrier' | 'Customs' | 'Trucking' | 'Warehousing' | 'Insurance'

export interface FfVendorLine {
  id: string
  role: FfVendorRole
  vendorId: string
  vendorName: string
  buyAmount: number
  /** Bill arrives independently later — null until matched (flow 5) */
  billedAmount: number | null
  varianceFlag: boolean
  /** Real Supabase row id, once persisted — see Booking.dbId for the same pattern. */
  dbId?: string
}

export type HouseDocStatus = 'None' | 'Draft' | 'Awaiting approval' | 'Released'

export interface FfShipment {
  id: string
  /** Typed container rows grouped by type (from ff_containers), for the container breakdown. */
  containerTypes?: { t: string; n: number }[]
  /** Lifecycle step 1 date (booking request received); the list order uses it first. */
  requestDate?: string | null
  /** RKS Phase 5: document fields. */
  hblNo?: string | null
  igmNo?: string | null
  igmDate?: string | null
  igmItemNo?: string | null
  freeDays?: number | null
  netWeightKg?: number | null
  blDate?: string | null
  mblDate?: string | null
  hblDate?: string | null
  /** RKS DSR D1: master picks, FPOD, co-loader, and the dated DSR fields (all optional, back-dating allowed). */
  chaId?: string | null
  chaName?: string | null
  cfsId?: string | null
  cfsName?: string | null
  fpod?: string | null
  fpodPortId?: string | null
  fpodEta?: string | null
  coLoader?: string | null
  dsrBookingRequestSent?: string | null
  dsrBookingConfirmed?: string | null
  dsrSiDraft?: string | null
  dsrSiConfirmed?: string | null
  dsrBlfinalConfirmed?: string | null
  dsrOnBoard?: string | null
  dsrActualArrival?: string | null
  dsrCfsNomination?: string | null
  dsrOdex?: string | null
  dsrPortOut?: string | null
  dsrEmptyDropoff?: string | null
  dsrEmptyPickup?: string | null
  dsrDocsReceived?: string | null
  dsrBlDraft?: string | null
  dsrBlConfirm?: string | null
  onHold?: boolean
  holdReason?: string | null
  remark?: string | null
  /** F3a: when the booking was last reused; documents uploaded before it are shown as Old shipment */
  reusedAt?: string | null
  cancelledReason?: string | null
  msdsPath?: string | null
  unNumber?: string | null
  imoClass?: string | null
  customsDocNo?: string | null
  customsDocDate?: string | null
  ciPath?: string | null
  ciReceived?: boolean
  plPath?: string | null
  plReceived?: boolean
  lcNext?: string | null
  /** RKS Phase 4: the lifecycle comes only from ticked, dated activities (written by the database functions, never by the app). */
  lcStage?: string | null
  lcDone?: number
  lcTotal?: number
  lcClosed?: boolean
  lcLastStep?: string | null
  lcLastDate?: string | null
  lcLastBy?: string | null
  /** RKS Phase 3: Import or Export, chosen first when the booking is made. */
  bookingType?: 'Import' | 'Export' | null
  portOfLoading?: string | null
  portOfLoadingId?: string | null
  polEta?: string | null
  polEtd?: string | null
  podEta?: string | null
  lineId?: string | null
  /** 7 Dec Phase 6: the vessel and voyage picked from the vessel master (RKS). */
  vesselId?: string | null
  voyageId?: string | null
  /** 7 Dec Phase 7: fields whose new master entry an Admin declined; pick them again. */
  masterRepick?: string[]
  /** 7 Dec (Phase 35): closed by Admin approval; read-only on the server unless reopenUntil is in the future. */
  closedAt?: string | null
  closedBy?: string | null
  reopenUntil?: string | null
  lineName?: string | null
  lineBookingNo?: string | null
  agentRef?: string | null
  agentName?: string | null
  agentBookingNo?: string | null
  hblFreightTerms?: 'Prepaid' | 'Collect' | null
  mblFreightTerms?: 'Prepaid' | 'Collect' | null
  /** A test record (flagged in the database): hidden from lists and figures unless an Admin asks to see them. */
  isTest?: boolean
  ref: string // RKSF2627NNNNNN (children: RKSF2627NNNNNN/H1…); older rows hold KINFF-NNNN
  mode: FfMode
  customerId: string | null
  customerName: string
  origin: string
  destination: string
  incoterm: string
  stage: FfStage
  creditHold: boolean
  // Consolidation (flow 6)
  isConsolParent: boolean
  parentId: string | null // set on child HBLs
  consolClosed: boolean
  // Flow 2 — carrier & pickup
  carrierName: string
  linkedNvoccRef: string | null // internal NVOCC master link
  rateReconfirmed: boolean
  agentId: string | null
  specialHandling: string | null
  pickupProof: boolean
  // Flow 3 — documentation
  siReceived: boolean
  weightVarianceFlagged: boolean
  mblUploaded: boolean
  houseDocStatus: HouseDocStatus
  houseDocVersion: number
  /** goes up with every save of the booking; tells whether somebody else saved it meanwhile. Read only. */
  rowVersion?: number | null
  houseReleaseType: string | null
  // Flow 4 — export & transit
  brokerAssigned: boolean
  exportHold: boolean
  letExportReceived: boolean
  gateInDone: boolean
  vgmDone: boolean
  cutoffMet: boolean | null
  departed: boolean
  transhipmentLegs: number
  // Flow 5 — arrival & delivery
  arrivalNoticeSent: boolean
  importHold: boolean
  outOfCharge: boolean
  ddOutcome: 'None' | 'Customer-billed' | 'Absorbed' | null
  doIssued: boolean
  podCaptured: boolean
  // Financials
  sellAmount: number
  /** Payment terms extended to the customer, capped at 180 days in the
      wizard. Any nonzero value holds the booking for Admin approval —
      same credit-gate mechanism as the sell-amount check, just a second
      trigger for it (see creditHold). Optional/missing on legacy/seed
      records — treat as 0. */
  daysOfCredit?: number
  vendorLines: FfVendorLine[]
  clientInvoiced: boolean
  paid: boolean
  createdAt: string

  /** Booking-detail parity fields (all optional/alphanumeric — additive only,
      mirrors the same fields on `Booking` so the NVOCC-style tabbed detail
      view can be reused for FF shipments). */
  workflowStatus?: BookingWorkflowStatus
  // Container info tab
  containerType?: string
  numberOfContainers?: string
  sizeOfContainer?: string
  sealNo?: string
  customSealNo?: string
  // Product info tab
  commodity?: string
  hsCode?: string
  packages?: string
  packageType?: string
  grossWeightKg?: string
  freightTerms?: string
  hazmatStatus?: HazmatStatus
  hazmatDetails?: Partial<HazmatDetails>
  // Shipment details tab
  vesselName?: string
  voyageNo?: string
  etd?: string
  eta?: string
  terminal?: string
  mblNo?: string
  plannedGateOpen?: string
  plannedGateClose?: string
  plannedSiCutoff?: string
  plannedVgmCutoff?: string
  plannedCyCutoff?: string
  // Agent details tab
  shipper?: string
  consignee?: string
  notifyParty?: string
  originAgentName?: string
  destinationAgentName?: string
  transshipmentAgent?: string
  surveyorName?: string
  /* Forwarding fields (phase 4). Parties and lanes carry an id into the
     shared master as well as the display name, so a shipment stops depending
     on someone typing the same firm the same way twice. */
  bookingPartyId?: string | null
  /** RKS: who sold this booking (required on a new booking; set only at creation here, changed later from the booking page). */
  salesOwnerId?: string | null
  shipperPartyId?: string | null
  consigneePartyId?: string | null
  notifyPartyId?: string | null
  originPortId?: string | null
  destinationPortId?: string | null
  /** An older shipment whose typed lane did not match exactly one port; a person should check it (migration 0145). */
  laneNeedsReview?: boolean
  volumeM3?: number | null
  /** Sea: the carrier's own booking reference. */
  carrierBookingRef?: string | null
  /** Air. */
  awbNo?: string | null
  airline?: string | null
  flightNo?: string | null
  chargeableWeightKg?: number | null
  /** Road. */
  vehicleNo?: string | null
  lrNumber?: string | null

  // Container yard tab
  emptyContainerYardOrigin?: string
  croValidTill?: string
  /** Import: the date the delivery order stops being valid (0681). The bell warns 2 days before. */
  /** The customer's own reference for this booking (F88: it was asked on New booking and never shown again) */
  customerReference?: string | null
  doValidUpto?: string
  /** Real Supabase row id, once persisted — see Booking.dbId for the same pattern. */
  dbId?: string
}

/* ── Customer Management module (CM Requirements v1) ─────────── */

export type CustomerStatus = 'Prospect' | 'Active' | 'On Hold' | 'Inactive' | 'Blacklisted'
export type CustomerRole = 'Shipper' | 'Consignee' | 'Notify Party'
export type BlEditPermission = 'None' | 'Can request edits' | 'Cannot view drafts'
export type CreditHoldPolicy = 'Hard-block' | 'Soft-warn'
export type ScreeningStatus = 'Clear' | 'Flagged' | 'Under Review'

export interface CustomerContact {
  id: string
  name: string
  designation: string
  email: string
  phone: string
  department: 'Commercial' | 'Operations' | 'Finance' | 'Documentation'
  preferredMethod: 'Email' | 'Phone' | 'WhatsApp'
  primary: boolean
}

export interface LaneRate {
  id: string
  origin: string
  destination: string
  mode: string
  rate: number
  currency: 'USD' | 'INR'
  validUntil: string
}

export interface PortalUser {
  id: string
  name: string
  email: string
  role: 'Company Admin' | 'Booking Creator' | 'Viewer-only' | 'Finance-only'
  status: 'Active' | 'Suspended'
  mfaEnabled: boolean
  lastLogin: string | null
}

export type NotificationEvent =
  | 'Booking Confirmed'
  | 'Milestone Updates'
  | 'BL Draft Ready'
  | 'Invoice Generated'
  | 'Payment Reminder'
  | 'Customs Hold'
  | 'Delivery Completed'

export interface NotificationPref {
  event: NotificationEvent
  channels: ('Email' | 'WhatsApp' | 'SMS' | 'In-app')[]
  digest: 'Real-time' | 'Daily digest'
}

export interface KycDoc {
  id: string
  type: 'Registration certificate' | 'Tax certificate' | 'Trade license' | 'Service agreement' | 'Insurance certificate'
  expiry: string
  verified: boolean
}

export interface CustomerRecord {
  id: string // matches booking customerIds (c1…)
  code: string // CUST-00123, immutable
  legalName: string
  displayName: string
  roles: CustomerRole[]
  /** 12 Dec (Siddharth 26): the party's own role tags (parties.roles: Customer, Shipper, Consignee, Notify, Agent ...). */
  tags?: string[]
  /** PAN / GSTIN / country, for the "missing tax id" filter on the one Parties = Customers list. */
  pan?: string | null
  gstin?: string | null
  /** Part E: IEC. 17 Dec: feeds the missing-details chips and column (lib/partyMissing). */
  iec?: string | null
  country?: string | null
  /** The party's own city (parties.city), for the City column on the Customers list. */
  city?: string | null
  /** 17 Dec (SQL 1275): for the missing-details warnings on Parties (lib/partyMissing) */
  state?: string | null
  email?: string | null
  customerType?: string | null
  gstTreatment?: string | null
  gstNoneConfirmedAt?: string | null
  partyType?: string | null
  industry: string
  parentId: string | null // customer group
  taxId: string
  website: string
  billingAddress: string
  status: CustomerStatus
  salesOwner: string
  csRep: string
  source: string
  contacts: CustomerContact[]
  // Commercial terms (§4)
  defaultIncoterm: string
  paymentTerms: string
  creditLimit: number
  creditCurrency: 'USD' | 'INR'
  creditHoldPolicy: CreditHoldPolicy
  laneRates: LaneRate[]
  discountPct: number
  invoicingCurrency: 'USD' | 'INR'
  consolidatedInvoicing: boolean
  autoInvoice: 'Immediate on milestone' | 'Weekly batch'
  sharedCreditPool: boolean // parent groups only
  // Access & portal (§5)
  portalEnabled: boolean
  visNvocc: boolean
  visFf: boolean
  blEditPermission: BlEditPermission
  docDownload: 'All' | 'Invoice' | 'BL' | 'None'
  bookingCreation: boolean
  quoteRequest: boolean
  ipRestriction: boolean
  mfaMandated: boolean
  portalUsers: PortalUser[]
  // Notifications (§6)
  notificationPrefs: NotificationPref[]
  // Compliance (§7) + onboarding gates (§8.1)
  kycDocs: KycDoc[]
  screening: ScreeningStatus
  creditApproved: boolean // or cash-in-advance
  cashInAdvanceOnly: boolean
  salesSignoff: boolean
  pendingCreditRequest: number | null
  blacklistReason: string | null
  createdAt: string
}

/* ── Agent Management module (AM Requirements v1) ────────────── */

export type AgentStatus = 'Prospect' | 'Active' | 'Suspended' | 'Terminated'
export type AgentDirection = 'We are Principal' | 'We are Agent' | 'Both'
export type AgentTypeTag =
  | 'Destination Agent'
  | 'Origin Agent'
  | 'NVOCC Agency Partner'
  | 'Liner Agency Partner'
export type AgentBlEdit = 'Edit live (versioned)' | 'Submit for approval' | 'None'
export type CommissionType = '% of freight' | 'Flat fee per shipment' | 'Tiered by volume'
export type SoaCycle = 'Weekly' | 'Monthly' | 'Per-shipment'

export interface AgentPortalUser {
  id: string
  name: string
  email: string
  role: 'Agent Admin' | 'Booking Creator' | 'Milestone Updater' | 'Viewer-only'
  status: 'Active' | 'Suspended'
  mfaEnabled: boolean
  lastLogin: string | null
}

export interface AgentDocument {
  id: string
  type: 'Agency agreement' | 'IATA certification' | 'FIATA certification' | 'Insurance/bond certificate' | 'Signed SLA'
  expiry: string
  verified: boolean
}

export interface AgentRecord {
  id: string // matches booking agentIds (a1…)
  code: string // AGT-00123, immutable
  legalName: string
  displayName: string
  agentTypes: AgentTypeTag[]
  direction: AgentDirection
  portsCovered: string[]
  taxId: string
  address: string
  status: AgentStatus
  relationshipOwner: string
  contacts: CustomerContact[] // same structure as customer contacts (§3.2)
  // Commercial (§4)
  commissionType: CommissionType
  commissionValue: number // % or flat USD
  commissionTypeReverse: CommissionType | null // second direction when Both
  commissionValueReverse: number | null
  settlementCurrency: 'USD' | 'INR'
  soaCycle: SoaCycle
  settlementTerms: string
  disbursementLimit: number
  pendingCommissionChange: string | null
  // Access & portal (§5)
  portalEnabled: boolean
  scopeRestriction: string // '' = full relationship scope
  createBooking: boolean // only meaningful if direction includes We are Agent
  blEdit: AgentBlEdit
  milestonePerms: ('CAN' | 'DO' | 'POD')[]
  docUpload: boolean
  soaVisibility: boolean
  portalUsers: AgentPortalUser[]
  // Compliance (§7) + onboarding (§9.1)
  documents: AgentDocument[]
  accreditationRequired: boolean
  commercialConfirmed: boolean
  activationRequested: boolean
  // Performance & SLA (§8)
  responseSlaHrs: number
  milestoneSlaHrs: number
  weightOnTime: number
  weightDocAccuracy: number
  weightResponsiveness: number
  autoFlagThreshold: number
  // computed-score demo inputs
  scoreOnTime: number
  scoreDocAccuracy: number
  scoreResponsiveness: number
  performanceFlagged: boolean
  // Settlement (termination gate §9.2)
  soaBalanceUsd: number // 0 = reconciled
  createdAt: string
}

/* ── HR module ───────────────────────────────────────────────── */

export type EmployeeStatus = 'Onboarding' | 'Probation' | 'Active' | 'On Notice' | 'Exited'
export type HrDepartment =
  | 'Operations'
  | 'Documentation'
  | 'Finance'
  | 'BD / Sales'
  | 'MNR'
  | 'HR & Admin'
  | 'Management'
// The four built-in types carry a balance rules (Casual, Sick, Earned) or none (Loss of Pay);
// an Admin can add others in Settings > Option lists, and those carry no balance.
export type LeaveType = 'Casual' | 'Sick' | 'Earned' | 'Loss of Pay' | (string & {})
export type LeaveStatus = 'Pending' | 'Approved' | 'Rejected' | 'Cancelled'

export interface LeaveBalance {
  entitled: number
  used: number
  carriedForward: number // earned leave only
}

export interface LeaveRequest {
  id: string
  employeeId: string
  employeeName: string
  type: LeaveType
  from: string
  to: string
  days: number
  reason: string
  medicalCert: boolean // sick >2 days
  status: LeaveStatus
  lopDays: number // days converted to LOP when balance was short
  requestedAt: string
}

export interface EmployeeDoc {
  id: string
  type: 'Appointment letter' | 'ID proof' | 'PAN' | 'Visa / work permit' | 'Certification'
  expiry: string | null // null = no expiry
  verified: boolean
}

export interface ExitClearance {
  handover: boolean
  assetsReturned: boolean
  financeSettled: boolean
}

export interface Employee {
  id: string
  code: string // EMP-0012, immutable
  name: string
  designation: string
  department: HrDepartment
  email: string
  phone: string
  dateOfJoining: string
  probationEndsAt: string | null
  reportingTo: string | null // employee id
  platformRole: Role // ties HR record to the app's role model
  status: EmployeeStatus
  noticeEndsAt: string | null
  exitClearance: ExitClearance
  // Compensation (Finance/HR visibility only per doc)
  salaryMonthlyInr: number
  // Leave (Indian model: CL 12 / SL 12 / EL 15 + carry-forward)
  leave: {
    casual: LeaveBalance
    sick: LeaveBalance
    earned: LeaveBalance
  }
  documents: EmployeeDoc[]
  createdAt: string
}

export interface PayrollRun {
  id: string
  month: string // '2026-06'
  status: 'Draft' | 'Pending approval' | 'Approved' | 'Paid'
  employees: number
  grossInr: number
  lopDeductionsInr: number
}

export type ChipStatus =
  | 'Booked'
  | 'In Transit'
  | 'Documentation'
  | 'Delivered'
  | 'Arrived'
  | 'Cancelled'
  | 'Draft'
  | 'BL Draft'
  | 'Pending'
  | 'Overdue'

export interface CurrentUser {
  name: string
  role: Role
  roleLabel: string
  avatarInitials: string
}

/** One leg of a multimodal freight shipment (table ff_legs). */
export interface FfLegDraft {
  mode: 'Sea' | 'Air' | 'Road'
  origin: string
  originPortId: string | null
  destination: string
  destinationPortId: string | null
  carrier: string
  vesselOrFlight: string
  etd: string
  eta: string
}
