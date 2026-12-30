/* ── Session data store ──────────────────────────────────────────
   The interactive mock backend. All workflow mutations live here,
   mirroring the actions the Supabase layer will expose later.
   State resets on refresh (same contract as the v5 prototype).  */

import { coalesce, counted, refreshOne, type Reads } from '../lib/coalesce'
import { isStandInNo } from '../lib/containerSlots'
import { plainStepName } from '../lib/stepProgress'
import { loadContainerTypes, loadRequestDates, sortNewestFirst } from '../lib/bookingOrder'
import { numbersInDetails, withContainerNumber } from '../lib/containerNo'
import { create } from 'zustand'
import { toast } from '../components/ui/Toast'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore, assertActiveCompany } from './useAuthStore'
import { takeOffCharge } from '../components/kinetic/klTakeOffCharge'

/** Company wall, second layer: the database rules already scope rows to the active company, and every list also
    asks for it by name, so a stale or shared "active company" can never put the other company's rows on screen. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function forCompany(q: any): any {
  const id = useAuthStore.getState().activeCompanyId
  return id ? q.eq('tenant_id', id) : q
}
import { syncApprovals, markSynced, rowToApproval } from './approvalSync'
import { ffRulesOn } from '../lib/company'
import { docsMissingChanged } from '../lib/docsMissing'
/** Ameya 14 Dec: RKS asks for no approval when a document is uploaded. KR2: the same at Kinetic (RKS rules company). */
function rksDocsFree(): boolean {
  return ffRulesOn(useAuthStore.getState().activeCompanyId)
}
import type {
  ActivityEntry,
  AgentRecord,
  Approval,
  BlFields,
  BlState,
  BlVersion,
  AgentMaster,
  Booking,
  BookingDocument,
  BookingWorkflowStatus,
  DocStatus,
  HazmatDetails,
  HazmatStatus,
  ChargeLine,
  Customer,
  DepotMaster,
  VendorMaster,
  VesselMaster,
  ContainerActivity,
  ContainerActivityMark,
  ContainerLineItem,
  CroDocument,
  CustomerRecord,
  CustomerRole,
  CustomerStatus,
  CreditHoldPolicy,
  BlEditPermission,
  ScreeningStatus,
  DamagePoint,
  Employee,
  FfShipment,
  FfVendorLine,
  FleetContainer,
  Invoice,
  InvoiceStatus,
  LeaveRequest,
  LeaveType,
  MilestoneEntry,
  PayrollRun,
  MnrEstimate,
  MnrPhoto,
  MnrJob,
  MnrOutcome,
  ContainerRecord,
  VesselLeg,
  Party,
  PartyAuthorizedPerson,
  PartyBranch,
  PartyDocument,
  ResponsibleParty,
  Role,
  WarrantyClaimStatus,
} from '../lib/types'
import {
  BOOKING_DOCUMENT_COLUMNS,
  BOOKING_DOCUMENT_LABELS,
  type BookingDocumentField,
} from '../lib/bookingDocumentFields'
import { INSPECTION_CHECKLIST, approverBand, latestEstimate } from '../lib/mnr'
import { mockFleet } from '../mocks/mnrSeed'
import { endAccessFor } from '../lib/endAccess'
import type { FfLegDraft } from '../lib/types'
import { CREDIT_LIMIT_USD, buyTotal, overTolerance } from '../lib/ff'
import { readAll } from '../lib/readAll'
import { balanceFor, daysBetween } from '../lib/hr'
import { toastError } from '../components/ui/Toast'
import { fieldsOf, reasonOf, saveRow, stillShown } from '../lib/rowSave'
import { answerLost, saveOnce, sendTwice } from '../lib/saveOnce'
import {
  mockAgents,
  mockCustomers,
  mockDepots,
  mockVendors,
  mockVessels,
  CONTAINER_TYPES,
} from '../mocks/masters'
import { CONTAINER_ACTIVITY_DEFS } from '../mocks/seed'

let seq = 1000
const uid = (p: string) => `${p}${++seq}`
/* An approval's id is now the primary key of a real row, so it has to be a
   uuid rather than the counter-based id used for things that only ever live
   in the browser. Minted here so the queue on screen and the row in the
   database are the same object from the moment it is raised. */
const apId = () => crypto.randomUUID()
const now = () => new Date().toISOString()

/* ── Supabase mapping (NVOCC pilot only — see supabase/migrations/0005) ──
   The app's Booking.id stays the human bookingRef everywhere (routes,
   charge/milestone lookups); dbId is the real DB uuid, used only to link
   child rows (charges, documents) to the real record. A booking that only
   ever existed in mock data has dbId === undefined. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToParty(row: any): Party {
  return {
    id: row.id,
    code: row.code,
    legalName: row.legal_name,
    displayName: row.display_name,
    partyType: row.party_type,
    roles: row.roles ?? [],
    addressLine: row.address_line,
    city: row.city,
    state: row.state,
    postalCode: row.postal_code,
    country: row.country,
    addressRaw: row.address_raw,
    pan: row.pan,
    gstin: row.gstin,
    iec: row.iec,
    taxId: row.tax_id,
    email: row.email,
    phone: row.phone,
    salesPerson: row.sales_person,
    accountingCode: row.accounting_code,
    partyCodeLegacy: row.party_code_legacy,
    status: row.status,
    isSelf: row.is_self,
    createdAt: row.created_at,
    partyPrefix: row.party_prefix,
    legacyUsername: null,   // F6: the old portal login columns stay in the database but are no longer read
    legacyPassword: null,
    clientCoordinator: row.client_coordinator,
    exporterImporterClass: row.exporter_importer_class,
    exporterImporterType: row.exporter_importer_type,
    typeOfFirm: row.type_of_firm,
    industry: row.industry ?? null,
    msmeType: row.msme_type,
    msmeNo: row.msme_no,
    cin: row.cin,
    tin: row.tin,
    bin: row.bin,
    dobOrIncorporationDate: row.dob_or_incorporation_date,
    remarks: row.remarks,
    partyRole: row.party_role,
    customerType: row.customer_type ?? null,
    gstTreatment: row.gst_treatment ?? null,
    tdsSection: row.tds_section ?? null,
    openingBalance: row.opening_balance == null ? null : Number(row.opening_balance),
    openingBalanceDate: row.opening_balance_date ?? null,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
/* ── Customers: one Parties master, plus a per-company account ──────
   Spec M3. A customer is not a separate record from a party -- it IS a
   party, with commercial terms agreed by one company. So the list is built
   by joining the two, and a party with no account yet simply shows the
   defaults rather than disappearing from the screen. */

/** A party's shipment role, in the vocabulary the Customers screen uses. */
function customerRolesOf(partyRole: string | null): CustomerRole[] {
  if (partyRole === 'Exporter') return ['Shipper']
  if (partyRole === 'Importer') return ['Consignee']
  return ['Shipper']
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toCustomerRecord(party: any, acct: any | undefined): CustomerRecord {
  const a = acct ?? {}
  return {
    id: party.id,
    code: party.code ?? party.party_code_legacy ?? '',
    legalName: party.legal_name ?? '',
    displayName: party.display_name ?? party.legal_name ?? '',
    roles: customerRolesOf(party.party_role ?? null),
    tags: (party.roles as string[] | null) ?? [],
    pan: party.pan ?? null,
    gstin: party.gstin ?? null,
    iec: party.iec ?? null,
    country: party.country ?? null,
    city: party.city ?? null,
    state: party.state ?? null,
    email: party.email ?? null,
    customerType: party.customer_type ?? null,
    gstTreatment: party.gst_treatment ?? null,
    gstNoneConfirmedAt: party.gst_none_confirmed_at ?? null,
    partyType: party.party_type ?? null,
    industry: a.industry ?? '',
    parentId: null,
    taxId: party.gstin ?? party.tax_id ?? '',
    website: '',
    billingAddress: party.address_line ?? party.address_raw ?? '',
    /* The relationship's own status, which is not the same thing as the
       party's Active/Inactive flag: a live firm can be On Hold as a customer
       of one company and fine with the other. Until terms are agreed there is
       no account row, and an existing trading party is not a "Prospect" --
       they are a customer nobody has recorded terms for yet -- so the party's
       own status stands in. */
    status: (a.status ?? (party.status === 'Active' ? 'Active' : 'Inactive')) as CustomerStatus,
    salesOwner: a.sales_owner ?? party.sales_person ?? '',
    csRep: a.cs_rep ?? '',
    source: a.source ?? '',
    contacts: [],
    defaultIncoterm: a.default_incoterm ?? '',
    paymentTerms: a.payment_terms ?? '',
    creditLimit: Number(a.credit_limit ?? 0),
    creditCurrency: (a.credit_currency ?? 'USD') as 'USD' | 'INR',
    creditHoldPolicy: (a.credit_hold_policy ?? 'Hard-block') as CreditHoldPolicy,
    laneRates: [],
    discountPct: Number(a.discount_pct ?? 0),
    invoicingCurrency: (a.invoicing_currency ?? 'USD') as 'USD' | 'INR',
    consolidatedInvoicing: false,
    autoInvoice: 'Immediate on milestone',
    sharedCreditPool: false,
    portalEnabled: a.portal_enabled ?? false,
    visNvocc: a.vis_nvocc ?? true,
    visFf: a.vis_ff ?? true,
    blEditPermission: (a.bl_edit_permission ?? 'Can request edits') as BlEditPermission,
    docDownload: (a.doc_download ?? 'All') as 'All' | 'Invoice' | 'BL' | 'None',
    bookingCreation: a.booking_creation ?? false,
    quoteRequest: a.quote_request ?? false,
    ipRestriction: false,
    mfaMandated: a.mfa_mandated ?? false,
    portalUsers: [],
    notificationPrefs: [],
    kycDocs: [],
    screening: (a.screening ?? 'Clear') as ScreeningStatus,
    creditApproved: a.credit_approved ?? false,
    cashInAdvanceOnly: a.cash_in_advance_only ?? false,
    salesSignoff: a.sales_signoff ?? false,
    pendingCreditRequest: a.pending_credit_request != null ? Number(a.pending_credit_request) : null,
    blacklistReason: a.blacklist_reason ?? null,
    createdAt: party.created_at ?? now(),
  }
}

/** CustomerRecord -> customer_accounts columns, for the fields the table
    actually holds. Anything the UI keeps but the table does not is dropped
    rather than silently half-saved. */
function customerPatchToColumns(patch: Partial<CustomerRecord>): Record<string, unknown> {
  const map: [keyof CustomerRecord, string][] = [
    ['status', 'status'], ['industry', 'industry'], ['salesOwner', 'sales_owner'],
    ['csRep', 'cs_rep'], ['source', 'source'], ['defaultIncoterm', 'default_incoterm'],
    ['paymentTerms', 'payment_terms'], ['creditLimit', 'credit_limit'],
    ['creditCurrency', 'credit_currency'], ['creditHoldPolicy', 'credit_hold_policy'],
    ['discountPct', 'discount_pct'], ['invoicingCurrency', 'invoicing_currency'],
    ['cashInAdvanceOnly', 'cash_in_advance_only'],
    ['pendingCreditRequest', 'pending_credit_request'], ['blacklistReason', 'blacklist_reason'],
    ['portalEnabled', 'portal_enabled'], ['visNvocc', 'vis_nvocc'], ['visFf', 'vis_ff'],
    ['bookingCreation', 'booking_creation'], ['quoteRequest', 'quote_request'],
    ['blEditPermission', 'bl_edit_permission'], ['docDownload', 'doc_download'],
    ['mfaMandated', 'mfa_mandated'], ['screening', 'screening'],
    ['creditApproved', 'credit_approved'], ['salesSignoff', 'sales_signoff'],
  ]
  const cols: Record<string, unknown> = {}
  for (const [field, column] of map) {
    if (field in patch) cols[column] = patch[field]
  }
  return cols
}

function rowToPartyBranch(row: any): PartyBranch {
  return {
    id: row.id,
    partyId: row.party_id,
    addressType: row.address_type,
    srNo: row.sr_no,
    city: row.city,
    address: row.address,
    state: row.state,
    country: row.country,
    postalCode: row.postal_code,
    gstNumber: row.gst_number,
    contactPerson: row.contact_person,
    email: row.email,
    phone: row.phone,
    fax: row.fax,
    bankBranch: row.bank_branch,
    accountType: row.account_type,
    accountNumber: row.account_number,
    ifsc: row.ifsc,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToPartyAuthorizedPerson(row: any): PartyAuthorizedPerson {
  return {
    id: row.id,
    partyId: row.party_id,
    name: row.name,
    designation: row.designation,
    contactNumber: row.contact_number,
    email: row.email,
    location: row.location,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToPartyDocument(row: any): PartyDocument {
  return {
    id: row.id,
    partyId: row.party_id,
    documentName: row.document_name,
    storagePath: row.storage_path,
    uploadedBy: row.uploaded_by,
    uploadedAt: row.uploaded_at,
    fromPortal: row.from_portal === true,
    reviewStatus: row.review_status ?? null,
    reviewNote: row.review_note ?? null,
    docKind: row.doc_kind ?? null,
    expiresOn: row.expires_on ?? null,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToContainer(row: any): ContainerRecord {
  return {
    id: row.id,
    containerNo: row.container_no,
    status: row.status,
    lastActivityDate: row.last_activity_date,
    port: row.port,
    depot: row.depot,
    principal: row.principal,
    owner: row.owner,
    size: row.size,
    containerType: row.container_type,
    isoType: row.iso_type,
    maxGrossWt: row.max_gross_wt === null ? null : Number(row.max_gross_wt),
    tareWeight: row.tare_weight === null ? null : Number(row.tare_weight),
    capacity: row.capacity === null ? null : Number(row.capacity),
    hireStatus: row.hire_status,
    remarks: row.remarks,
    freeDays: row.free_days,
    createdAt: row.created_at,
    reportLocation: row.report_location,
    opStatus: row.op_status,
    manufactureYear: row.manufacture_year ?? null,
    lastCargo: row.last_cargo ?? null,
    plateNo: row.plate_no ?? null,
    inspectionDue: row.inspection_due ?? null,
    onHireDate: row.on_hire_date ?? null,
    offHireDate: row.off_hire_date ?? null,
    perDiem: row.per_diem === null || row.per_diem === undefined ? null : Number(row.per_diem),
    perDiemCurrency: row.per_diem_currency ?? null,
    fleetStatus: row.fleet_status ?? null,
    fleetPort: row.current_port ?? row.port ?? null,
  }
}

function rowToBooking(row: any): Booking {
  return {
    id: row.booking_ref,
    dbId: row.id,
    isTest: row.is_test ?? false,
    bookingRef: row.booking_ref,
    module: row.module,
    direction: row.direction,
    crossTrade: row.cross_trade ?? false,
    bookingPartyId: row.booking_party_id,
    bookingPartyName: row.booking_party_name,
    bookingDate: row.booking_date,
    principal: row.principal,
    shipper: row.shipper,
    consignee: row.consignee,
    notifyParty: row.notify_party,
    consigneeToOrder: row.consignee_to_order ?? false,
    notifySameAsConsignee: row.notify_same_as_consignee ?? false,
    originAgentId: row.origin_agent_id,
    destinationAgentId: row.destination_agent_id,
    transshipmentAgent: row.transshipment_agent ?? undefined,
    emptyContainerYardOrigin: row.empty_container_yard_origin ?? undefined,
    emptyContainerYardDestination: row.empty_container_yard_destination ?? undefined,
    freeDaysOrigin: row.free_days_origin,
    freeDaysDest: row.free_days_dest,
    freeDays: row.free_days ?? null,
    freeDaysCheckedAt: row.free_days_checked_at ?? null,
    transitTime: row.transit_time,
    vesselId: row.vessel_id,
    vesselName: row.vessel_name,
    voyageNo: row.voyage_no,
    portOfReceipt: row.port_of_receipt ?? undefined,
    pol: row.pol,
    pod: row.pod,
    finalPlaceOfDischarge: row.final_place_of_discharge ?? undefined,
    transhipment: row.transhipment ?? undefined,
    etd: row.etd,
    eta: row.eta,
    freightTerms: row.freight_terms,
    surveyorId: row.surveyor_id,
    emptyYardId: row.empty_yard_id,
    terminal: row.terminal ?? undefined,
    mblNo: row.mbl_no ?? undefined,
    plannedGateOpen: row.planned_gate_open ?? undefined,
    plannedGateClose: row.planned_gate_close ?? undefined,
    plannedSiCutoff: row.planned_si_cutoff ?? undefined,
    plannedVgmCutoff: row.planned_vgm_cutoff ?? undefined,
    plannedCyCutoff: row.planned_cy_cutoff ?? undefined,
    vesselLegs: row.vessel_legs ?? undefined,
    voyageId: row.voyage_id ?? null,
    containerType: row.container_type,
    containerQty: row.container_qty,
    containerNos: ((row.container_nos ?? []) as string[]).filter((n) => !isStandInNo(n)),
    commodity: row.commodity,
    hsCode: row.hs_code,
    packages: row.packages,
    packageType: row.package_type,
    grossWeightKg: row.gross_weight_kg,
    sealNo: row.seal_no,
    numberOfContainers: row.number_of_containers ?? undefined,
    sizeOfContainer: row.size_of_container ?? undefined,
    customSealNo: row.custom_seal_no ?? undefined,
    containerDetails: row.container_details ?? undefined,
    hazmatStatus: row.hazmat_status ?? undefined,
    hazmatDetails: row.hazmat_details ?? undefined,
    preCarriageBy: row.pre_carriage_by ?? undefined,
    freightPayableAt: row.freight_payable_at ?? undefined,
    measurementM3: row.measurement_m3 ?? undefined,
    otherParticulars: row.other_particulars ?? undefined,
    cargoDescription: row.cargo_description ?? undefined,
    customerReference: row.customer_reference ?? undefined,
    shippingLine: row.shipping_line ?? undefined,
    shipmentType: row.shipment_type ?? undefined,
    shipmentTerms: row.shipment_terms ?? undefined,
    cfs: row.cfs ?? undefined,
    netWeightKg: row.net_weight_kg ?? undefined,
    shippedOnBoard: row.shipped_on_board ?? undefined,
    hblDate: row.hbl_date ?? undefined,
    mblDate: row.mbl_date ?? undefined,
    igmNo: row.igm_no ?? undefined,
    igmDate: row.igm_date ?? undefined,
    itemNumber: row.item_number ?? undefined,
    arrivalDate: row.arrival_date ?? undefined,
    chaId: row.cha_id ?? undefined,
    destuffingType: row.destuffing_type ?? undefined,
    placeOfSurvey: row.place_of_survey ?? undefined,
    doNumber: row.do_number ?? undefined,
    doTo: row.do_to ?? undefined,
    doValidUpto: row.do_valid_upto ?? undefined,
    doType: row.do_type ?? undefined,
    returnDepotId: row.return_depot_id ?? undefined,
    croValidTill: row.cro_valid_till ?? undefined,
    costingLater: row.costing_later ?? false,
    cargoClass: row.cargo_class ?? 'General',
    reeferSetTempC: row.reefer_set_temp_c ?? null,
    reeferVentilation: row.reefer_ventilation ?? undefined,
    reeferHumidityPct: row.reefer_humidity_pct ?? null,
    reeferGenset: row.reefer_genset ?? false,
    reeferPretripDone: row.reefer_pretrip_done ?? false,
    leoDate: row.leo_date ?? undefined,
    sbPortCode: row.sb_port_code ?? undefined,
    rolledCount: row.rolled_count ?? 0,
    oogEquipment: row.oog_equipment ?? undefined,
    afRequired: row.af_required ?? false,
    afCountry: row.af_country ?? undefined,
    afRef: row.af_ref ?? undefined,
    afDate: row.af_date ?? undefined,
    oversizeLengthCm: row.oversize_length_cm ?? null,
    oversizeWidthCm: row.oversize_width_cm ?? null,
    oversizeHeightCm: row.oversize_height_cm ?? null,
    overHeight: row.over_height ?? false,
    overWidth: row.over_width ?? false,
    sbNumber: row.sb_number ?? undefined,
    sbDate: row.sb_date ?? undefined,
    depotId: row.depot_id ?? undefined,
    podAgentId: row.pod_agent_id ?? undefined,
    surveyorRefId: row.surveyor_ref_id ?? undefined,
    hblNo: row.hbl_no,
    cancelled: row.cancelled,
    createdAt: row.created_at,
    workflowStatus: row.workflow_status ?? undefined,
  }
}

function bookingToInsertRow(b: Booking) {
  return {
    booking_ref: b.bookingRef,
    module: b.module,
    direction: b.direction,
    cross_trade: !!b.crossTrade,
    booking_party_id: b.bookingPartyId,
    booking_party_name: b.bookingPartyName,
    booking_date: b.bookingDate || null,
    principal: b.principal,
    shipper: b.shipper,
    consignee: b.consignee,
    notify_party: b.notifyParty,
    origin_agent_id: b.originAgentId,
    destination_agent_id: b.destinationAgentId,
    transshipment_agent: b.transshipmentAgent ?? null,
    empty_container_yard_origin: b.emptyContainerYardOrigin ?? null,
    empty_container_yard_destination: b.emptyContainerYardDestination ?? null,
    free_days_origin: b.freeDaysOrigin,
    free_days_dest: b.freeDaysDest,
    transit_time: b.transitTime,
    vessel_id: b.vesselId,
    vessel_name: b.vesselName,
    voyage_no: b.voyageNo,
    port_of_receipt: b.portOfReceipt ?? null,
    pol: b.pol,
    pod: b.pod,
    final_place_of_discharge: b.finalPlaceOfDischarge ?? null,
    etd: b.etd || null,
    eta: b.eta || null,
    freight_terms: b.freightTerms,
    surveyor_id: b.surveyorId,
    empty_yard_id: b.emptyYardId,
    terminal: b.terminal ?? null,
    mbl_no: b.mblNo ?? null,
    planned_gate_open: b.plannedGateOpen || null,
    planned_gate_close: b.plannedGateClose || null,
    planned_si_cutoff: b.plannedSiCutoff || null,
    planned_vgm_cutoff: b.plannedVgmCutoff || null,
    planned_cy_cutoff: b.plannedCyCutoff || null,
    container_type: b.containerType,
    container_qty: b.containerQty,
    container_nos: b.containerNos,
    commodity: b.commodity,
    hs_code: b.hsCode,
    packages: b.packages,
    package_type: b.packageType,
    gross_weight_kg: b.grossWeightKg,
    seal_no: b.sealNo,
    number_of_containers: b.numberOfContainers ?? null,
    size_of_container: b.sizeOfContainer ?? null,
    custom_seal_no: b.customSealNo ?? null,
    container_details: b.containerDetails ?? null,
    hazmat_status: b.hazmatStatus ?? 'Non-Haz',
    hazmat_details: b.hazmatDetails ?? null,
    pre_carriage_by: b.preCarriageBy ?? null,
    freight_payable_at: b.freightPayableAt ?? null,
    measurement_m3: b.measurementM3 ?? null,
    other_particulars: b.otherParticulars ?? null,
    cargo_description: b.cargoDescription ?? null,
    customer_reference: b.customerReference ?? null,
    shipping_line: b.shippingLine ?? null,
    shipment_type: b.shipmentType ?? null,
    shipment_terms: b.shipmentTerms ?? null,
    cfs: b.cfs ?? null,
    net_weight_kg: b.netWeightKg ?? null,
    shipped_on_board: b.shippedOnBoard || null,
    hbl_date: b.hblDate || null,
    mbl_date: b.mblDate || null,
    igm_no: b.igmNo ?? null,
    igm_date: b.igmDate || null,
    item_number: b.itemNumber ?? null,
    arrival_date: b.arrivalDate || null,
    cha_id: b.chaId || null,
    destuffing_type: b.destuffingType ?? null,
    place_of_survey: b.placeOfSurvey ?? null,
    do_number: b.doNumber ?? null,
    do_to: b.doTo ?? null,
    do_valid_upto: b.doValidUpto || null,
    do_type: b.doType ?? null,
    return_depot_id: b.returnDepotId || null,
    cro_valid_till: b.croValidTill || null,
    costing_later: b.costingLater ?? false,
    cargo_class: b.cargoClass ?? 'General',
    reefer_set_temp_c: b.reeferSetTempC ?? null,
    reefer_ventilation: b.reeferVentilation ?? null,
    reefer_humidity_pct: b.reeferHumidityPct ?? null,
    reefer_genset: b.reeferGenset ?? false,
    reefer_pretrip_done: b.reeferPretripDone ?? false,
    leo_date: b.leoDate || null,
    sb_port_code: b.sbPortCode ?? null,
    oog_equipment: b.oogEquipment ?? null,
    af_required: b.afRequired ?? false,
    af_country: b.afCountry ?? null,
    af_ref: b.afRef ?? null,
    af_date: b.afDate || null,
    oversize_length_cm: b.oversizeLengthCm ?? null,
    oversize_width_cm: b.oversizeWidthCm ?? null,
    oversize_height_cm: b.oversizeHeightCm ?? null,
    over_height: b.overHeight ?? false,
    over_width: b.overWidth ?? false,
    sb_number: b.sbNumber ?? null,
    sb_date: b.sbDate || null,
    depot_id: b.depotId || null,
    pod_agent_id: b.podAgentId || null,
    surveyor_ref_id: b.surveyorRefId || null,
    hbl_no: b.hblNo,
    cancelled: b.cancelled,
    workflow_status: b.workflowStatus ?? 'Booked',
  }
}

/* ── Supabase persistence helpers ─────────────────────────────────
   Every one of these is a no-op if dbId is undefined (a demo/mock
   booking that was never actually created via createBooking) — local
   state still updates as before either way, this only adds the
   background DB write for real bookings. Errors are logged, never
   thrown — a failed background sync shouldn't break the UI action
   that already completed locally. */

/** A background save that failed is said on screen; before, it was only written to the console and the change looked saved. */
function saveFailed(label: string, error: unknown) {
  console.error(label, error)
  toastError('Your last change was not saved. Reload the page to see what is saved, then try again.')
}
/** kr/019: the same, once the screen shows the saved value again. `what` is the field or step in plain words; empty when the text names it. */
function putBackAndSay(label: string, what: string, text: string) {
  console.error(label, text)
  toastError(`Not saved: ${what ? `${what}. ` : ''}${text.replace(/^./, (c) => c.toUpperCase())}${what ? ' The screen shows the saved value again.' : ''}`)
}
const camel = (column: string) => column.replace(/_([a-z0-9])/g, (_, x: string) => x.toUpperCase())
const inWords = (key: string) => key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
type Loose = Record<string, unknown>

/** Runs a save; when it is refused, `back` puts the screen as it was. */
function saveOrPutBack(label: string, what: string, save: () => PromiseLike<{ error: { message?: string; code?: string } | null }>, back: () => void) {
  void (async () => {
    const { error } = await Promise.resolve(save()).catch((e: Error) => ({ error: { message: e.message } }))
    if (!error) return
    back()
    putBackAndSay(label, what, reasonOf(error))
  })()
}
/** The rows of one list that belong to this booking, as they are now; the returned function puts them back. */
function keep<K extends 'milestones' | 'cros' | 'blStates' | 'documents'>(list: K, mine: (row: DataState[K][number]) => boolean): () => void {
  const rows = useDataStore.getState()[list] as DataState[K][number][], was = rows.filter(mine)
  return () => useDataStore.setState((s) => ({ [list]: [...(s[list] as DataState[K][number][]).filter((x) => !mine(x)), ...was] }) as unknown as Partial<DataState>)
}
const refOf = (dbId: string) => useDataStore.getState().bookings.find((b) => b.dbId === dbId)?.id ?? ''

function findDbId(bookings: Booking[], bookingId: string): string | undefined {
  return bookings.find((b) => b.id === bookingId)?.dbId
}

function persistBookingUpdate(dbId: string | undefined, patch: Record<string, unknown>, label: string, check = true) {
  if (!dbId) return
  const was = useDataStore.getState().bookings.find((b) => b.dbId === dbId) as unknown as Loose | undefined
  void saveRow({
    row: `bookings:${dbId}`, patch, check: check && !!was, was: (c) => was?.[camel(c)],
    read: async () => {
      const { data, error } = await supabase.from('bookings').select('*').eq('id', dbId).maybeSingle()
      const b = data ? rowToBooking(data) as unknown as Loose : null
      return { error, now: b && { version: Number(data.version), seen: (c) => b[camel(c)] } }
    },
    write: async (version) => {
      const { data, error } = await supabase.from('bookings').update(patch).eq('id', dbId).eq('version', version).select('version')
      return { error, version: data?.[0]?.version ?? null }
    },
  }).then((r) => {
    if (!r.ok && was) useDataStore.setState((s) => ({ bookings: s.bookings.map((b) => (b.dbId === dbId ? { ...b, ...oldValues(was, patch, b) } : b)) }))
    if (r.readAgain) void useDataStore.getState().refreshBooking(dbId)
    if (!r.ok) putBackAndSay(label, r.clash ? '' : fieldsOf(patch), r.text)
  })
}
const oldValues = (was: Loose, patch: Loose, now: object) => Object.fromEntries(stillShown(patch, (c) => (now as Loose)[camel(c)]).map(camel).filter((k) => k in was).map((k) => [k, was[k]]))

function persistMilestoneUpsert(
  dbId: string | undefined,
  key: string,
  completedAt: string | null,
  completedBy: string | null,
) {
  if (!dbId) return
  saveOrPutBack('markMilestone', inWords(key), () => supabase
      .from('booking_milestones')
      .upsert({ booking_id: dbId, key, completed_at: completedAt, completed_by: completedBy }, { onConflict: 'booking_id,key' }), keep('milestones', (m) => m.key === key && m.bookingId === refOf(dbId)))
}

function persistContainerActivityUpsert(dbId: string | undefined, key: string, completedAt: string | null) {
  if (!dbId) return
  const def = CONTAINER_ACTIVITY_DEFS.find((d) => d.key === key)
  saveOrPutBack('markContainerActivity', def?.label ?? inWords(key), () => supabase.from('container_activities').upsert(
      { booking_id: dbId, key, completed_at: completedAt, label: def?.label ?? null, section: def?.section ?? null },
      { onConflict: 'booking_id,key' },
    ), (() => {
    const ref = refOf(dbId), was = useDataStore.getState().containerActivities[ref]?.find((a) => a.key === key)?.completedAt ?? null
    return () => useDataStore.setState((s) => ({ containerActivities: { ...s.containerActivities, [ref]: (s.containerActivities[ref] ?? []).map((a) => (a.key === key ? { ...a, completedAt: was } : a)) } }))
  })())
}

function persistContainerActivityMarkUpsert(
  dbId: string | undefined,
  key: string,
  containerNo: string,
  completedAt: string | null,
  markedBy?: string,
) {
  if (!dbId) return
  saveOrPutBack('markContainerActivityForContainer', `${inWords(key)}, ${containerNo}`, () => supabase.from('container_activity_marks').upsert(
      { booking_id: dbId, key, container_no: containerNo, completed_at: completedAt, marked_by: markedBy ?? null },
      { onConflict: 'booking_id,key,container_no' },
    ), (() => {
    const ref = refOf(dbId), mine = (m: ContainerActivityMark) => m.key === key && m.containerNo === containerNo
    const was = (useDataStore.getState().containerActivityMarks[ref] ?? []).filter(mine)
    return () => useDataStore.setState((s) => ({ containerActivityMarks: { ...s.containerActivityMarks, [ref]: [...(s.containerActivityMarks[ref] ?? []).filter((m) => !mine(m)), ...was] } }))
  })())
}

function persistBlVersionInsert(dbId: string | undefined, version: BlVersion) {
  if (!dbId) return
  ;(async () => {
    const { error } = await supabase.from('bl_versions').insert({
      booking_id: dbId,
      version: version.version,
      fields: version.fields,
      edited_by: version.editedBy,
      edited_by_role: version.editedByRole,
      amendment: version.amendment,
    })
    if (error) saveFailed('saveBl: failed to persist version', error)
  })()
}

function persistBlStateUpsert(
  dbId: string | undefined,
  lifecycle: string,
  releaseType: string | null,
  currentFields: BlFields,
) {
  if (!dbId) return
  ;(async () => {
    // Writes the booking's HOUSE BL. A booking can now carry several BLs
    // (migration 0088), and this path -- the customer/ops field edit -- always
    // concerns the house document; the Master is internal and edited from the
    // BL screen itself. bl_state is no longer written: it was keyed one-to-one
    // by booking and keeping both in step would be two sources of truth.
    const { data: house } = await supabase
      .from('bls')
      .select('id')
      .eq('booking_id', dbId)
      .eq('role', 'House')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (!house) return
    const { error } = await supabase
      .from('bls')
      .update({ lifecycle, release_type: releaseType, current_fields: currentFields })
      .eq('id', (house as { id: string }).id)
    if (error) saveFailed('saveBl: failed to persist the house BL', error)
  })()
}

function persistBlStatePatch(dbId: string | undefined, patch: Record<string, unknown>, label: string) {
  if (!dbId) return
  saveOrPutBack(label, 'BL status', () => supabase
      .from('bls')
      .update(patch)
      .eq('booking_id', dbId)
      .eq('role', 'House'), keep('blStates', (b) => b.bookingId === refOf(dbId)))
}

function persistCroInsert(dbId: string | undefined, validUntil: string | null) {
  if (!dbId) return
  ;(async () => {
    const { error } = await supabase
      .from('cro_documents')
      .insert({ booking_id: dbId, status: 'Issued', container_no: null, issued_at: now(), valid_until: validUntil })
    if (error) saveFailed('generateCro: failed to persist', error)
    const { error: docErr } = await supabase
      .from('booking_documents')
      .insert({ booking_id: dbId, doc_type: 'CRO', status: 'uploaded', uploaded_by: 'MNR', uploaded_at: now() })
    if (docErr) saveFailed('generateCro: failed to persist CRO document row', docErr)
  })()
}

function persistCroUpdate(dbId: string | undefined, status: string, containerNo: string | null) {
  if (!dbId) return
  saveOrPutBack('croPickup', 'Pickup order', () => supabase
      .from('cro_documents')
      .update({ status, container_no: containerNo })
      .eq('booking_id', dbId), keep('cros', (c) => c.bookingId === refOf(dbId)))
}

function persistCroValidity(dbId: string | undefined, validUntil: string | null) {
  if (!dbId) return
  saveOrPutBack('updateCroValidity', 'Pickup order validity', () => supabase
      .from('cro_documents')
      .update({ valid_until: validUntil })
      .eq('booking_id', dbId), keep('cros', (c) => c.bookingId === refOf(dbId)))
}

function persistDocumentInsert(dbId: string | undefined, docType: string, uploadedBy: string) {
  if (!dbId) return
  saveOrPutBack('uploadDocument', docType, () => supabase
      .from('booking_documents')
      .insert({ booking_id: dbId, doc_type: docType, status: 'uploaded', uploaded_by: uploadedBy, uploaded_at: now() }), keep('documents', (d) => d.bookingId === refOf(dbId)))
}

/* ── FF (Freight Forwarding) Supabase mapping — see supabase/migrations/0008.
   Same id/dbId split as Booking: FfShipment.id stays the human `ref`
   everywhere in the app, dbId is the real DB uuid. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToFfShipment(row: any): FfShipment {
  return {
    isTest: row.is_test ?? false,
    bookingType: row.booking_type ?? null,
    hblNo: row.hbl_no ?? null,
    igmNo: row.igm_no ?? null,
    igmDate: row.igm_date ?? null,
    igmItemNo: row.igm_item_no ?? null,
    freeDays: row.free_days ?? null,
    netWeightKg: row.net_weight_kg ?? null,
    blDate: row.bl_date ?? null,
    mblDate: row.mbl_date ?? null,
    hblDate: row.hbl_date ?? null,
    chaId: row.cha_id ?? null,
    chaName: row.cha_name ?? null,
    cfsId: row.cfs_id ?? null,
    cfsName: row.cfs_name ?? null,
    fpod: row.fpod ?? null,
    fpodPortId: row.fpod_port_id ?? null,
    fpodEta: row.fpod_eta ?? null,
    coLoader: row.co_loader ?? null,
    dsrBookingRequestSent: row.dsr_booking_request_sent ?? null,
    dsrBookingConfirmed: row.dsr_booking_confirmed ?? null,
    dsrSiDraft: row.dsr_si_draft ?? null,
    dsrSiConfirmed: row.dsr_si_confirmed ?? null,
    dsrBlfinalConfirmed: row.dsr_blfinal_confirmed ?? null,
    dsrOnBoard: row.dsr_on_board ?? null,
    dsrActualArrival: row.dsr_actual_arrival ?? null,
    dsrCfsNomination: row.dsr_cfs_nomination ?? null,
    dsrOdex: row.dsr_odex ?? null,
    dsrPortOut: row.dsr_port_out ?? null,
    dsrEmptyDropoff: row.dsr_empty_dropoff ?? null,
    dsrEmptyPickup: row.dsr_empty_pickup ?? null,
    dsrDocsReceived: row.dsr_docs_received ?? null,
    dsrBlDraft: row.dsr_bl_draft ?? null,
    dsrBlConfirm: row.dsr_bl_confirm ?? null,
    onHold: !!row.on_hold,
    remark: row.remark ?? null,
    holdReason: row.hold_reason ?? null,
    reusedAt: row.reused_at ?? null,
    cancelledReason: row.cancelled_reason ?? null,
    msdsPath: row.msds_path ?? null,
    unNumber: row.un_number ?? null,
    imoClass: row.imo_class ?? null,
    customsDocNo: row.customs_doc_no ?? null,
    customsDocDate: row.customs_doc_date ?? null,
    ciPath: row.ci_path ?? null,
    ciReceived: !!row.ci_received,
    plPath: row.pl_path ?? null,
    plReceived: !!row.pl_received,
    // 40 / 53 / 152: stage and step labels never carry "(optional)"
    lcNext: row.lc_next ? plainStepName(row.lc_next) : null,
    lcStage: row.lc_stage ? plainStepName(row.lc_stage) : null,
    lcDone: row.lc_done ?? 0,
    lcTotal: row.lc_total ?? 0,
    lcClosed: row.lc_closed ?? false,
    lcLastStep: row.lc_last_step ? plainStepName(row.lc_last_step) : null,
    lcLastDate: row.lc_last_date ?? null,
    lcLastBy: row.lc_last_by ?? null,
    portOfLoading: row.port_of_loading ?? null,
    portOfLoadingId: row.port_of_loading_id ?? null,
    polEta: row.pol_eta ?? null,
    polEtd: row.pol_etd ?? null,
    podEta: row.pod_eta ?? null,
    lineId: row.line_id ?? null,
    lineName: row.line_name ?? null,
    lineBookingNo: row.line_booking_no ?? null,
    agentRef: row.agent_ref ?? null,
    agentName: row.agent_name ?? null,
    agentBookingNo: row.agent_booking_no ?? null,
    hblFreightTerms: row.hbl_freight_terms ?? null,
    mblFreightTerms: row.mbl_freight_terms ?? null,
    bookingPartyId: row.booking_party_id ?? null,
    shipperPartyId: row.shipper_party_id ?? null,
    consigneePartyId: row.consignee_party_id ?? null,
    notifyPartyId: row.notify_party_id ?? null,
    originPortId: row.origin_port_id ?? null,
    destinationPortId: row.destination_port_id ?? null,
    laneNeedsReview: row.lane_needs_review ?? false,
    volumeM3: row.volume_m3 ?? null,
    carrierBookingRef: row.carrier_booking_ref ?? null,
    awbNo: row.awb_no ?? null,
    airline: row.airline ?? null,
    flightNo: row.flight_no ?? null,
    chargeableWeightKg: row.chargeable_weight_kg ?? null,
    vehicleNo: row.vehicle_no ?? null,
    lrNumber: row.lr_number ?? null,
    id: row.ref,
    dbId: row.id,
    ref: row.ref,
    mode: row.mode,
    customerId: row.customer_id,
    customerName: row.customer_name,
    origin: row.origin,
    destination: row.destination,
    incoterm: row.incoterm,
    stage: row.stage,
    creditHold: row.credit_hold,
    isConsolParent: row.is_consol_parent,
    parentId: null, // resolved client-side below once all rows are loaded
    consolClosed: row.consol_closed,
    carrierName: row.carrier_name,
    linkedNvoccRef: row.linked_nvocc_ref,
    rateReconfirmed: row.rate_reconfirmed,
    agentId: row.agent_id,
    specialHandling: row.special_handling ?? null,
    pickupProof: row.pickup_proof,
    siReceived: row.si_received,
    weightVarianceFlagged: row.weight_variance_flagged,
    mblUploaded: row.mbl_uploaded,
    houseDocStatus: row.house_doc_status,
    houseDocVersion: row.house_doc_version,
    rowVersion: row.version ?? null,
    houseReleaseType: row.house_release_type,
    brokerAssigned: row.broker_assigned,
    exportHold: row.export_hold,
    letExportReceived: row.let_export_received,
    gateInDone: row.gate_in_done,
    vgmDone: row.vgm_done,
    cutoffMet: row.cutoff_met,
    departed: row.departed,
    transhipmentLegs: row.transhipment_legs,
    arrivalNoticeSent: row.arrival_notice_sent,
    importHold: row.import_hold,
    outOfCharge: row.out_of_charge,
    ddOutcome: row.dd_outcome,
    doIssued: row.do_issued,
    podCaptured: row.pod_captured,
    sellAmount: row.sell_amount ?? 0, // blank for staff since 0831
    daysOfCredit: row.days_of_credit ?? undefined,
    vendorLines: [], // fetched/merged separately (ff_vendor_lines)
    clientInvoiced: row.client_invoiced,
    paid: row.paid,
    createdAt: row.created_at,
    workflowStatus: row.workflow_status ?? undefined,
    containerType: row.container_type ?? undefined,
    numberOfContainers: row.number_of_containers ?? undefined,
    sizeOfContainer: row.size_of_container ?? undefined,
    sealNo: row.seal_no ?? undefined,
    customSealNo: row.custom_seal_no ?? undefined,
    commodity: row.commodity ?? undefined,
    hsCode: row.hs_code ?? undefined,
    packages: row.packages ?? undefined,
    packageType: row.package_type ?? undefined,
    grossWeightKg: row.gross_weight_kg ?? undefined,
    freightTerms: row.freight_terms ?? undefined,
    hazmatStatus: row.hazmat_status ?? undefined,
    hazmatDetails: row.hazmat_details ?? undefined,
    vesselName: row.vessel_name ?? undefined,
    voyageNo: row.voyage_no ?? undefined,
    etd: row.etd ?? undefined,
    eta: row.eta ?? undefined,
    terminal: row.terminal ?? undefined,
    mblNo: row.mbl_no ?? undefined,
    plannedGateOpen: row.planned_gate_open ?? undefined,
    plannedGateClose: row.planned_gate_close ?? undefined,
    plannedSiCutoff: row.planned_si_cutoff ?? undefined,
    plannedVgmCutoff: row.planned_vgm_cutoff ?? undefined,
    plannedCyCutoff: row.planned_cy_cutoff ?? undefined,
    shipper: row.shipper ?? undefined,
    consignee: row.consignee ?? undefined,
    notifyParty: row.notify_party ?? undefined,
    originAgentName: row.origin_agent_name ?? undefined,
    destinationAgentName: row.destination_agent_name ?? undefined,
    transshipmentAgent: row.transshipment_agent ?? undefined,
    surveyorName: row.surveyor_name ?? undefined,
    emptyContainerYardOrigin: row.empty_container_yard_origin ?? undefined,
    croValidTill: row.cro_valid_till ?? undefined,
    customerReference: row.customer_reference ?? null,
    doValidUpto: row.do_valid_upto ?? undefined,
    vesselId: row.vessel_id ?? null,
    voyageId: row.voyage_id ?? null,
    masterRepick: row.master_repick ?? [],
    closedAt: row.closed_at ?? null,
    closedBy: row.closed_by ?? null,
    reopenUntil: row.reopen_until ?? null,
  }
}

function ffShipmentToInsertRow(s: FfShipment) {
  const forwarding = {
    booking_type: s.bookingType ?? null,
    port_of_loading: s.portOfLoading ?? null,
    port_of_loading_id: s.portOfLoadingId ?? null,
    pol_eta: s.polEta || null,
    pol_etd: s.polEtd || null,
    pod_eta: s.podEta || null,
    line_id: s.lineId ?? null,
    line_name: s.lineName ?? null,
    line_booking_no: s.lineBookingNo ?? null,
    agent_ref: s.agentRef ?? null,
    agent_name: s.agentName ?? null,
    agent_booking_no: s.agentBookingNo ?? null,
    hbl_freight_terms: s.hblFreightTerms ?? null,
    mbl_freight_terms: s.mblFreightTerms ?? null,
    commodity: s.commodity ?? null,
    hs_code: s.hsCode ?? null,
    packages: s.packages ?? null,
    package_type: s.packageType ?? null,
    gross_weight_kg: s.grossWeightKg ?? null,
    ...(s.netWeightKg !== undefined ? { net_weight_kg: s.netWeightKg } : {}),
    ...(s.hazmatStatus ? { hazmat_status: s.hazmatStatus } : {}),
    vessel_name: s.vesselName ?? null,
    ...(s.terminal !== undefined ? { terminal: s.terminal } : {}),
    ...(s.vesselId !== undefined ? { vessel_id: s.vesselId } : {}),
    ...(s.voyageId !== undefined ? { voyage_id: s.voyageId } : {}),
    voyage_no: s.voyageNo ?? null,
    booking_party_id: s.bookingPartyId ?? null,
    ...(s.salesOwnerId ? { sales_owner_id: s.salesOwnerId } : {}),
    shipper: s.shipper?.trim() || null, // the names go along with the links: the overview, the lists and the exports read them
    consignee: s.consignee?.trim() || null,
    shipper_party_id: s.shipperPartyId ?? null,
    consignee_party_id: s.consigneePartyId ?? null,
    notify_party_id: s.notifyPartyId ?? null,
    origin_port_id: s.originPortId ?? null,
    destination_port_id: s.destinationPortId ?? null,
    ...(s.fpod !== undefined ? { fpod: s.fpod || null, fpod_port_id: s.fpodPortId ?? null } : {}),
    volume_m3: s.volumeM3 ?? null,
    carrier_booking_ref: s.carrierBookingRef ?? null,
    awb_no: s.awbNo ?? null,
    airline: s.airline ?? null,
    flight_no: s.flightNo ?? null,
    chargeable_weight_kg: s.chargeableWeightKg ?? null,
    vehicle_no: s.vehicleNo ?? null,
    lr_number: s.lrNumber ?? null,
  }
  return {
    // The company the booking belongs to is the ACTIVE one. The column's own default is the oldest company (Kinetic), so
    // without this an RKS booking was refused (or filed under Kinetic).
    ...(useAuthStore.getState().activeCompanyId ? { tenant_id: useAuthStore.getState().activeCompanyId } : {}),
    ref: s.ref,
    mode: s.mode,
    customer_id: s.customerId,
    customer_name: s.customerName,
    origin: s.origin,
    destination: s.destination,
    incoterm: s.incoterm,
    stage: s.stage,
    credit_hold: s.creditHold,
    is_consol_parent: s.isConsolParent,
    consol_closed: s.consolClosed,
    carrier_name: s.carrierName,
    linked_nvocc_ref: s.linkedNvoccRef,
    rate_reconfirmed: s.rateReconfirmed,
    agent_id: s.agentId,
    special_handling: s.specialHandling ?? null,
    pickup_proof: s.pickupProof,
    si_received: s.siReceived,
    weight_variance_flagged: s.weightVarianceFlagged,
    mbl_uploaded: s.mblUploaded,
    house_doc_status: s.houseDocStatus,
    house_doc_version: s.houseDocVersion,
    house_release_type: s.houseReleaseType,
    broker_assigned: s.brokerAssigned,
    export_hold: s.exportHold,
    let_export_received: s.letExportReceived,
    gate_in_done: s.gateInDone,
    vgm_done: s.vgmDone,
    cutoff_met: s.cutoffMet,
    departed: s.departed,
    transhipment_legs: s.transhipmentLegs,
    arrival_notice_sent: s.arrivalNoticeSent,
    import_hold: s.importHold,
    out_of_charge: s.outOfCharge,
    dd_outcome: s.ddOutcome,
    do_issued: s.doIssued,
    pod_captured: s.podCaptured,
    sell_amount: s.sellAmount,
    days_of_credit: s.daysOfCredit ?? 0,
    client_invoiced: s.clientInvoiced,
    paid: s.paid,
    ...forwarding,
  }
}

/* ── FF persistence helpers — same no-op-if-no-dbId contract as the
   NVOCC ones above. */

function findFfDbId(ffShipments: FfShipment[], shipmentId: string): string | undefined {
  return ffShipments.find((f) => f.id === shipmentId)?.dbId
}

function persistFfUpdate(dbId: string | undefined, patch: Record<string, unknown>, label: string, check = true) {
  if (!dbId) return
  const was = useDataStore.getState().ffShipments.find((f) => f.dbId === dbId) as unknown as Loose | undefined
  void saveRow({
    row: `ff_shipments:${dbId}`, patch, check: check && !!was, was: (c) => was?.[camel(c)],
    read: async () => {
      // through the read that hides the sell from those who may not see it, the same one the screen was filled from
      const { data, error } = await supabase.rpc('ff_shipments_read').eq('id', dbId)
      const f = data?.[0] ? rowToFfShipment(data[0]) as unknown as Loose : null
      return { error, now: f && { version: Number(data[0].version), seen: (c) => f[camel(c)] } }
    },
    write: async (version) => {
      const { data, error } = await supabase.from('ff_shipments').update(patch).eq('id', dbId).eq('version', version).select('version')
      return { error, version: data?.[0]?.version ?? null }
    },
  }).then((r) => {
    if (!r.ok && was) useDataStore.setState((s) => ({ ffShipments: s.ffShipments.map((f) => (f.dbId === dbId ? { ...f, ...oldValues(was, patch, f) } : f)) }))
    if (r.readAgain) void useDataStore.getState().refreshFfShipment(dbId)
    if (!r.ok) putBackAndSay(label, r.clash ? '' : fieldsOf(patch), r.text)
  })
}

function persistFfVendorLineUpdate(dbId: string | undefined, patch: Record<string, unknown>, label: string) {
  if (!dbId) return
  saveOrPutBack(label, 'Vendor bill', () => supabase.from('ff_vendor_lines').update(patch).eq('id', dbId), (() => {
    const was = useDataStore.getState().ffShipments.flatMap((f) => f.vendorLines).find((v) => v.dbId === dbId)
    return () => { if (was) useDataStore.setState((s) => ({ ffShipments: s.ffShipments.map((f) => ({ ...f, vendorLines: f.vendorLines.map((v) => (v.dbId === dbId ? was : v)) })) })) }
  })())
}

export type FfInsertOutcome = { ok: true; id: string; dbId: string; /** the form had saved it before; the answer was lost */ again?: boolean } | { ok: false; message: string; /** nobody knows whether it was saved */ lost?: boolean; /** a second press makes no second one */ safe?: boolean }
const ffInsertOutcome = new Map<string, Promise<FfInsertOutcome>>()
/** Waits for the server's answer to a booking just created: the real number, or the reason it was refused. */
export const awaitFfInsert = async (id: string): Promise<FfInsertOutcome> => {
  const p = ffInsertOutcome.get(id)
  ffInsertOutcome.delete(id)
  return p ? p : { ok: true, id, dbId: '' }
}
/** The same for an NVOCC booking made with a form key. */
const bkInsertOutcome = new Map<string, Promise<FfInsertOutcome>>()
export const awaitBookingInsert = async (id: string): Promise<FfInsertOutcome> => {
  const p = bkInsertOutcome.get(id)
  bkInsertOutcome.delete(id)
  return p ? p : { ok: true, id, dbId: '' }
}
/** One form's NVOCC booking: `id` is the booking's own id in the database, so a second save finds the first one; `ref` is the number it was given; `tried` once a save has left. */
export interface BookingFormKey { id: string; ref?: string; tried?: boolean }

/** RKS shipment numbering: RKSF + the Indian financial year (2026-27 -> 2627)
    + a six-digit serial. One series per company, as the spec's numbering rule
    requires -- Kinetic's bookings use KLNVO2627NNNNNN. */
export const FF_REF_PREFIX = 'RKSF2627'

/** Readable names for the activity line written by saveBookingEdits, and
    for the booking's audit log, which reads the same fields back out of
    Postgres by their snake_case column names. */
export const BOOKING_FIELD_LABEL: Record<string, string> = {
  ...BOOKING_DOCUMENT_LABELS,
  bookingPartyName: 'Booking party',
  shipper: 'Shipper',
  consignee: 'Consignee',
  notifyParty: 'Notify party',
  originAgentId: 'Origin agent',
  destinationAgentId: 'Destination agent',
  transshipmentAgent: 'Transshipment agent',
  numberOfContainers: 'Number of containers',
  sizeOfContainer: 'Size of container',
  sealNo: 'Seal No.',
  customSealNo: 'Custom Seal No.',
  containerType: 'Container type',
  commodity: 'Commodity',
  hsCode: 'HS code',
  principal: 'Principal',
  freightTerms: 'Freight terms',
  packages: 'Packages',
  packageType: 'Package type',
  grossWeightKg: 'Cargo weight',
  freeDaysOrigin: 'Free days (origin)',
  freeDaysDest: 'Free days (destination)',
}

const CONTAINER_INFO_FIELD_LABELS = {
  numberOfContainers: 'Number of containers',
  sizeOfContainer: 'Size of container',
  sealNo: 'Seal No.',
  customSealNo: 'Custom Seal No.',
  containerType: 'Container type',
  commodity: 'Commodity',
  hsCode: 'HS code',
  principal: 'Principal',
  freightTerms: 'Freight terms',
  packages: 'Packages',
  packageType: 'Package type',
  grossWeightKg: 'Cargo weight',
  freeDaysOrigin: 'Free days (origin)',
  freeDaysDest: 'Free days (destination)',
  bookingPartyName: 'Booking party',
  shipper: 'Shipper',
  consignee: 'Consignee',
  notifyParty: 'Notify party',
  originAgentId: 'Origin agent',
  destinationAgentId: 'Destination agent',
} as const

/** Fields on Booking that are numbers, not strings — updateContainerInfoField
    and the booking_field_edit approval path both need to parse into these
    before writing, rather than storing the raw text. */
const NUMERIC_BOOKING_FIELDS = new Set(['packages', 'grossWeightKg', 'freeDaysOrigin', 'freeDaysDest'])

const PLANNED_DATE_FIELD_LABELS = {
  plannedGateOpen: 'Planned gate open',
  plannedGateClose: 'Planned gate close',
  plannedSiCutoff: 'Planned SI cut-off',
  plannedVgmCutoff: 'Dock Cutoff',
  plannedCyCutoff: 'Planned CY cut-off',
} as const

const INVOICE_CHAIN: InvoiceStatus[] = [
  'Draft',
  'Pending approval',
  'Approved',
  'Zoho synced',
  'Emailed',
  'Partially paid',
  'Paid',
]

/** Master lists a user can extend with new options inline (Workflow §11). */
export interface Masters {
  customers: Customer[]
  agents: AgentMaster[]
  vessels: VesselMaster[]
  vendors: VendorMaster[]
  depots: DepotMaster[]
  containerTypes: string[]
}
export type MasterKind = keyof Masters

interface DataState {
  bookings: Booking[]
  /** True once the first read of the bookings has come back (the booking page shows a loading line until then). */
  bookingsLoaded: boolean
  /** The last read of the list failed: an empty list then says nothing (ReadFailed). */
  bookingsFailed: boolean
  ffFailed: boolean
  charges: ChargeLine[]
  milestones: MilestoneEntry[]
  documents: BookingDocument[]
  cros: CroDocument[]
  blStates: BlState[]
  blVersions: BlVersion[]
  containerActivities: Record<string, ContainerActivity[]>
  /** Per-container marks behind each containerActivities entry — keyed by
      bookingId, one array of {key, containerNo, completedAt} per booking. */
  containerActivityMarks: Record<string, ContainerActivityMark[]>
  invoices: Invoice[]
  approvals: Approval[]
  activities: ActivityEntry[]
  masters: Masters
  parties: Party[]
  partyBranches: PartyBranch[]
  partyAuthorizedPersons: PartyAuthorizedPerson[]
  partyDocuments: PartyDocument[]
  containers: ContainerRecord[]

  // Master data — user-extensible dropdown options (Workflow §11)
  addMasterOption: (kind: MasterKind, name: string) => string

  /** Pulls the Containers master (supabase/migrations/0018, "Container"
      subfield only — CMC and Damage Codes not built yet) from Supabase. */
  fetchContainers: () => Promise<void>
  /** Admin-direct edit of any Container field — same shape as updateParty:
      no approval gate, since only Admin can reach this (UI-gated in
      ContainerDetailPage). Numeric fields are passed as strings and
      coerced by Postgres on write / by rowToContainer on read. */
  updateContainer: (containerId: string, field: keyof ContainerRecord, value: string, actor: string) => Promise<{ error: string | null }>

  /** Pulls the Parties master (supabase/migrations/0015) from Supabase.
      Replaces local state wholesale — unlike fetchBookings/fetchFfShipments
      there's no local mock array to merge with, this table is real-only. */
  fetchParties: () => Promise<void>
  /** Creates the base party row (Pass 2 — 0016_party_details.sql fields).
      Returns the new party (with real id) so the caller can immediately
      add branches/authorized persons/documents against it. */
  createParty: (
    fields: Omit<Party, 'id' | 'code' | 'createdAt' | 'roles' | 'status' | 'isSelf' | 'partyType'> &
      Partial<Pick<Party, 'partyType'>>,
  ) => Promise<{ party: Party | null; error: string | null }>
  /** Admin-direct edit of any Party field — no approval gate, since only
      Admin can reach this (UI-gated in PartyDetailPage). `roles` is passed
      as a comma-separated string and split before writing, same value type
      as every other field so the caller doesn't need a special case. */
  updateParty: (partyId: string, field: keyof Party, value: string, actor: string) => Promise<{ error: string | null }>
  /** Pulls branches/authorized persons/documents for one party — call when
      opening a party for edit (the "new party" flow already has them local). */
  fetchPartyChildren: (partyId: string) => Promise<void>
  addPartyBranch: (partyId: string, branch: Omit<PartyBranch, 'id' | 'partyId'>) => Promise<{ error: string | null }>
  addPartyAuthorizedPerson: (
    partyId: string,
    person: Omit<PartyAuthorizedPerson, 'id' | 'partyId'>,
  ) => Promise<{ error: string | null }>
  uploadPartyDocument: (
    partyId: string,
    documentName: string,
    file: File,
    actor: string,
    /** 1500: a KYC checklist paper is saved with doc_kind 'kyc:<key>' so the checklist counts it. */
    docKind?: string,
  ) => Promise<{ error: string | null }>
  getPartyDocumentUrl: (storagePath: string) => Promise<string | null>

  // Booking (doc §1–2)
  /** Pulls real bookings from Supabase (NVOCC pilot table) and merges them
      into local state — additive, never removes the existing demo bookings.
      Safe to call repeatedly (e.g. on every NVOCC page mount). */
  /** Container types now live in Master Data rather than an array inside the
      booking form, so an addition is seen by every screen and survives a
      refresh. */
  fetchContainerTypes: () => Promise<void>
  /** Pulls real booking_charges rows and merges them into `charges`, keyed
      back to the local booking id -- the same additive shape as
      fetchBookings. Charges were written to the database and never read back,
      so the Invoicing tab showed the seeded mock lines and a real booking's
      own charges were invisible to it. */
  fetchCharges: () => Promise<void>
  /** Pulls the real approvals queue. Approvals used to live only in browser
      memory: a costing request raised in the morning was gone by the
      afternoon, and no second person ever saw it. */
  fetchApprovals: () => Promise<void>
  fetchBookings: () => Promise<void>
  /** kr/017: reads one booking again after a save on it; the whole list when there is no id. */
  refreshBooking: (dbId: string | null | undefined) => Promise<void>
  /** Pulls real container_activities rows (keyed by dbId) and merges them
      into containerActivities, keyed back to the local booking id — same
      additive-merge shape as fetchBookings. Booking rows with no dbId (mock
      seed bookings) are left on their existing local/mock activities. */
  fetchContainerActivities: () => Promise<void>
  /** Pulls real bl_state rows (keyed by dbId) and merges them into blStates,
      keyed back to the local booking id — same additive-merge shape as
      fetchBookings. */
  fetchBlStates: () => Promise<void>
  /** Booking always gets created immediately regardless of role — only the
      initial costing lines are gated: Admin's costing applies straight to
      the charge sheet, anyone else's goes to a single pending Approval
      (entityType 'booking_costing') instead, same admin-direct-vs-request
      split as updateContainerInfoField/requestBookingFieldChange. Defaults
      to isAdmin: false so an unspecified caller is the safe (gated) path. */
  createBooking: (
    b: Omit<Booking, 'id' | 'bookingRef' | 'hblNo' | 'cancelled' | 'createdAt' | 'module'>,
    charges: Omit<ChargeLine, 'id' | 'bookingId'>[],
    opts?: { actor?: string; isAdmin?: boolean; /** kr/073: a save repeated after a dropped line gives the same booking */ key?: BookingFormKey },
  ) => Promise<string | null>
  /** Cancelling and voiding are different events and the spec keeps them
      apart (F5). A booking is CANCELLED when it was real and the customer
      called it off; it is VOID when it should never have existed. Both need
      a reason and an Admin -- the old Void fired instantly, for anyone, with
      the reason hard-coded to "Ops request".
      Returns an error string when refused, or null on success. */
  cancelBooking: (
    bookingId: string,
    reason: string,
    by: { name: string; isAdmin: boolean },
  ) => string | null
  voidBooking: (
    bookingId: string,
    reason: string,
    by: { name: string; isAdmin: boolean },
  ) => string | null
  updateShipmentDates: (bookingId: string, dates: { etd?: string; eta?: string }, actor: string) => void
  /** Ports section (Shipment details O+D) — Port of Receipt, Port of
      Loading (pol), Port of Destination (pod), Final Place of Discharge,
      and the Transhipment Yes/No flag. Admin-direct, no approval gate,
      same as updateShipmentDates. */
  updateShipmentPorts: (
    bookingId: string,
    fields: {
      portOfReceipt?: string
      pol?: string
      pod?: string
      finalPlaceOfDischarge?: string
      transhipment?: 'Yes' | 'No'
    },
    actor: string,
  ) => void
  updatePlannedDate: (
    bookingId: string,
    field: 'plannedGateOpen' | 'plannedGateClose' | 'plannedSiCutoff' | 'plannedVgmCutoff' | 'plannedCyCutoff',
    value: string,
    actor: string,
  ) => void
  /** Commits a whole Edit session at once: every changed column in a single
      update, and one activity line naming what moved. Returns a promise so
      the Save button can show progress and surface a failure. */
  saveBookingEdits: (
    bookingId: string,
    draft: Partial<Record<string, unknown>>,
    actor: string,
    /** The booking's version when editing began; the save is refused if it has moved (REQ-033). */
    baseVersion?: number,
    /** Why a customer, port or Import/Export changed after the invoice (SQL 4040); kept in the history. */
    reason?: string,
  ) => Promise<void>
  /** Any of the document fields added in 0040. These feed the six
      generated documents, which read the booking and never hold their own
      copy of a value — so this is the only place they are edited. */
  updateBookingDocumentField: (
    bookingId: string,
    field: BookingDocumentField,
    value: string,
    actor: string,
  ) => void
  setBookingWorkflowStatus: (bookingId: string, status: BookingWorkflowStatus, actor: string) => void
  setHazmatStatus: (bookingId: string, status: HazmatStatus, actor: string) => void
  updateHazmatDetail: (bookingId: string, field: keyof HazmatDetails, value: string, actor: string) => void
  /** Admin-direct path for any single-field booking edit — Container info
      AND Product info tabs both use this. Handles the two numeric fields
      (packages, grossWeightKg) by parsing the string input before writing,
      everything else stays a plain string/text column. Non-admins should
      call requestBookingFieldChange instead (raises an approval). */
  updateContainerInfoField: (
    bookingId: string,
    field:
      | 'numberOfContainers' | 'sizeOfContainer' | 'sealNo' | 'customSealNo' | 'containerType'
      | 'commodity' | 'hsCode' | 'principal' | 'freightTerms' | 'packages' | 'packageType' | 'grossWeightKg'
      | 'freeDaysOrigin' | 'freeDaysDest'
      // Parties. These print on the BL and on every operational document, so
      // they go through the same admin-direct / approval-gated path as the
      // rest rather than being quietly editable.
      | 'bookingPartyName' | 'shipper' | 'consignee' | 'notifyParty'
      | 'originAgentId' | 'destinationAgentId',
    value: string,
    actor: string,
  ) => void
  /** Non-admin path for any single-field booking edit on an EXISTING
      booking — raises an Admin-approval request instead of applying
      immediately. `label` is just for a readable approval summary.
      Admins should call updateContainerInfoField directly (no approval
      needed for their own edits). */
  requestBookingFieldChange: (bookingId: string, field: string, label: string, value: string, actor: string) => void
  /** Same as requestBookingFieldChange but for an FfShipment — separate
      because FF has no row in `bookings` to look up. Uses entityType
      'ff_field_edit' so decideApproval knows to apply it to ffShipments. */
  requestFfFieldChange: (shipmentId: string, field: string, label: string, value: string, actor: string) => void
  /** Replaces the whole containerDetails array — used when the container
      count changes (resizes the array, padding/truncating) or a single
      row's field is edited (same array, one entry changed). Admin-direct,
      no approval gate (unlike container type) since these are
      per-container operational details, not a booking-wide classification. */
  updateContainerDetails: (bookingId: string, details: ContainerLineItem[], actor: string) => void
  /** Replaces the whole vesselLegs array — same shape as
      updateContainerDetails (Admin-direct, no approval gate). */
  updateVesselLegs: (bookingId: string, legs: VesselLeg[], actor: string) => void
  updateTransshipmentAgent: (bookingId: string, value: string, actor: string) => void
  updateEmptyYardField: (
    bookingId: string,
    field: 'emptyContainerYardOrigin' | 'emptyContainerYardDestination',
    value: string,
    actor: string,
  ) => void
  /** The two depots spec v2 asks for, both read from the one Depots master.
      `depotId` is where the empty is COLLECTED -- the CRO is issued from it
      and gate-out is logged there. `returnDepotId` is where the empty is
      RETURNED, which MNR and return tracking use. The master carries no
      "type" restriction, so the same depot can serve either role. */
  updateBookingDepot: (
    bookingId: string,
    role: 'pickup' | 'dropoff',
    depotId: string | null,
    actor: string,
  ) => void
  /** The POD Agent, from the Agents master (spec v2). Set on the booking
      because the BL reads it and must not be able to override it. */
  updateBookingPodAgent: (bookingId: string, agentId: string | null, actor: string) => void

  // Milestones (doc §6)
  markMilestone: (bookingId: string, key: string, actor: string, completedAt?: string) => void
  /** Admin-only: change the date on an already-completed milestone (markMilestone
      refuses to touch one that's already marked; UI gates this to Admin). */
  updateMilestoneDate: (bookingId: string, key: string, completedAt: string, actor: string) => void

  // CRO (doc §3)
  generateCro: (bookingId: string, validUntil?: string) => void
  /** Editable after the CRO already exists — e.g. extending validity. */
  updateCroValidity: (bookingId: string, validUntil: string, actor: string) => void
  croPickup: (bookingId: string, containerNo: string) => void

  // BL (doc §4)
  saveBl: (bookingId: string, fields: BlFields, actor: string, role: Role) => void
  submitCustomerBlEdit: (bookingId: string, changes: Partial<BlFields>, actor: string) => void
  approveBl: (bookingId: string, actor: string) => void
  releaseBl: (bookingId: string, releaseType: 'Original' | 'Telex' | 'Seaway') => void

  // Documents (doc §5)
  uploadDocument: (bookingId: string, docType: BookingDocument['docType'], actor: string) => void
  /** Pulls real document rows (with storagePath) for a booking from
      Supabase and merges them into local state — additive, same pattern
      as fetchBookings. No-ops if the booking has no dbId. */
  fetchDocuments: (bookingId: string) => Promise<void>
  /** Real upload: puts the file in Supabase Storage (booking-documents
      bucket) then inserts the booking_documents row pointing at it.
      Returns an error string on failure so the UI can show it. No-ops
      with an explanatory error if the booking has no dbId yet (legacy
      demo booking, never persisted). */
  uploadDocumentFile: (
    bookingId: string,
    docType: BookingDocument['docType'],
    actor: string,
    file: File,
  ) => Promise<{ error: string | null }>
  /** Signed, time-limited URL to view/download a stored document (the
      bucket is private, so there's no permanent public URL). */
  getDocumentUrl: (storagePath: string) => Promise<string | null>

  // Container activities
  markContainerActivity: (bookingId: string, key: string, completedAt?: string, actor?: string) => void
  /** Marks one container's completion of one activity. Once every container
      in the booking (per booking.containerDetails) has a mark for that key,
      the booking-level containerActivities entry is derived as done — the
      reverse happens if a mark is edited back to incomplete. */
  markContainerActivityForContainer: (
    bookingId: string,
    key: string,
    containerNo: string,
    completedAt?: string,
    actor?: string,
  ) => void
  /** Pulls real container_activity_marks rows (keyed by dbId) and merges
      them into containerActivityMarks, keyed back to the local booking id —
      same additive-merge shape as fetchContainerActivities. */
  fetchContainerActivityMarks: () => Promise<void>

  // Invoicing (doc §8)
  /** Admin-direct path — applies straight to the charge sheet. Non-admins
      should call requestChargeApproval instead. */
  addCharge: (c: Omit<ChargeLine, 'id'>) => void
  /** resolves to the error in words, or null; `why` is the reason, needed where removed lines are kept (SQL 3692) */
  removeCharge: (chargeId: string, why?: string) => Promise<string | null>
  /** Non-admin path for adding costing — raises a single Admin-approval
      request (entityType 'booking_costing') covering all the given charge
      lines instead of applying them immediately. Used both for the New
      Booking wizard's initial costing step (one or more lines) and the
      Invoicing tab's one-line-at-a-time "Add line" (an array of length 1). */
  requestChargeApproval: (bookingId: string, chargeLines: Omit<ChargeLine, 'id'>[], summary: string, actor: string) => void
  generateInvoice: (bookingId: string, type: 'AR' | 'AP', chargeIds: string[]) => void
  advanceInvoice: (invoiceId: string) => void

  // Approvals (doc §11)
  /** `decidedBy` is the person pressing Approve or Reject. It is required
      because the one rule this queue has to keep -- nobody approves their own
      request -- cannot be enforced without knowing who is deciding. The call
      is refused rather than silently ignored, so a caller that skips the UI
      gate still cannot get through. */
  decideApproval: (
    approvalId: string,
    decision: 'Approved' | 'Rejected',
    decidedBy: { name: string; isAdmin: boolean; ownOk?: boolean },
    /** Required when rejecting: the person who raised it is told why. */
    reason?: string,
  ) => void

  // ── MNR (Requirements v2 + flowchart) ──
  fleet: FleetContainer[]
  mnrJobs: MnrJob[]
  /** Real uploaded gate-in inspection photos, keyed by MnrJob id. */
  mnrGateInPhotos: Record<string, MnrPhoto[]>
  /** Real uploaded damage survey photos, keyed by DamagePoint id. */
  mnrDamagePhotos: Record<string, MnrPhoto[]>
  registerGateIn: (input: {
    containerNo: string
    bookingRef: string | null
    depotId: string
    sealIntact: boolean | null
    gateInPhotos: number
    eirSigned: boolean
    overrideReason: string | null
  }) => string | null
  /** Uploads one gate-in inspection photo to the mnr-photos bucket and
      records it against the given MnrJob id (jobs aren't a real Supabase
      table yet, so job_id is stored as plain text, not a foreign key). */
  uploadGateInPhoto: (
    jobId: string,
    containerNo: string,
    file: File,
    actor: string,
  ) => Promise<{ error: string | null }>
  /** Signed, time-limited URL to view an uploaded gate-in or damage photo. */
  getMnrPhotoUrl: (storagePath: string) => Promise<string | null>
  /** Uploads one damage survey photo to the mnr-photos bucket and records
      it against the given DamagePoint id. */
  uploadDamagePhoto: (
    damagePointId: string,
    jobId: string,
    file: File,
    actor: string,
  ) => Promise<{ error: string | null }>
  setChecklistItem: (jobId: string, key: string, pass: boolean) => void
  completeInspection: (
    jobId: string,
    extra: { cleanliness: MnrJob['cleanliness']; ptiPass: boolean | null; contamination: boolean },
  ) => void
  /** Returns the new damage point's id (null if the min-2-photos gate
      wasn't met) so callers can attach uploaded photos to it. */
  addDamagePoint: (jobId: string, dp: Omit<DamagePoint, 'id' | 'qcPass'>) => string | null
  completeSurvey: (jobId: string) => void
  submitMnrEstimate: (
    jobId: string,
    est: { vendorId: string; labour: number; material: number; tax: number; validUntil: string; revisionReason: string | null },
  ) => void
  setRepairProgress: (jobId: string, pct: number, materialsDeviation: boolean) => void
  submitAdditionalDamage: (jobId: string, amount: number, desc: string) => void
  vendorCompleteRepair: (jobId: string) => void
  setQcLine: (jobId: string, dpId: string, pass: boolean) => void
  qcRework: (jobId: string) => void
  qcSignoff: (jobId: string, extra: { cscRecertDone: boolean; ptiRepeatDone: boolean; punchList: string[] }) => void
  postFinance: (
    jobId: string,
    fin: { vendorBill: number; rootCause: ResponsibleParty; costClass: 'Capitalize' | 'Expense'; warrantyClaim: WarrantyClaimStatus },
  ) => void
  issueDebitNote: (jobId: string) => void
  closeMnrJob: (jobId: string, outcome: MnrOutcome) => void

  // ── Freight Forwarding (FF flowchart, 6 flows) ──
  ffShipments: FfShipment[]
  /** Pulls real FF shipments from Supabase and merges them into local
      state — additive, same pattern as fetchBookings. */
  fetchFfShipments: () => Promise<void>
  /** kr/017: reads one shipment again after a save on it; the whole list when there is no id. */
  refreshFfShipment: (dbId: string | null | undefined) => Promise<void>
  /** The real read; fetchFfShipments shares one read between simultaneous callers (lib/coalesce). */
  fetchFfShipmentsImpl: () => Promise<void>
  createFfShipment: (
    s: Pick<FfShipment, 'mode' | 'customerId' | 'customerName' | 'origin' | 'destination' | 'incoterm' | 'sellAmount' | 'isConsolParent' | 'specialHandling' | 'daysOfCredit'> &
       Partial<Pick<FfShipment,
         'bookingPartyId' | 'salesOwnerId' | 'shipper' | 'shipperPartyId' | 'consignee' | 'consigneePartyId' |
         'notifyParty' | 'notifyPartyId' | 'originPortId' | 'destinationPortId' | 'fpod' | 'fpodPortId' |
         'commodity' | 'hsCode' | 'packages' | 'packageType' | 'grossWeightKg' | 'netWeightKg' | 'volumeM3' |
         'hazmatStatus' | 'etd' | 'eta' | 'carrierBookingRef' | 'vesselName' | 'voyageNo' |
         'bookingType' | 'portOfLoading' | 'portOfLoadingId' | 'polEta' | 'polEtd' | 'podEta' | 'lineId' | 'lineName' | 'lineBookingNo' | 'vesselId' | 'voyageId' |
         'agentRef' | 'agentName' | 'agentBookingNo' | 'hblFreightTerms' | 'mblFreightTerms' |
         'awbNo' | 'airline' | 'flightNo' | 'chargeableWeightKg' | 'vehicleNo' | 'lrNumber'>>,
    vendorLines: Omit<FfVendorLine, 'id' | 'billedAmount' | 'varianceFlag'>[],
    legs?: FfLegDraft[],
    /** RKS New booking: containers, received date, cut-off, reference, note and rates, saved together with the booking (SQL 3326). */
    more?: Record<string, unknown>,
    /** kr/073: a save repeated after a dropped line gives the same booking (SQL 4039); only with `more` */
    formKey?: string,
  ) => string
  addChildHbl: (parentId: string, child: { customerId: string | null; customerName: string; sellAmount: number }) => void
  closeConsolRun: (parentId: string) => void
  ffConfirmCarrier: (id: string, opts: { linkedNvoccRef: string | null; carrierName: string; agentId: string | null }) => void
  ffPickupComplete: (id: string) => void
  // Booking-detail parity actions (mirror the Booking-side ones, generic over any FfShipment field)
  updateFfField: (shipmentId: string, field: keyof FfShipment, value: string, actor: string) => void
  setFfWorkflowStatus: (shipmentId: string, status: BookingWorkflowStatus, actor: string) => void
  setFfHazmatStatus: (shipmentId: string, status: HazmatStatus, actor: string) => void
  updateFfHazmatDetail: (shipmentId: string, field: keyof HazmatDetails, value: string, actor: string) => void
  ffDocAction: (
    id: string,
    action: 'si_received' | 'weight_variance' | 'mbl_uploaded' | 'draft_house' | 'customer_edit' | 'release',
    releaseType?: string,
  ) => void
  ffExportAction: (
    id: string,
    action: 'broker' | 'hold' | 'resolve_hold' | 'let_export' | 'gate_in_vgm' | 'cutoff_met' | 'cutoff_missed' | 'depart',
  ) => void
  ffArrivalAction: (
    id: string,
    action: 'arrival_notice' | 'import_hold' | 'resolve_hold' | 'out_of_charge' | 'dd_customer' | 'dd_absorbed' | 'dd_none' | 'issue_do' | 'pod',
  ) => void
  ffInvoiceClient: (id: string) => void
  ffMatchVendorBill: (id: string, lineId: string, billedAmount: number) => void
  ffMarkPaid: (id: string) => void
  ffFinancialClose: (id: string) => void

  // FF document upload (own table/bucket — see supabase/migrations/0009).
  // Reuses the same local `documents` array as NVOCC (already generic on
  // bookingId), just talks to ff_documents + the ff-documents bucket.
  fetchFfDocuments: (shipmentId: string) => Promise<void>
  uploadFfDocumentFile: (
    shipmentId: string,
    docType: BookingDocument['docType'],
    actor: string,
    file: File,
  ) => Promise<{ error: string | null }>
  getFfDocumentUrl: (storagePath: string) => Promise<string | null>

  // ── Customer Management (CM Requirements v1) ──
  customers: CustomerRecord[]
  /** Builds the customer list from the single Parties master joined to each
      party's commercial account for this company (spec M3). Replaces the
      separate eight-record customer list that used to disagree with it. */
  /** allParties (RKS, 12 Dec Siddharth 26): every party not merged away, one list; otherwise only parties tagged Customer. */
  fetchCustomers: (opts?: { allParties?: boolean }) => Promise<void>
  updateCustomer: (id: string, patch: Partial<CustomerRecord>, auditNote: string) => void
  requestCreditLimit: (id: string, amount: number) => void
  requestBlacklist: (id: string, reason: string) => void
  requestBlacklistReversal: (id: string) => void

  // ── Agent Management (AM Requirements v1) ──
  agents: AgentRecord[]
  updateAgent: (id: string, patch: Partial<AgentRecord>, auditNote: string) => void
  requestAgentActivation: (id: string) => void
  requestCommissionChange: (id: string, description: string) => void
  suspendAgent: (id: string, reason: string) => void
  clearAgentSuspension: (id: string) => void
  requestAgentTermination: (id: string) => void

  // ── HR module ──
  employees: Employee[]
  leaveRequests: LeaveRequest[]
  payrollRuns: PayrollRun[]
  updateEmployee: (id: string, patch: Partial<Employee>, auditNote: string) => void
  requestLeave: (input: {
    employeeId: string
    type: LeaveType
    from: string
    to: string
    reason: string
    medicalCert: boolean
  }) => void
  cancelLeave: (requestId: string) => void
  confirmProbation: (id: string) => void
  startNotice: (id: string, lastDay: string) => void
  setExitClearance: (id: string, key: keyof Employee['exitClearance']) => void
  completeExit: (id: string) => void
}

function log(activities: ActivityEntry[], bookingId: string, actor: string, action: string): ActivityEntry[] {
  return [{ id: uid('ac'), bookingId, at: now(), actor, action }, ...activities]
}

/**
 * The one place a booking stops, whether cancelled or voided.
 *
 * Both paths share the same guards -- an Admin, a real reason, and no open
 * invoice -- so neither can drift away from the other. Returns a message when
 * refused so the caller can show it, rather than failing silently the way the
 * open-invoice check used to (it wrote a line to the activity log and
 * otherwise looked like nothing had happened).
 */
function stopBooking(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  set: (fn: (s: DataState) => Partial<DataState>) => void,
  get: () => DataState,
  opts: {
    bookingId: string
    reason: string
    by: { name: string; isAdmin: boolean }
    kind: 'cancel' | 'void'
  },
): string | null {
  const { bookingId, reason, by, kind } = opts
  const word = kind === 'void' ? 'void' : 'cancel'

  if (!by?.isAdmin) return `Only an Admin can ${word} a booking.`
  if (!reason || reason.trim().length < 3) {
    return `Give a reason for the ${word} — it is recorded against the booking.`
  }

  const state = get()
  const booking = state.bookings.find((b) => b.id === bookingId)
  if (!booking) return 'Booking not found.'
  if (booking.cancelled) return 'This booking has already been stopped.'

  const openInvoice = state.invoices.some(
    (i) => i.bookingId === bookingId && !['Paid', 'Cancelled'].includes(i.status),
  )
  if (openInvoice) {
    return `Cannot ${word}: an open invoice must be credited first.`
  }

  const when = now()
  const trimmed = reason.trim()
  const patch =
    kind === 'void'
      ? { cancelled: true, voided: true, workflow_status: 'Cancelled',
          void_reason: trimmed, voided_at: when, voided_by: by.name }
      : { cancelled: true, workflow_status: 'Cancelled',
          cancel_reason: trimmed, cancelled_at: when, cancelled_by: by.name }

  persistBookingUpdate(findDbId(state.bookings, bookingId), patch, kind === 'void' ? 'voidBooking' : 'cancelBooking')

  set((s) => ({
    bookings: s.bookings.map((x) =>
      x.id === bookingId
        ? {
            ...x,
            cancelled: true,
            voided: kind === 'void' ? true : x.voided,
            workflowStatus: 'Cancelled' as const,
            ...(kind === 'void'
              ? { voidReason: trimmed, voidedAt: when, voidedBy: by.name }
              : { cancelReason: trimmed, cancelledAt: when, cancelledBy: by.name }),
          }
        : x,
    ),
    activities: log(
      s.activities,
      bookingId,
      by.name,
      `Booking ${kind === 'void' ? 'voided' : 'cancelled'} — reason: ${trimmed}`,
    ),
  }))
  return null
}

// two reads of the charges at once: the older answer must not come in over the newer one
let chargesAsked = 0, chargesShown = 0
// lines taken off here, by database id, with the newest read asked for by then: such a read may still hold the line and must not bring it back
const chargesGone = new Map<string, number>()
// removals the database has not answered yet, by database id: the same line removed once more waits for that answer
const chargesLeaving = new Map<string, Promise<string | null>>()
// lines on their way to the database, by the id they have here, and the database id each got (none when it was not saved)
const chargeSaves = new Map<string, Promise<string | undefined>>()

/** Saves charge lines the store shows already and gives each its database id, so a later read knows them again. A line that was not saved is taken
    off: it must not be put on an invoice. A read that ran meanwhile may have brought the saved line: then it stands there once, not twice. */
async function saveCharges(bookingDbId: string, lines: ChargeLine[], label: string) {
  const answer = insertCharges(bookingDbId, lines, label)
  for (const c of lines) chargeSaves.set(c.id, answer.then((ids) => ids.get(c.id), () => undefined))
  await answer
}

async function insertCharges(bookingDbId: string, lines: ChargeLine[], label: string) {
  const { data, error } = await supabase.from('booking_charges').insert(lines.map((c) => ({
    booking_id: bookingDbId,
    charge_code_id: c.chargeCodeId,
    item_id: /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(c.chargeCodeId) ? c.chargeCodeId : null,
    charge_name: c.chargeName,
    type: c.type,
    amount: c.amount,
    currency: c.currency,
    vendor_id: c.vendorId,
  }))).select('id')
  if (error) saveFailed(label, error)
  const ids = new Map(lines.map((c, i) => [c.id, (data as { id: string }[] | null)?.[i]?.id]))
  useDataStore.setState((s) => {
    const held = new Set(s.charges.map((c) => c.id))
    return { charges: s.charges.flatMap((c) => { if (!ids.has(c.id)) return [c]; const dbId = ids.get(c.id); return dbId && !held.has(dbId) ? [{ ...c, dbId }] : [] }) }
  })
  return ids
}

// simultaneous callers share one read of the shipments (ten effects on one page used to cause ten)
const ffReads: Reads = { begun: 0, open: 0 }, bookingReads: Reads = { begun: 0, open: 0 }
const fetchFfShipmentsOnce: () => Promise<void> = coalesce<void>(() => counted(ffReads, () => useDataStore.getState().fetchFfShipmentsImpl()))


export const useDataStore = create<DataState>((set, get) => ({
  /* Sweep item 6: the live site never starts from the demo seed. Its booking numbers (KLNVO2627000001-024) are real
     Kinetic numbers now, so seeded milestones, documents, invoices and activity used to show on real bookings. */
  bookings: [],
  bookingsLoaded: false,
  bookingsFailed: false,
  ffFailed: false,
  charges: [],
  milestones: [],
  documents: [],
  cros: [],
  blStates: [],
  blVersions: [],
  containerActivities: {},
  containerActivityMarks: {},
  invoices: [],
  approvals: [],
  activities: [],
  parties: [],
  partyBranches: [],
  partyAuthorizedPersons: [],
  partyDocuments: [],
  containers: [],
  masters: {
    customers: mockCustomers,
    agents: mockAgents,
    vessels: mockVessels,
    vendors: mockVendors,
    depots: mockDepots,
    containerTypes: [...CONTAINER_TYPES],
  },

  addMasterOption: (kind, name) => {
    const trimmed = name.trim()
    if (!trimmed) return ''
    if (kind === 'containerTypes') {
      set((s) => {
        const list = s.masters[kind]
        if (list.includes(trimmed)) return s
        return { masters: { ...s.masters, [kind]: [...list, trimmed] } }
      })
      // Persist it too, so the next person to open a booking sees it. A
      // duplicate name is refused by the unique index, which is the wanted
      // outcome rather than an error worth surfacing.
      ;(async () => {
        const { error } = await supabase.from('container_types').insert({ name: trimmed })
        if (error && error.code !== '23505') {
          console.error('addMasterOption: could not save container type', error)
        }
      })()
      return trimmed
    }
    if (kind === 'customers') {
      const id = uid('c')
      set((s) => ({
        masters: { ...s.masters, customers: [...s.masters.customers, { id, name: trimmed, kind: 'Local' }] },
      }))
      return id
    }
    // id-based masters (agents/vessels/vendors/depots) become addable in Pass 2,
    // once their record resolvers read from the store instead of the static mocks.
    return ''
  },

  refreshBooking: (dbId) => !dbId ? get().fetchBookings() : refreshOne(`b:${dbId}`, bookingReads, async () => {
    const { data, error } = await forCompany(supabase.from('bookings').select('*')).eq('id', dbId)
    if (error || data?.length !== 1 || !get().bookings.some((b) => b.dbId === dbId)) return null
    const row = rowToBooking(data[0])
    return () => set((s) => ({ bookings: s.bookings.map((b) => (b.dbId === dbId ? row : b)) }))
  }, () => get().fetchBookings()),
  fetchBookings: () => counted(bookingReads, async () => {
    const { data, error } = await readAll((from, to) => forCompany(supabase
      .from('bookings')
      .select('*'))
      .order('created_at', { ascending: false }).order('id').range(from, to))
    if (error || !data) { set({ bookingsLoaded: true, bookingsFailed: true }); return }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fetched = (data as any[]).map(rowToBooking)
    set((s) => {
      // The database rows are the truth. Kept besides them: a booking just created whose insert has not landed yet
      // (no dbId). The seeded demo bookings are dropped as soon as real data has loaded.
      const fetchedRefs = new Set(fetched.map((b) => b.bookingRef))
      const pending = s.bookings.filter((b) => !fetchedRefs.has(b.bookingRef) && !b.demo && !b.dbId)
      return { bookings: [...pending, ...fetched], bookingsLoaded: true, bookingsFailed: false }
    })
  }),

  fetchParties: async () => {
    const { data, error } = await readAll((from, to) => forCompany(supabase
      .from('parties')
      .select('*'))
      .order('legal_name', { ascending: true }).order('id').range(from, to))
    if (error || !data) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    set({ parties: (data as any[]).map(rowToParty) })
  },

  fetchContainers: async () => {
    const { data, error } = await readAll((from, to) => forCompany(supabase
      .from('containers')
      .select('*'))
      .order('container_no', { ascending: true }).order('id').range(from, to))
    if (error || !data) return
    // P1 (Kinetic money): per diem is a lease cost, Admin only. A staff session never keeps it in the store (the screens and exports read from here).
    const a = useAuthStore.getState()
    const admin = String(a.previewAs?.role ?? a.viewAsRole ?? a.profile?.role ?? '') === 'admin'
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    set({ containers: (data as any[]).map(rowToContainer).map((c) => (admin ? c : { ...c, perDiem: null, perDiemCurrency: null })) })
  },

  fetchCharges: async () => {
    const n = ++chargesAsked
    // the lines below are read as saved or removed, so they must be this company's (as for the shipments)
    await assertActiveCompany({ throttleMs: 15000 })
    // the lines that were saved when the read began: only those can be missing from it because they were removed
    const saved = new Set(get().charges.map((c) => c.dbId).filter(Boolean))
    // K1: the money lock. Only an Admin may read the table; everyone else reads this view (Admin all lines, Accounts sell lines, others none).
    const { data, error } = await readAll((from, to) => supabase
      .from('booking_charge_lines')
      .select('id, booking_id, charge_code_id, charge_name, type, amount, currency, vendor_id')
      .order('id').range(from, to))
    if (error || !data || n < chargesShown) return // a newer read was quicker
    chargesShown = n
    set((s) => {
      // booking_charges is keyed by the booking's database id; the store
      // keys everything by the booking ref, so the rows are translated back.
      const localIdOf = new Map(
        s.bookings.filter((b) => b.dbId).map((b) => [b.dbId as string, b.id]),
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fetched = (data as any[])
        .map((r) => {
          const bookingId = localIdOf.get(r.booking_id as string)
          if (!bookingId || (chargesGone.get(r.id as string) ?? 0) >= n) return null
          return {
            id: r.id as string,
            dbId: r.id as string,
            bookingId,
            chargeCodeId: r.charge_code_id ?? '',
            chargeName: r.charge_name ?? 'Charge',
            type: (r.type ?? 'sell') as 'buy' | 'sell',
            amount: Number(r.amount ?? 0),
            currency: (r.currency ?? 'USD') as 'USD' | 'INR',
            vendorId: r.vendor_id ?? null,
          }
        })
        .filter(Boolean) as typeof s.charges

      // The read holds every line this person may see. A saved line of a known booking that is not in it was removed: it goes, also when
      // it was the last one of its booking (it used to stay, and Invoicing could put it on an invoice). Kept: a line that is not saved
      // yet or was saved while this read ran, seeded rows, and lines of a booking the store does not know yet.
      const there = new Set(fetched.map((c) => c.id)), known = new Set(localIdOf.values())
      const kept = s.charges.filter((c) => !c.dbId || (!there.has(c.dbId) && (!saved.has(c.dbId) || !known.has(c.bookingId))))
      return { charges: [...fetched, ...kept] }
    })
  },

  fetchApprovals: async () => {
    // W5: anyone but an Admin reads the cut copy (money differences become "Changed rates · Admin only"); before migration 0656 is applied, fall back to the table.
    const asAdmin = String(useAuthStore.getState().profile?.role ?? '') === 'admin'
    const read = (t: string) => forCompany(supabase.from(t).select('*')).order('requested_at', { ascending: false })
    let { data, error } = asAdmin ? await read('approvals') : await read('approvals_staff')
    if (error && !asAdmin) ({ data, error } = await read('approvals'))
    if (error || !data) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fetched = (data as any[]).map(rowToApproval)
    // Seed the sync map first, so rows that just came out of the database are
    // not written straight back into it.
    markSynced(fetched)
    set((st) => {
      const ids = new Set(fetched.map((a) => a.id))
      // Anything raised a moment ago whose insert has not landed yet is kept.
      const kept = st.approvals.filter((a) => !ids.has(a.id))
      return { approvals: [...kept, ...fetched] }
    })
  },

  fetchContainerTypes: async () => {
    const { data, error } = await supabase
      .from('container_types')
      .select('name')
      .eq('active', true)
      .order('size_ft', { ascending: true })
      .order('name', { ascending: true })
    if (error || !data) return
    const names = (data as { name: string }[]).map((r) => r.name)
    if (names.length === 0) return
    set((s) => ({ masters: { ...s.masters, containerTypes: names } }))
  },

  fetchContainerActivities: async () => {
    const { data, error } = await supabase.from('container_activities').select('*')
    if (error || !data) return
    set((s) => {
      const byDbId = new Map<string, ContainerActivity[]>()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const row of data as any[]) {
        const list = byDbId.get(row.booking_id) ?? []
        list.push({ key: row.key, label: row.label, section: row.section, completedAt: row.completed_at })
        byDbId.set(row.booking_id, list)
      }
      const merged = { ...s.containerActivities }
      for (const b of s.bookings) {
        if (!b.dbId || !byDbId.has(b.dbId)) continue
        const fetched = byDbId.get(b.dbId)!
        merged[b.id] = CONTAINER_ACTIVITY_DEFS.map(
          (d) => fetched.find((f) => f.key === d.key) ?? { ...d, completedAt: null },
        )
      }
      return { containerActivities: merged }
    })
  },

  fetchContainerActivityMarks: async () => {
    const { data, error } = await supabase.from('container_activity_marks').select('*')
    if (error || !data) return
    set((s) => {
      const byDbId = new Map<string, ContainerActivityMark[]>()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const row of data as any[]) {
        const list = byDbId.get(row.booking_id) ?? []
        list.push({
          key: row.key,
          containerNo: row.container_no,
          completedAt: row.completed_at,
          markedBy: row.marked_by,
        })
        byDbId.set(row.booking_id, list)
      }
      const merged = { ...s.containerActivityMarks }
      for (const b of s.bookings) {
        if (b.dbId && byDbId.has(b.dbId)) merged[b.id] = byDbId.get(b.dbId)!
      }
      return { containerActivityMarks: merged }
    })
  },

  fetchBlStates: async () => {
    // The HOUSE BL per booking. The store's BlState is one-per-booking, and
    // the house document is the one every other screen means by "the BL" --
    // the Overview, the BL Drafts figure, the documentation status. A Master
    // BL is shown on the BL screen itself, which reads `bls` directly.
    const { data, error } = await supabase
      .from('bls')
      .select('*')
      .eq('role', 'House')
      .order('created_at', { ascending: true })
    if (error || !data) return
    set((s) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const byDbId = new Map<string, any>()
      // First house BL wins, matching the order above.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const row of data as any[]) {
        if (!byDbId.has(row.booking_id)) byDbId.set(row.booking_id, row)
      }
      const merged = [...s.blStates]
      for (const b of s.bookings) {
        if (!b.dbId) continue
        const row = byDbId.get(b.dbId)
        if (!row) continue
        const state: BlState = {
          bookingId: b.id,
          lifecycle: row.lifecycle,
          releaseType: row.release_type,
          currentFields: row.current_fields,
          blNumber: row.bl_number,
          blType: row.bl_type,
        }
        const idx = merged.findIndex((x) => x.bookingId === b.id)
        if (idx >= 0) merged[idx] = state
        else merged.push(state)
      }
      return { blStates: merged }
    })
  },

  createParty: async (fields) => {
    const existing = get().parties
    const maxSeq = existing.reduce((max, p) => {
      const m = p.code.match(/^PTY-(\d{5})$/)
      return m ? Math.max(max, +m[1]) : max
    }, 0)
    const code = `PTY-${String(maxSeq + 1).padStart(5, '0')}`

    const { data, error } = await supabase
      .from('parties')
      .insert({
        code,
        legal_name: fields.legalName,
        display_name: fields.displayName || fields.legalName,
        party_type: fields.partyType ?? 'Local',
        roles: [],
        status: 'Active',
        is_self: false,
        address_line: fields.addressLine,
        city: fields.city,
        state: fields.state,
        postal_code: fields.postalCode,
        country: fields.country,
        address_raw: fields.addressRaw,
        pan: fields.pan,
        gstin: fields.gstin,
        iec: fields.iec,
        tax_id: fields.taxId,
        email: fields.email,
        phone: fields.phone,
        sales_person: fields.salesPerson,
        accounting_code: fields.accountingCode,
        party_code_legacy: fields.partyCodeLegacy,
        party_prefix: fields.partyPrefix,
        client_coordinator: fields.clientCoordinator,
        exporter_importer_class: fields.exporterImporterClass,
        exporter_importer_type: fields.exporterImporterType,
        type_of_firm: fields.typeOfFirm,
        ...(fields.industry !== undefined ? { industry: fields.industry } : {}),
        msme_type: fields.msmeType,
        msme_no: fields.msmeNo,
        cin: fields.cin,
        tin: fields.tin,
        bin: fields.bin,
        dob_or_incorporation_date: fields.dobOrIncorporationDate,
        remarks: fields.remarks,
        party_role: fields.partyRole,
      })
      .select()
      .single()
    if (error || !data) return { party: null, error: error?.message ?? 'Could not create party.' }

    const party = rowToParty(data)
    set((s) => ({ parties: [party, ...s.parties] }))
    return { party, error: null }
  },

  updateParty: (partyId, field, value, actor) => {
    const p = get().parties.find((x) => x.id === partyId)
    if (!p) return Promise.resolve({ error: 'This party is not loaded; reload the page.' })
    const column = String(field).replace(/([A-Z])/g, '_$1').toLowerCase()
    const isRoles = field === 'roles'
    const rolesArr = isRoles ? value.split(',').map((r) => r.trim()).filter(Boolean) : null
    const before = (p as unknown as Record<string, unknown>)[String(field)]
    // Dec 17: the result comes back to the caller, so the master Save bar can say Saved or show why it failed.
    const done = Promise.resolve(supabase
      .from('parties')
      .update({ [column]: isRoles ? rolesArr : value })
      .eq('id', partyId)
      .select('id'))
      .then(({ data, error }) => {
        // A save that the database refused (or that changed no row because of access) is shown and undone, never silent.
        if (error || !data || data.length === 0) {
          console.error('updateParty failed', error)
          const why = error ? error.message : 'Not saved: you do not have access to change this party.'
          toast(why)
          set((s) => ({ parties: s.parties.map((x) => (x.id === partyId ? { ...x, [field]: before } as typeof x : x)) }))
          return { error: why }
        }
        return { error: null }
      })
    set((s) => ({
      parties: s.parties.map((x) => (x.id === partyId ? { ...x, [field]: isRoles ? rolesArr : value } : x)),
      activities: log(s.activities, partyId, actor, `${String(field)} updated`),
    }))
    return done
  },

  updateContainer: (containerId, field, value, actor) => {
    const c = get().containers.find((x) => x.id === containerId)
    if (!c) return Promise.resolve({ error: 'This container is not loaded; reload the page.' })
    const column = String(field).replace(/([A-Z])/g, '_$1').toLowerCase()
    const numericFields = new Set(['maxGrossWt', 'tareWeight', 'capacity', 'freeDays', 'manufactureYear', 'perDiem'])
    const isNumeric = numericFields.has(field)
    const dbValue = isNumeric ? (value === '' ? null : Number(value)) : value === '' ? null : value
    const localValue = isNumeric ? (value === '' ? null : Number(value)) : value === '' ? null : value
    if (isNumeric && dbValue !== null && Number.isNaN(dbValue)) return Promise.resolve({ error: 'type a number.' })
    const before = (c as unknown as Record<string, unknown>)[String(field)]
    const done = Promise.resolve(supabase
      .from('containers')
      .update({ [column]: dbValue })
      .eq('id', containerId)
      .select('id'))
      .then(({ data, error }) => {
        if (error || !data || data.length === 0) {
          console.error('updateContainer failed', error)
          set((s) => ({ containers: s.containers.map((x) => (x.id === containerId ? { ...x, [field]: before } as typeof x : x)) }))
          return { error: error ? error.message : 'Not saved: you do not have access to change this container.' }
        }
        return { error: null }
      })
    set((s) => ({
      containers: s.containers.map((x) => (x.id === containerId ? { ...x, [field]: localValue } : x)),
      activities: log(s.activities, containerId, actor, `${String(field)} updated`),
    }))
    return done
  },

  fetchPartyChildren: async (partyId) => {
    const [branches, persons, docs] = await Promise.all([
      supabase.from('party_branches').select('*').eq('party_id', partyId).order('sr_no'),
      supabase.from('party_authorized_persons').select('*').eq('party_id', partyId),
      supabase.from('party_documents').select('*').eq('party_id', partyId).order('uploaded_at', { ascending: false }),
    ])
    set((s) => ({
      partyBranches: [
        ...s.partyBranches.filter((b) => b.partyId !== partyId),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...((branches.data as any[]) ?? []).map(rowToPartyBranch),
      ],
      partyAuthorizedPersons: [
        ...s.partyAuthorizedPersons.filter((p) => p.partyId !== partyId),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...((persons.data as any[]) ?? []).map(rowToPartyAuthorizedPerson),
      ],
      partyDocuments: [
        ...s.partyDocuments.filter((d) => d.partyId !== partyId),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...((docs.data as any[]) ?? []).map(rowToPartyDocument),
      ],
    }))
  },

  addPartyBranch: async (partyId, branch) => {
    const { data, error } = await supabase
      .from('party_branches')
      .insert({
        party_id: partyId,
        address_type: branch.addressType,
        sr_no: branch.srNo,
        city: branch.city,
        address: branch.address,
        state: branch.state,
        country: branch.country,
        postal_code: branch.postalCode,
        gst_number: branch.gstNumber,
        contact_person: branch.contactPerson,
        email: branch.email,
        phone: branch.phone,
        fax: branch.fax,
        bank_branch: branch.bankBranch,
        account_type: branch.accountType,
        account_number: branch.accountNumber,
        ifsc: branch.ifsc,
      })
      .select()
      .single()
    if (error || !data) return { error: error?.message ?? 'Could not add branch.' }
    set((s) => ({ partyBranches: [...s.partyBranches, rowToPartyBranch(data)] }))
    return { error: null }
  },

  addPartyAuthorizedPerson: async (partyId, person) => {
    const { data, error } = await supabase
      .from('party_authorized_persons')
      .insert({
        party_id: partyId,
        name: person.name,
        designation: person.designation,
        contact_number: person.contactNumber,
        email: person.email,
        location: person.location,
      })
      .select()
      .single()
    if (error || !data) return { error: error?.message ?? 'Could not add authorized person.' }
    set((s) => ({ partyAuthorizedPersons: [...s.partyAuthorizedPersons, rowToPartyAuthorizedPerson(data)] }))
    return { error: null }
  },

  uploadPartyDocument: async (partyId, documentName, file, actor, docKind) => {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${partyId}/${Date.now()}_${safeName}`

    const { error: uploadErr } = await supabase.storage.from('party-documents').upload(path, file)
    if (uploadErr) return { error: uploadErr.message }

    const { data, error: insertErr } = await supabase
      .from('party_documents')
      .insert({
        party_id: partyId,
        document_name: documentName,
        storage_path: path,
        uploaded_by: actor,
        uploaded_at: now(),
        ...(docKind ? { doc_kind: docKind } : {}),
      })
      .select()
      .single()
    if (insertErr || !data) return { error: insertErr?.message ?? 'Upload succeeded but saving the record failed.' }

    const party = get().parties.find((p) => p.id === partyId)
    // Ameya 14 Dec: on RKS an upload never asks for an approval, so no "Party document" entry is added to Approvals there.
    if (rksDocsFree()) {
      set((s) => ({ partyDocuments: [rowToPartyDocument(data), ...s.partyDocuments] }))
      return { error: null }
    }
    set((s) => ({
      partyDocuments: [rowToPartyDocument(data), ...s.partyDocuments],
      // Notify Admin — same Approvals-queue mechanism every other
      // notification in this app uses (badge count + list), not a real
      // approval gate: the document is already saved regardless of decision.
      approvals: [
        {
          id: apId(),
          entityType: 'party_document' as const,
          entityId: partyId,
          bookingId: null,
          summary: `${documentName} uploaded for ${party?.legalName ?? 'a party'}${party?.code ? ` (${party.code})` : ''}`,
          requestedBy: actor,
          requestedAt: now(),
          status: 'Pending' as const,
        },
        ...s.approvals,
      ],
    }))
    return { error: null }
  },

  getPartyDocumentUrl: async (storagePath) => {
    const { data, error } = await supabase.storage.from('party-documents').createSignedUrl(storagePath, 60)
    if (error || !data) return null
    return data.signedUrl
  },

  createBooking: async (b, chargeLines, opts) => {
    const actor = opts?.actor ?? 'Ops'
    const isAdmin = opts?.isAdmin ?? false
    // Booking placement itself is never gated — only the initial costing is.
    // Admin's costing goes straight onto the charge sheet; anyone else's
    // goes to a single pending Approval instead (raised below, after the
    // booking exists, via requestChargeApproval).
    const applyChargesDirectly = isAdmin || chargeLines.length === 0

    // The reference is allocated by the database, never computed here.
    //
    // This used to scan the bookings loaded in the store, take the highest
    // sequence it could see and add one, with the financial year written in
    // as the literal '2627'. Two people booking at the same moment both read
    // the same maximum and minted the same reference; a browser mid-fetch saw
    // a lower one and reused a number already issued; and every booking made
    // after March 2027 would have carried the wrong year for ever.
    //
    // allocate_booking_ref() uses the same atomic per-tenant, per-year
    // counter that numbers invoices and BLs (migration 0085).
    const key = opts?.key
    // this form has sent a save before and nobody knows how it ended: the booking may be there
    const before = key?.tried ? await sendTwice<any>(() => supabase.from('bookings').select('*').eq('id', key.id).maybeSingle()) : null // eslint-disable-line @typescript-eslint/no-explicit-any
    if (before?.error) {
      bkInsertOutcome.set(key!.id, Promise.resolve({ ok: false, message: before.error.message ?? '', lost: true, safe: true }))
      return key!.id
    }
    // a number this form was given and could not use is used now
    const { data: allocated, error: refErr } = before?.data ? { data: before.data.booking_ref, error: null } : key?.ref ? { data: key.ref, error: null } : await supabase.rpc('allocate_booking_ref')
    if (refErr || !allocated) {
      console.error('createBooking: could not allocate a booking reference', refErr)
      return null
    }
    const bookingRef = allocated as string
    const id = bookingRef
    if (key) { key.ref = bookingRef; key.tried = true }
    const booking: Booking = {
      ...b,
      id,
      module: 'nvocc',
      bookingRef,
      // No HBL number is invented at creation. The old one was
      // `KLHBL25` + the booking's own sequence -- a second number meaning the
      // same thing as the BL's, with the year wrong and the counter borrowed.
      // A house BL number is allocated from the BL series when a BL is
      // actually made (see DocumentMakerTab), which is the only moment an
      // HBL exists.
      hblNo: null,
      cancelled: false,
      createdAt: now(),
      workflowStatus: 'Booked',
    }
    const newLines = chargeLines.map((c) => ({ ...c, id: uid('ch'), bookingId: id }))
    set((s) => ({
      bookings: [booking, ...(key ? s.bookings.filter((x) => x.id !== id) : s.bookings)],
      charges: applyChargesDirectly
        ? [...newLines, ...s.charges]
        : s.charges,
      activities: log(s.activities, id, actor, `Booking created — ${bookingRef}`),
    }))

    if (!applyChargesDirectly) {
      get().requestChargeApproval(
        id,
        chargeLines.map((c) => ({ ...c, bookingId: id })),
        `Initial costing on ${bookingRef} — ${chargeLines.length} line(s)`,
        actor,
      )
    }

    // Persist to Supabase in the background — UI already updated optimistically
    // above, so this doesn't block the wizard. On success, patch the real DB
    // uuid onto the booking (dbId) so it's ready for documents/etc. later.
    let resolveOutcome: (r: FfInsertOutcome) => void = () => undefined
    if (key) bkInsertOutcome.set(id, new Promise<FfInsertOutcome>((res) => { resolveOutcome = res }))
    ;(async () => {
      const plainRow = bookingToInsertRow(booking), row: typeof plainRow = key ? { ...plainRow, ...({ id: key.id } as object) } : plainRow
      let { data, error }: { data: any; error: { message: string; code?: string } | null } = before?.data ? { data: before.data, error: null } : await supabase // eslint-disable-line @typescript-eslint/no-explicit-any
        .from('bookings')
        .insert(row)
        .select()
        .single()
      let again = !!before?.data
      if (key && error && answerLost(error)) {
        // the answer was lost: the same booking is sent once more, and when it is there already the database says so
        await new Promise((r) => setTimeout(r, 2000))
        ;({ data, error } = await supabase.from('bookings').insert(row).select().single())
      }
      if (key && error?.code === '23505') {
        const there = await sendTwice(() => supabase.from('bookings').select('*').eq('id', key.id).maybeSingle())
        if (there.data) { data = there.data; error = null; again = true }
        else if (there.error) error = { message: there.error.message ?? '' }
      }
      if (error || !data) {
        if (key) {
          console.error('createBooking: failed to persist to Supabase', error)
          const lost = answerLost(error)
          // no booking in the list that may not exist; a number the database would not take is not tried again
          set((s) => ({ bookings: s.bookings.filter((x) => x.id !== id || !!x.dbId), charges: s.charges.filter((c) => !newLines.includes(c)) }))
          if (error?.code === '23505') key.ref = undefined
          resolveOutcome({ ok: false, message: error?.message ?? 'The booking could not be saved.', lost, safe: true })
          return
        }
        saveFailed('createBooking: failed to persist to Supabase', error)
        return
      }
      if (again) {
        const real = rowToBooking(data)
        set((s) => ({ bookings: s.bookings.map((x) => (x.id === id ? real : x)) }))
        const { count, error: cErr } = await supabase.from('booking_charges').select('id', { count: 'exact', head: true }).eq('booking_id', data.id)
        if (applyChargesDirectly && newLines.length && (cErr || count)) set((s) => ({ charges: s.charges.filter((c) => !newLines.includes(c)) })) // the lines are there from the first save
      }
      const dbId = data.id as string
      set((s) => ({
        bookings: s.bookings.map((x) => (x.id === id ? { ...x, dbId, freeDays: data.free_days ?? null, freeDaysOrigin: data.free_days_origin ?? x.freeDaysOrigin, freeDaysDest: data.free_days_dest ?? x.freeDaysDest } : x)),
      }))
      // a line that was removed again while the booking was being saved is not saved any more
      resolveOutcome({ ok: true, id, dbId, again })
      const still = newLines.filter((l) => get().charges.some((c) => c.id === l.id))
      if (applyChargesDirectly && still.length) await saveCharges(dbId, still, 'createBooking: failed to persist charges')
    })()

    return id
  },

  cancelBooking: (bookingId, reason, by) => stopBooking(set, get, {
    bookingId, reason, by, kind: 'cancel',
  }),

  voidBooking: (bookingId, reason, by) => stopBooking(set, get, {
    bookingId, reason, by, kind: 'void',
  }),

  updateShipmentDates: (bookingId, dates, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking) return s
      const changed: string[] = []
      if (dates.etd !== undefined && dates.etd !== booking.etd) changed.push(`ETD → ${dates.etd}`)
      if (dates.eta !== undefined && dates.eta !== booking.eta) changed.push(`ETA → ${dates.eta}`)
      if (changed.length === 0) return s
      persistBookingUpdate(booking.dbId, { etd: dates.etd, eta: dates.eta }, 'updateShipmentDates')
      return {
        bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, ...dates } : b)),
        activities: log(s.activities, bookingId, actor, `Shipment dates updated — ${changed.join(', ')}`),
      }
    }),

  updateShipmentPorts: (bookingId, fields, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking) return s
      const changed: string[] = []
      if (fields.portOfReceipt !== undefined && fields.portOfReceipt !== (booking.portOfReceipt ?? ''))
        changed.push(`Port of Receipt → ${fields.portOfReceipt}`)
      if (fields.pol !== undefined && fields.pol !== booking.pol)
        changed.push(`Port of Loading → ${fields.pol}`)
      if (fields.pod !== undefined && fields.pod !== booking.pod)
        changed.push(`Port of Destination → ${fields.pod}`)
      if (
        fields.finalPlaceOfDischarge !== undefined &&
        fields.finalPlaceOfDischarge !== (booking.finalPlaceOfDischarge ?? '')
      )
        changed.push(`Final Place of Discharge → ${fields.finalPlaceOfDischarge}`)
      if (fields.transhipment !== undefined && fields.transhipment !== booking.transhipment)
        changed.push(`Transhipment → ${fields.transhipment}`)
      if (changed.length === 0) return s
      persistBookingUpdate(
        booking.dbId,
        {
          port_of_receipt: fields.portOfReceipt,
          pol: fields.pol,
          pod: fields.pod,
          final_place_of_discharge: fields.finalPlaceOfDischarge,
          transhipment: fields.transhipment,
        },
        'updateShipmentPorts',
      )
      return {
        bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, ...fields } : b)),
        activities: log(s.activities, bookingId, actor, `Ports updated — ${changed.join(', ')}`),
      }
    }),

  saveBookingEdits: async (bookingId, draft, actor, baseVersion, reason) => {
    const booking = get().bookings.find((b) => b.id === bookingId)
    if (!booking) return

    const entries = Object.entries(draft).filter(
      ([field, value]) => (booking[field as keyof typeof booking] ?? '') !== ((value as unknown) ?? ''),
    )
    if (entries.length === 0) return

    const columns: Record<string, unknown> = {}
    const labels: string[] = []
    for (const [field, value] of entries) {
      // camelCase -> snake_case, the same mapping the rest of the store uses.
      const column = field.replace(/([A-Z])/g, '_$1').toLowerCase()
      // Empty strings must not be written into numeric or date columns.
      columns[column] = value === '' ? null : value
      labels.push(BOOKING_FIELD_LABEL[field] ?? field)
    }

    if (reason) columns.edit_reason = reason

    // No database row means nothing can be saved. Updating local state alone
    // would show a change that vanishes on the next load, which is how edits
    // came to look saved when they were not.
    if (!booking.dbId) {
      throw new Error('This booking is not in the database, so it cannot be edited.')
    }
    let q = supabase.from('bookings').update(columns).eq('id', booking.dbId)
    if (baseVersion !== undefined) q = q.eq('version', baseVersion)
    const { data: saved, error } = await q.select('id')
    if (error) throw new Error(error.message)
    if (baseVersion !== undefined && (saved ?? []).length === 0) {
      throw new Error('Someone else changed this booking while you were editing. Nothing was saved. Reload the page to see their changes, then make your edit again.')
    }

    set((st) => ({
      bookings: st.bookings.map((b) =>
        b.id === bookingId ? { ...b, ...(draft as Partial<typeof b>) } : b,
      ),
      activities: log(
        st.activities,
        bookingId,
        actor,
        'Booking edited — ' + labels.join(', '),
      ),
    }))
  },

  updateBookingDocumentField: (bookingId, field, value, actor) =>
    set((st) => {
      const booking = st.bookings.find((b) => b.id === bookingId)
      if (!booking) return st
      const current = booking[field]
      // Numeric columns must not be written as '' — Postgres rejects it.
      const numeric = field === 'measurementM3' || field === 'netWeightKg'
      const next = numeric ? (value === '' ? null : Number(value)) : value
      if ((current ?? '') === (next ?? '')) return st

      persistBookingUpdate(
        booking.dbId,
        { [BOOKING_DOCUMENT_COLUMNS[field]]: next === '' ? null : next },
        'updateBookingDocumentField',
      )
      return {
        bookings: st.bookings.map((b) =>
          b.id === bookingId ? { ...b, [field]: next } : b,
        ),
        activities: log(
          st.activities,
          bookingId,
          actor,
          `${BOOKING_DOCUMENT_LABELS[field]} → ${value || '(cleared)'}`,
        ),
      }
    }),

  updatePlannedDate: (bookingId, field, value, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking || (booking[field] ?? '') === value) return s
      const column = field.replace(/([A-Z])/g, '_$1').toLowerCase()
      persistBookingUpdate(booking.dbId, { [column]: value }, 'updatePlannedDate')
      return {
        bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, [field]: value } : b)),
        activities: log(s.activities, bookingId, actor, `${PLANNED_DATE_FIELD_LABELS[field]} set → ${value}`),
      }
    }),

  setBookingWorkflowStatus: (bookingId, status, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking || booking.workflowStatus === status) return s
      persistBookingUpdate(
        booking.dbId,
        { workflow_status: status, cancelled: status === 'Cancelled' },
        'setBookingWorkflowStatus',
      )
      return {
        bookings: s.bookings.map((b) =>
          b.id === bookingId
            ? { ...b, workflowStatus: status, cancelled: status === 'Cancelled' }
            : b,
        ),
        activities: log(s.activities, bookingId, actor, `Booking status → ${status}`),
      }
    }),

  setHazmatStatus: (bookingId, status, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking || booking.hazmatStatus === status) return s
      persistBookingUpdate(booking.dbId, { hazmat_status: status }, 'setHazmatStatus')
      return {
        bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, hazmatStatus: status } : b)),
        activities: log(s.activities, bookingId, actor, `Product info: cargo marked ${status}`),
      }
    }),

  updateHazmatDetail: (bookingId, field, value, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking || (booking.hazmatDetails?.[field] ?? '') === value) return s
      const nextDetails = { ...booking.hazmatDetails, [field]: value }
      persistBookingUpdate(booking.dbId, { hazmat_details: nextDetails }, 'updateHazmatDetail')
      return {
        bookings: s.bookings.map((b) =>
          b.id === bookingId
            ? { ...b, hazmatDetails: nextDetails }
            : b,
        ),
        activities: log(s.activities, bookingId, actor, `Hazmat ${field} updated`),
      }
    }),

  updateContainerInfoField: (bookingId, field, value, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking) return s
      const column = field.replace(/([A-Z])/g, '_$1').toLowerCase()
      const applied: string | number = NUMERIC_BOOKING_FIELDS.has(field) ? Number(value) || 0 : value
      if ((booking[field] ?? '') === applied) return s
      persistBookingUpdate(booking.dbId, { [column]: applied }, 'updateContainerInfoField')
      return {
        bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, [field]: applied } : b)),
        activities: log(s.activities, bookingId, actor, `${CONTAINER_INFO_FIELD_LABELS[field]} updated`),
      }
    }),

  requestBookingFieldChange: (bookingId, field, label, value, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking) return s
      const current = String((booking as unknown as Record<string, unknown>)[field] ?? '')
      if (current === value) return s
      // Refuse a duplicate request while one's already pending on this field.
      const alreadyPending = s.approvals.some(
        (a) => a.bookingId === bookingId && a.status === 'Pending' && a.fieldChange?.field === field,
      )
      if (alreadyPending) return s
      return {
        approvals: [
          {
            id: apId(),
            entityType: 'booking_field_edit' as const,
            entityId: bookingId,
            bookingId,
            summary: `${label} change on ${booking.bookingRef}: ${current || '—'} → ${value}`,
            requestedBy: actor,
            requestedAt: now(),
            status: 'Pending' as const,
            fieldChange: { field, value },
          },
          ...s.approvals,
        ],
        activities: log(s.activities, bookingId, actor, `Requested ${label.toLowerCase()} change → ${value} (Admin approval required)`),
      }
    }),

  requestFfFieldChange: (shipmentId, field, label, value, actor) =>
    set((s) => {
      const shipment = s.ffShipments.find((f) => f.id === shipmentId)
      if (!shipment) return s
      const current = String((shipment as unknown as Record<string, unknown>)[field] ?? '')
      if (current === value) return s
      const alreadyPending = s.approvals.some(
        (a) => a.entityId === shipmentId && a.status === 'Pending' && a.fieldChange?.field === field,
      )
      if (alreadyPending) return s
      return {
        approvals: [
          {
            id: apId(),
            entityType: 'ff_field_edit' as const,
            entityId: shipmentId,
            bookingId: null,
            summary: `${label} change on ${shipment.ref}: ${current || '—'} → ${value}`,
            requestedBy: actor,
            requestedAt: now(),
            status: 'Pending' as const,
            fieldChange: { field, value },
          },
          ...s.approvals,
        ],
        activities: log(s.activities, shipmentId, actor, `Requested ${label.toLowerCase()} change → ${value} (Admin approval required)`),
      }
    }),

  updateContainerDetails: (bookingId, details, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking) return s
      persistBookingUpdate(booking.dbId, { container_details: details }, 'updateContainerDetails')
      return {
        bookings: s.bookings.map((b) =>
          b.id === bookingId ? { ...b, containerDetails: details, containerNos: numbersInDetails(details) } : b,
        ),
        activities: log(s.activities, bookingId, actor, 'Container details updated'),
      }
    }),

  updateVesselLegs: (bookingId, legs, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking) return s
      persistBookingUpdate(booking.dbId, { vessel_legs: legs }, 'updateVesselLegs')
      return {
        bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, vesselLegs: legs } : b)),
        activities: log(s.activities, bookingId, actor, 'Vessel legs updated'),
      }
    }),

  updateTransshipmentAgent: (bookingId, value, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking || (booking.transshipmentAgent ?? '') === value) return s
      persistBookingUpdate(booking.dbId, { transshipment_agent: value }, 'updateTransshipmentAgent')
      return {
        bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, transshipmentAgent: value } : b)),
        activities: log(s.activities, bookingId, actor, 'Transshipment agent updated'),
      }
    }),

  updateEmptyYardField: (bookingId, field, value, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking || (booking[field] ?? '') === value) return s
      const label = field === 'emptyContainerYardOrigin' ? 'Empty container yard (origin)' : 'Empty container yard (destination)'
      const column = field.replace(/([A-Z])/g, '_$1').toLowerCase()
      persistBookingUpdate(booking.dbId, { [column]: value }, 'updateEmptyYardField')
      return {
        bookings: s.bookings.map((b) => (b.id === bookingId ? { ...b, [field]: value } : b)),
        activities: log(s.activities, bookingId, actor, `${label} updated`),
      }
    }),

  updateBookingDepot: (bookingId, role, depotId, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking) return s
      const field = role === 'pickup' ? 'depotId' : 'returnDepotId'
      if ((booking[field] ?? null) === depotId) return s

      // depot_id is also mirrored to the legacy empty_yard_id column, which
      // migration 0046 made the same value. Leaving them to diverge is what
      // produced a CRO with a blank depot in the first place: one column was
      // written and the other was read.
      const columns: Record<string, unknown> =
        role === 'pickup'
          ? { depot_id: depotId, empty_yard_id: depotId }
          : { return_depot_id: depotId }
      persistBookingUpdate(booking.dbId, columns, 'updateBookingDepot')

      const label = role === 'pickup' ? 'Empty pickup depot' : 'Empty drop-off depot'
      return {
        bookings: s.bookings.map((b) =>
          b.id === bookingId
            ? {
                ...b,
                [field]: depotId,
                ...(role === 'pickup' ? { emptyYardId: depotId } : {}),
              }
            : b,
        ),
        activities: log(s.activities, bookingId, actor, `${label} updated`),
      }
    }),

  updateBookingPodAgent: (bookingId, agentId, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      if (!booking || (booking.podAgentId ?? null) === agentId) return s
      persistBookingUpdate(booking.dbId, { pod_agent_id: agentId }, 'updateBookingPodAgent')
      return {
        bookings: s.bookings.map((b) =>
          b.id === bookingId ? { ...b, podAgentId: agentId } : b,
        ),
        activities: log(s.activities, bookingId, actor, 'POD agent updated'),
      }
    }),

  markMilestone: (bookingId, key, actor, completedAt) =>
    set((s) => {
      if (s.milestones.some((m) => m.bookingId === bookingId && m.key === key && m.completedAt)) return s
      const label = key.replace(/_/g, ' ')
      const resolvedAt = completedAt ?? now()
      persistMilestoneUpsert(findDbId(s.bookings, bookingId), key, resolvedAt, actor)
      return {
        milestones: [
          ...s.milestones.filter((m) => !(m.bookingId === bookingId && m.key === key)),
          { bookingId, key, completedAt: resolvedAt, completedBy: actor },
        ],
        activities: log(s.activities, bookingId, actor, `Milestone: ${label}`),
      }
    }),

  updateMilestoneDate: (bookingId, key, completedAt, actor) =>
    set((s) => {
      const entry = s.milestones.find((m) => m.bookingId === bookingId && m.key === key)
      if (!entry || !entry.completedAt || entry.completedAt === completedAt) return s
      const label = key.replace(/_/g, ' ')
      persistMilestoneUpsert(findDbId(s.bookings, bookingId), key, completedAt, actor)
      return {
        milestones: s.milestones.map((m) =>
          m.bookingId === bookingId && m.key === key ? { ...m, completedAt, completedBy: actor } : m,
        ),
        activities: log(s.activities, bookingId, actor, `Milestone date corrected (Admin): ${label} → ${completedAt}`),
      }
    }),

  generateCro: (bookingId, validUntil) =>
    set((s) => {
      if (s.cros.some((c) => c.bookingId === bookingId)) return s
      // No date given → default to 3 days from today, not left blank.
      const resolvedValidUntil =
        validUntil || new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
      persistCroInsert(findDbId(s.bookings, bookingId), resolvedValidUntil)
      persistMilestoneUpsert(findDbId(s.bookings, bookingId), 'cro_released', now(), 'MNR')
      return {
        cros: [
          { id: uid('cro'), bookingId, status: 'Issued', containerNo: null, issuedAt: now(), validUntil: resolvedValidUntil },
          ...s.cros,
        ],
        documents: [
          { id: uid('doc'), bookingId, docType: 'CRO' as const, status: 'uploaded' as const, uploadedBy: 'MNR', uploadedAt: now() },
          ...s.documents,
        ],
        milestones: [
          ...s.milestones.filter((m) => !(m.bookingId === bookingId && m.key === 'cro_released')),
          { bookingId, key: 'cro_released', completedAt: now(), completedBy: 'MNR' },
        ],
        activities: log(
          s.activities,
          bookingId,
          'MNR',
          `CRO generated and issued${resolvedValidUntil ? ` — valid until ${resolvedValidUntil}` : ''}`,
        ),
      }
    }),

  updateCroValidity: (bookingId, validUntil, actor) =>
    set((s) => {
      const cro = s.cros.find((c) => c.bookingId === bookingId)
      if (!cro || cro.validUntil === validUntil) return s
      persistCroValidity(findDbId(s.bookings, bookingId), validUntil)
      return {
        cros: s.cros.map((c) => (c.bookingId === bookingId ? { ...c, validUntil } : c)),
        activities: log(s.activities, bookingId, actor, `CRO validity updated → ${validUntil}`),
      }
    }),

  croPickup: (bookingId, containerNo) =>
    set((s) => {
      const dbId = findDbId(s.bookings, bookingId)
      const booking = s.bookings.find((b) => b.id === bookingId)
      persistCroUpdate(dbId, 'Container picked up', containerNo)
      persistMilestoneUpsert(dbId, 'container_picked_up', now(), 'MNR')
      persistContainerActivityUpsert(dbId, 'gate_out', now())
      // The number goes into the per-container table, which is the one place
      // container numbers live; the flat list is derived from it.
      const pickedDetails = withContainerNumber(booking?.containerDetails, containerNo)
      if (booking) persistBookingUpdate(dbId, { container_details: pickedDetails }, 'croPickup')
      return {
        cros: s.cros.map((c) =>
          c.bookingId === bookingId ? { ...c, status: 'Container picked up', containerNo } : c,
        ),
        bookings: s.bookings.map((b) =>
          b.id === bookingId
            ? { ...b, containerDetails: pickedDetails, containerNos: numbersInDetails(pickedDetails) }
            : b,
        ),
        milestones: [
          ...s.milestones.filter((m) => !(m.bookingId === bookingId && m.key === 'container_picked_up')),
          { bookingId, key: 'container_picked_up', completedAt: now(), completedBy: 'MNR' },
        ],
        containerActivities: {
          ...s.containerActivities,
          [bookingId]: (s.containerActivities[bookingId] ?? CONTAINER_ACTIVITY_DEFS.map((d) => ({ ...d, completedAt: null }))).map(
            (a) => (a.key === 'gate_out' ? { ...a, completedAt: now() } : a),
          ),
        },
        activities: log(s.activities, bookingId, 'MNR', `Container ${containerNo} picked up — gate-out logged`),
      }
    }),

  saveBl: (bookingId, fields, actor, role) =>
    set((s) => {
      const dbId = findDbId(s.bookings, bookingId)
      const existing = s.blStates.find((b) => b.bookingId === bookingId)
      const versions = s.blVersions.filter((v) => v.bookingId === bookingId)
      const version: BlVersion = {
        id: uid('blv'),
        bookingId,
        version: versions.length + 1,
        fields,
        editedBy: actor,
        editedByRole: role,
        editedAt: now(),
        amendment: existing?.lifecycle === 'Approved' || existing?.lifecycle === 'Released',
      }
      persistBlVersionInsert(dbId, version)
      persistBlStateUpsert(dbId, existing ? 'Edited' : 'Draft', existing?.releaseType ?? null, fields)
      return {
        blVersions: [...s.blVersions, version],
        blStates: existing
          ? s.blStates.map((b) =>
              b.bookingId === bookingId ? { ...b, currentFields: fields, lifecycle: 'Edited' } : b,
            )
          : [...s.blStates, { bookingId, lifecycle: 'Draft', releaseType: null, currentFields: fields }],
        activities: log(s.activities, bookingId, actor, `BL draft v${version.version} saved (${role})`),
      }
    }),

  submitCustomerBlEdit: (bookingId, changes, actor) =>
    set((s) => {
      const booking = s.bookings.find((b) => b.id === bookingId)
      // Note: the approval itself stays local-only — the cross-cutting
      // `approvals` table isn't part of the NVOCC pilot schema yet.
      persistBlStatePatch(booking?.dbId, { lifecycle: 'Awaiting approval' }, 'submitCustomerBlEdit')
      return {
        blStates: s.blStates.map((b) =>
          b.bookingId === bookingId ? { ...b, lifecycle: 'Awaiting approval' } : b,
        ),
        approvals: [
          {
            id: apId(),
            entityType: 'bl_edit' as const,
            entityId: bookingId,
            bookingId,
            summary: `Customer edit on ${booking?.bookingRef ?? 'a booking'}: ${Object.keys(changes).join(', ')}`,
            requestedBy: actor,
            requestedAt: now(),
            status: 'Pending' as const,
            payload: changes,
          },
          ...s.approvals,
        ],
        activities: log(s.activities, bookingId, actor, 'BL edit submitted for approval'),
      }
    }),

  approveBl: (bookingId, actor) =>
    set((s) => {
      const dbId = findDbId(s.bookings, bookingId)
      persistBlStatePatch(dbId, { lifecycle: 'Approved' }, 'approveBl')
      persistMilestoneUpsert(dbId, 'bl_draft_approved', now(), actor)
      return {
        blStates: s.blStates.map((b) =>
          b.bookingId === bookingId ? { ...b, lifecycle: 'Approved' } : b,
        ),
        milestones: [
          ...s.milestones.filter((m) => !(m.bookingId === bookingId && m.key === 'bl_draft_approved')),
          { bookingId, key: 'bl_draft_approved', completedAt: now(), completedBy: actor },
        ],
        activities: log(s.activities, bookingId, actor, 'BL approved and locked (Admin)'),
      }
    }),

  releaseBl: (bookingId, releaseType) =>
    set((s) => {
      const dbId = findDbId(s.bookings, bookingId)
      persistBlStatePatch(dbId, { lifecycle: 'Released', release_type: releaseType }, 'releaseBl')
      persistMilestoneUpsert(dbId, 'original_bl_released', now(), 'Ops')
      return {
        blStates: s.blStates.map((b) =>
          b.bookingId === bookingId ? { ...b, lifecycle: 'Released', releaseType } : b,
        ),
        milestones: [
          ...s.milestones.filter((m) => !(m.bookingId === bookingId && m.key === 'original_bl_released')),
          { bookingId, key: 'original_bl_released', completedAt: now(), completedBy: 'Ops' },
        ],
        activities: log(s.activities, bookingId, 'Ops', `BL released — ${releaseType}`),
      }
    }),

  uploadDocument: (bookingId, docType, actor) =>
    set((s) => {
      persistDocumentInsert(findDbId(s.bookings, bookingId), docType, actor)
      return {
        documents: [
          { id: uid('doc'), bookingId, docType, status: 'uploaded' as const, uploadedBy: actor, uploadedAt: now() },
          ...s.documents,
        ],
        activities: log(s.activities, bookingId, actor, `Document uploaded: ${docType}`),
      }
    }),

  fetchDocuments: async (bookingId) => {
    const dbId = findDbId(get().bookings, bookingId)
    if (!dbId) return
    const { data, error } = await supabase
      .from('booking_documents')
      .select('*')
      .eq('booking_id', dbId)
      .order('uploaded_at', { ascending: false })
    if (error || !data) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fetched = (data as any[]).map((row) => ({
      id: row.id as string,
      bookingId,
      docType: row.doc_type as BookingDocument['docType'],
      status: row.status as DocStatus,
      uploadedBy: row.uploaded_by,
      uploadedAt: row.uploaded_at,
      storagePath: row.storage_path ?? undefined,
    }))
    set((s) => {
      const existingIds = new Set(s.documents.map((d) => d.id))
      const newOnes = fetched.filter((d) => !existingIds.has(d.id))
      return { documents: [...newOnes, ...s.documents] }
    })
  },

  uploadDocumentFile: async (bookingId, docType, actor, file) => {
    const dbId = findDbId(get().bookings, bookingId)
    if (!dbId) {
      return { error: 'This booking is demo data (not yet saved to the database) — real upload is unavailable for it.' }
    }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${dbId}/${docType}/${Date.now()}_${safeName}`

    const { error: uploadErr } = await supabase.storage.from('booking-documents').upload(path, file)
    if (uploadErr) return { error: uploadErr.message }

    const { data, error: insertErr } = await supabase
      .from('booking_documents')
      .insert({
        booking_id: dbId,
        doc_type: docType,
        status: 'uploaded',
        storage_path: path,
        uploaded_by: actor,
        uploaded_at: now(),
      })
      .select()
      .single()
    if (insertErr || !data) return { error: insertErr?.message ?? 'Upload succeeded but saving the record failed.' }

    set((s) => ({
      documents: [
        {
          id: data.id as string,
          bookingId,
          docType,
          status: 'uploaded',
          uploadedBy: actor,
          uploadedAt: data.uploaded_at as string,
          storagePath: path,
        },
        ...s.documents.filter((d) => !(d.bookingId === bookingId && d.docType === docType && !d.storagePath)),
      ],
      activities: log(s.activities, bookingId, actor, `Document uploaded: ${docType} (${file.name})`),
    }))
    docsMissingChanged() // 1750 (change 10): an open NVOCC proforma's Docs missing list reads again
    return { error: null }
  },

  getDocumentUrl: async (storagePath) => {
    const { data, error } = await supabase.storage
      .from('booking-documents')
      .createSignedUrl(storagePath, 60)
    if (error || !data) return null
    return data.signedUrl
  },

  fetchFfDocuments: async (shipmentId) => {
    const dbId = findFfDbId(get().ffShipments, shipmentId)
    if (!dbId) return
    const { data, error } = await supabase
      .from('ff_documents')
      .select('*')
      .eq('ff_shipment_id', dbId)
      .order('uploaded_at', { ascending: false })
    if (error || !data) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fetched = (data as any[]).map((row) => ({
      id: row.id as string,
      bookingId: shipmentId,
      docType: row.doc_type as BookingDocument['docType'],
      status: row.status as DocStatus,
      uploadedBy: row.uploaded_by,
      uploadedAt: row.uploaded_at,
      storagePath: row.storage_path ?? undefined,
    }))
    set((s) => {
      const existingIds = new Set(s.documents.map((d) => d.id))
      const newOnes = fetched.filter((d) => !existingIds.has(d.id))
      return { documents: [...newOnes, ...s.documents] }
    })
  },

  uploadFfDocumentFile: async (shipmentId, docType, actor, file) => {
    const dbId = findFfDbId(get().ffShipments, shipmentId)
    if (!dbId) {
      return { error: 'This shipment is demo data (not yet saved to the database) — real upload is unavailable for it.' }
    }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${dbId}/${docType}/${Date.now()}_${safeName}`

    const { error: uploadErr } = await supabase.storage.from('ff-documents').upload(path, file)
    if (uploadErr) return { error: uploadErr.message }

    const { data, error: insertErr } = await supabase
      .from('ff_documents')
      .insert({
        ff_shipment_id: dbId,
        doc_type: docType,
        status: 'uploaded',
        storage_path: path,
        uploaded_by: actor,
        uploaded_at: now(),
      })
      .select()
      .single()
    if (insertErr || !data) return { error: insertErr?.message ?? 'Upload succeeded but saving the record failed.' }

    set((s) => ({
      documents: [
        {
          id: data.id as string,
          bookingId: shipmentId,
          docType,
          status: 'uploaded',
          uploadedBy: actor,
          uploadedAt: data.uploaded_at as string,
          storagePath: path,
        },
        ...s.documents.filter((d) => !(d.bookingId === shipmentId && d.docType === docType && !d.storagePath)),
      ],
      activities: log(s.activities, shipmentId, actor, `Document uploaded: ${docType} (${file.name})`),
    }))
    return { error: null }
  },

  getFfDocumentUrl: async (storagePath) => {
    const { data, error } = await supabase.storage
      .from('ff-documents')
      .createSignedUrl(storagePath, 60)
    if (error || !data) return null
    return data.signedUrl
  },

  markContainerActivity: (bookingId, key, completedAt, actor) => {
    const wasCompleted = get()
      .containerActivities[bookingId]?.find((a) => a.key === key)?.completedAt
    const resolvedAt = completedAt ?? now()
    persistContainerActivityUpsert(findDbId(get().bookings, bookingId), key, resolvedAt)
    set((s) => ({
      containerActivities: {
        ...s.containerActivities,
        [bookingId]: (s.containerActivities[bookingId] ?? CONTAINER_ACTIVITY_DEFS.map((d) => ({ ...d, completedAt: null }))).map(
          (a) => (a.key === key ? { ...a, completedAt: resolvedAt } : a),
        ),
      },
      activities: log(
        s.activities,
        bookingId,
        actor ?? 'Ops',
        wasCompleted
          ? `Container activity date corrected (Admin): ${key.replace(/_/g, ' ')} → ${completedAt}`
          : `Container activity: ${key.replace(/_/g, ' ')}`,
      ),
    }))
  },

  markContainerActivityForContainer: (bookingId, key, containerNo, completedAt, actor) => {
    const resolvedAt = completedAt ?? now()
    const dbId = findDbId(get().bookings, bookingId)
    persistContainerActivityMarkUpsert(dbId, key, containerNo, resolvedAt, actor)
    set((s) => {
      const existing = s.containerActivityMarks[bookingId] ?? []
      return {
        containerActivityMarks: {
          ...s.containerActivityMarks,
          [bookingId]: [
            ...existing.filter((m) => !(m.key === key && m.containerNo === containerNo)),
            { key, containerNo, completedAt: resolvedAt, markedBy: actor ?? null },
          ],
        },
      }
    })

    // Recompute the booking-level containerActivities entry for this key —
    // done once every container in the booking has a mark, undone if a
    // previously-marked container's date is edited back out.
    const state = get()
    const booking = state.bookings.find((b) => b.id === bookingId)
    const containerNos = (booking?.containerDetails ?? [])
      .map((c) => c.containerNo.trim())
      .filter(Boolean)
    const marks = state.containerActivityMarks[bookingId] ?? []
    const allDone =
      containerNos.length > 0 &&
      containerNos.every((no) => marks.some((m) => m.key === key && m.containerNo === no && m.completedAt))

    if (allDone) {
      const latest = containerNos
        .map((no) => marks.find((m) => m.key === key && m.containerNo === no)?.completedAt)
        .filter((d): d is string => !!d)
        .sort()
        .at(-1)!
      get().markContainerActivity(bookingId, key, latest, actor)
    } else {
      const wasComplete = state.containerActivities[bookingId]?.find((a) => a.key === key)?.completedAt
      if (wasComplete) {
        persistContainerActivityUpsert(dbId, key, null)
        set((s) => ({
          containerActivities: {
            ...s.containerActivities,
            [bookingId]: (
              s.containerActivities[bookingId] ?? CONTAINER_ACTIVITY_DEFS.map((d) => ({ ...d, completedAt: null }))
            ).map((a) => (a.key === key ? { ...a, completedAt: null } : a)),
          },
        }))
      }
    }
  },

  addCharge: (c) => {
    const line = { ...c, id: uid('ch') }
    set((s) => ({ charges: [...s.charges, line] }))
    const dbId = findDbId(get().bookings, c.bookingId)
    if (dbId) void saveCharges(dbId, [line], 'addCharge: failed to persist')
  },

  removeCharge: async (chargeId, why) => {
    const onScreen = get().charges.find((c) => c.id === chargeId)
    set((s) => ({ charges: s.charges.filter((c) => c.id !== chargeId) }))
    // Its own save may not have answered yet: the line still lands, so it is taken off in the database as soon as its id is known. A read may
    // have brought the saved line in the meantime, under that id.
    const dbId = onScreen?.dbId ?? (await chargeSaves.get(chargeId))
    if (!dbId) return null
    // removed twice (a read had brought it back under its database id, or it was pressed twice): it is gone already, which is no failure.
    // A line that stands on the screen after that was put back, and is taken off again.
    const leaving = chargesLeaving.get(dbId), standing = get().charges.find((c) => c.dbId === dbId)
    if (leaving) return leaving
    if (chargesGone.has(dbId) && !onScreen?.dbId && !standing) return null
    const charge = onScreen ?? standing
    chargesGone.set(dbId, Infinity)
    set((s) => ({ charges: s.charges.filter((c) => c.dbId !== dbId) }))
    const asked = takeOffCharge(dbId, why) // nothing deleted is said too, like on the Rates tab
    chargesLeaving.set(dbId, asked)
    const bad = await asked.finally(() => chargesLeaving.delete(dbId))
    if (!bad) { chargesGone.set(dbId, chargesAsked); return null }
    chargesGone.delete(dbId)
    console.error('removeCharge: failed to persist', bad)
    if (charge) set((s) => ({ charges: s.charges.some((c) => c.id === chargeId || c.dbId === dbId) ? s.charges : [...s.charges, { ...charge, dbId }] })) // it is still there
    return bad
  },

  requestChargeApproval: (bookingId, chargeLines, summary, actor) => {
    if (chargeLines.length === 0) return
    set((s) => ({
      approvals: [
        {
          id: apId(),
          entityType: 'booking_costing' as const,
          entityId: bookingId,
          bookingId,
          summary,
          requestedBy: actor,
          requestedAt: now(),
          status: 'Pending' as const,
          chargePayload: chargeLines,
        },
        ...s.approvals,
      ],
      activities: log(s.activities, bookingId, actor, `Requested costing approval — ${summary} (Admin approval required)`),
    }))
  },

  generateInvoice: (bookingId, type, chargeIds) =>
    set((s) => {
      const lines = s.charges
        .filter((c) => chargeIds.includes(c.id))
        .map((c) => ({ chargeLineId: c.id, chargeName: c.chargeName, amount: c.amount, currency: c.currency }))
      if (lines.length === 0) return s
      const invoiceNo = `${type === 'AR' ? 'KLI' : 'KLB'}-25-${String(400 + s.invoices.length)}`
      const invoice: Invoice = {
        id: uid('inv'),
        invoiceNo,
        bookingId,
        type,
        status: 'Draft',
        lines,
        zohoInvoiceId: null,
        createdAt: now(),
      }
      return {
        invoices: [invoice, ...s.invoices],
        activities: log(s.activities, bookingId, 'Finance', `${type} ${type === 'AR' ? 'invoice' : 'vendor bill'} drafted — ${invoiceNo}`),
      }
    }),

  advanceInvoice: (invoiceId) =>
    set((s) => {
      const inv = s.invoices.find((i) => i.id === invoiceId)
      if (!inv) return s
      const idx = INVOICE_CHAIN.indexOf(inv.status)
      if (idx < 0 || idx === INVOICE_CHAIN.length - 1) return s
      const next = INVOICE_CHAIN[idx + 1]
      // Finance approval gate → approvals queue entry when moving to Pending approval
      const extra: Partial<DataState> = {}
      if (next === 'Pending approval') {
        extra.approvals = [
          {
            id: apId(),
            entityType: 'invoice' as const,
            entityId: invoiceId,
            bookingId: inv.bookingId,
            summary: `${inv.type} ${inv.invoiceNo} awaiting finance approval`,
            requestedBy: 'Finance (auto)',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ]
      }
      return {
        ...extra,
        invoices: s.invoices.map((i) =>
          i.id === invoiceId
            ? { ...i, status: next, zohoInvoiceId: next === 'Zoho synced' ? `ZB-${Math.floor(Math.random() * 90000 + 10000)}` : i.zohoInvoiceId }
            : i,
        ),
        activities: log(s.activities, inv.bookingId, 'Finance', `Invoice ${inv.invoiceNo} → ${next}`),
      }
    }),

  /* ── MNR actions ─────────────────────────────────────────── */

  fleet: mockFleet,
  mnrJobs: [], // stored in the database; loaded by loadMnrJobs (persistedSlices.ts)
  mnrGateInPhotos: {},
  mnrDamagePhotos: {},

  registerGateIn: (input) => {
    // Flow 1 gates: min 6 photos + signed EIR before gate-in can finalize
    if (input.gateInPhotos < 6 || !input.eirSigned) return null
    const s = get()
    const container = s.fleet.find((f) => f.containerNo === input.containerNo)
    const id = uid('mnr')
    const job: MnrJob = {
      id,
      containerId: container?.id ?? '',
      containerNo: input.containerNo,
      bookingRef: input.bookingRef,
      depotId: input.depotId,
      stage: 'Initial Inspection',
      ocrMatched: !!input.bookingRef,
      overrideReason: input.overrideReason,
      sealIntact: input.sealIntact,
      gateInPhotos: input.gateInPhotos,
      eirSigned: true,
      gateInAt: now(),
      checklist: INSPECTION_CHECKLIST.map((c) => ({ ...c, pass: null })),
      cleanliness: null,
      cscExpiringSoon: container
        ? new Date(container.cscExpiry).getTime() - Date.now() < 90 * 86400000
        : false,
      ptiPass: null,
      contamination: false,
      damagePoints: [],
      engineeringRequired: false,
      estimates: [],
      lessorNotified: false,
      progressPct: 0,
      materialsDeviation: false,
      additionalDamagePending: false,
      cscRecertDone: false,
      ptiRepeatDone: false,
      punchList: [],
      qcSignedOff: false,
      vendorBill: null,
      rootCause: null,
      debitNoteIssued: false,
      warrantyClaim: 'None',
      costClass: null,
      outcome: null,
    }
    set((st) => ({
      mnrJobs: [job, ...st.mnrJobs],
      fleet: container
        ? st.fleet.map((f) =>
            f.id === container.id
              ? { ...f, status: 'Hold', depotId: input.depotId, custodianBookingRef: null, lastUsedDate: now().slice(0, 10) }
              : f,
          )
        : st.fleet,
      activities: log(
        st.activities,
        id,
        'Depot clerk',
        `Gate-in: ${input.containerNo}${input.bookingRef ? ` (booking ${input.bookingRef})` : ' (free-in)'}${
          input.sealIntact === false ? ' — SEAL BROKEN, cargo-claim event raised, priority inspection' : ''
        }${input.overrideReason ? ` — OCR override: ${input.overrideReason}` : ''} · EIR signed`,
      ),
    }))
    return id
  },

  uploadGateInPhoto: async (jobId, containerNo, file, actor) => {
    const { data: tenantId, error: tenantErr } = await supabase.rpc('auth_tenant_id')
    if (tenantErr || !tenantId) return { error: 'Could not resolve tenant for upload.' }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${tenantId}/${jobId}/${Date.now()}_${safeName}`

    const { error: uploadErr } = await supabase.storage.from('mnr-photos').upload(path, file)
    if (uploadErr) return { error: uploadErr.message }

    const { data, error: insertErr } = await supabase
      .from('mnr_gate_in_photos')
      .insert({ job_id: jobId, container_no: containerNo, storage_path: path, uploaded_by: actor })
      .select()
      .single()
    if (insertErr || !data) return { error: insertErr?.message ?? 'Upload succeeded but saving the record failed.' }

    set((s) => ({
      mnrGateInPhotos: {
        ...s.mnrGateInPhotos,
        [jobId]: [
          ...(s.mnrGateInPhotos[jobId] ?? []),
          { id: data.id as string, storagePath: path, uploadedBy: actor, uploadedAt: data.uploaded_at as string },
        ],
      },
    }))
    return { error: null }
  },

  getMnrPhotoUrl: async (storagePath) => {
    const { data, error } = await supabase.storage.from('mnr-photos').createSignedUrl(storagePath, 3600)
    if (error || !data) return null
    return data.signedUrl
  },

  uploadDamagePhoto: async (damagePointId, jobId, file, actor) => {
    const { data: tenantId, error: tenantErr } = await supabase.rpc('auth_tenant_id')
    if (tenantErr || !tenantId) return { error: 'Could not resolve tenant for upload.' }
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${tenantId}/${jobId}/damage/${damagePointId}/${Date.now()}_${safeName}`

    const { error: uploadErr } = await supabase.storage.from('mnr-photos').upload(path, file)
    if (uploadErr) return { error: uploadErr.message }

    const { data, error: insertErr } = await supabase
      .from('mnr_damage_photos')
      .insert({ job_id: jobId, damage_point_id: damagePointId, storage_path: path, uploaded_by: actor })
      .select()
      .single()
    if (insertErr || !data) return { error: insertErr?.message ?? 'Upload succeeded but saving the record failed.' }

    set((s) => ({
      mnrDamagePhotos: {
        ...s.mnrDamagePhotos,
        [damagePointId]: [
          ...(s.mnrDamagePhotos[damagePointId] ?? []),
          { id: data.id as string, storagePath: path, uploadedBy: actor, uploadedAt: data.uploaded_at as string },
        ],
      },
    }))
    return { error: null }
  },

  setChecklistItem: (jobId, key, pass) =>
    set((s) => ({
      mnrJobs: s.mnrJobs.map((j) =>
        j.id === jobId
          ? { ...j, checklist: j.checklist.map((c) => (c.key === key ? { ...c, pass } : c)) }
          : j,
      ),
    })),

  completeInspection: (jobId, extra) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job || job.checklist.some((c) => c.pass === null)) return s
      const allPass =
        job.checklist.every((c) => c.pass) && !extra.contamination && extra.ptiPass !== false
      if (allPass) {
        // Fast path — bypasses Survey/Estimate/Approval/Repair/QC entirely
        return {
          mnrJobs: s.mnrJobs.map((j) =>
            j.id === jobId ? { ...j, ...extra, stage: 'Closed', outcome: 'Available' } : j,
          ),
          fleet: s.fleet.map((f) =>
            f.id === job.containerId ? { ...f, status: 'Available' } : f,
          ),
          activities: log(s.activities, jobId, 'Depot Inspector', 'Initial inspection passed — fast path to Available Inventory'),
        }
      }
      return {
        mnrJobs: s.mnrJobs.map((j) =>
          j.id === jobId ? { ...j, ...extra, stage: 'Damage Survey' } : j,
        ),
        fleet: s.fleet.map((f) =>
          f.id === job.containerId ? { ...f, status: 'Under Repair' } : f,
        ),
        activities: log(
          s.activities,
          jobId,
          'Depot Inspector',
          `Inspection failed ${job.checklist.filter((c) => c.pass === false).length} item(s)${
            extra.contamination ? ' — contamination flag, allocation blocked' : ''
          }${extra.ptiPass === false ? ' — PTI FAIL, routed to reefer-specialist vendor' : ''} — routed to Damage Survey`,
        ),
      }
    }),

  addDamagePoint: (jobId, dp) => {
    if (dp.photos < 2) return null // min 2 photos per damage point (flow 2)
    const dpId = uid('dp')
    set((s) => ({
      mnrJobs: s.mnrJobs.map((j) =>
        j.id === jobId
          ? {
              ...j,
              damagePoints: [...j.damagePoints, { ...dp, id: dpId, qcPass: null }],
              engineeringRequired: j.engineeringRequired || dp.severity === 'Structural',
            }
          : j,
      ),
      activities: log(s.activities, jobId, 'Surveyor', `Damage point: ${dp.panel} · ${dp.damageCode} · ${dp.severity}${dp.preExisting ? ' (pre-existing, already logged)' : ' (new damage)'}`),
    }))
    return dpId
  },

  completeSurvey: (jobId) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job || job.damagePoints.length === 0) return s
      return {
        mnrJobs: s.mnrJobs.map((j) => (j.id === jobId ? { ...j, stage: 'Estimate' } : j)),
        activities: log(s.activities, jobId, 'Surveyor', `Digitally signed DSR generated — ${job.damagePoints.length} damage point(s)${job.engineeringRequired ? ' · Engineering sign-off flagged (structural)' : ''}`),
      }
    }),

  submitMnrEstimate: (jobId, est) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job) return s
      const total = est.labour + est.material + est.tax
      const band = approverBand(total)
      const container = s.fleet.find((f) => f.id === job.containerId)
      const leased = container?.ownership !== 'Owned'
      const autoApproved = total < 300
      const version = job.estimates.length + 1
      const newEst: MnrEstimate = {
        version,
        vendorId: est.vendorId,
        labour: est.labour,
        material: est.material,
        tax: est.tax,
        total,
        validUntil: est.validUntil,
        revisionReason: est.revisionReason,
        status: autoApproved ? 'Auto-approved' : 'Submitted',
        approverBand: band,
      }
      const patch: Partial<DataState> = {
        mnrJobs: s.mnrJobs.map((j) =>
          j.id === jobId
            ? {
                ...j,
                estimates: [...j.estimates, newEst],
                stage: autoApproved ? 'Repair Execution' : 'Approval',
                lessorNotified: leased,
              }
            : j,
        ),
        activities: log(
          s.activities,
          jobId,
          'Vendor / Ops',
          `Estimate v${version} — $${total.toLocaleString()} → ${band}${job.engineeringRequired ? ' + Engineering' : ''}${leased ? ' + Lessor notified (48-hr SLA)' : ''}${est.revisionReason ? ` · revision: ${est.revisionReason}` : ''}`,
        ),
      }
      if (!autoApproved) {
        patch.approvals = [
          {
            id: apId(),
            entityType: 'repair_estimate' as const,
            entityId: jobId,
            bookingId: null,
            summary: `Repair estimate ${job.containerNo} — $${total.toLocaleString()} (${band}${job.engineeringRequired ? ' + Engineering' : ''})`,
            requestedBy: 'MNR',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ]
      }
      return patch
    }),

  setRepairProgress: (jobId, pct, materialsDeviation) =>
    set((s) => ({
      mnrJobs: s.mnrJobs.map((j) =>
        j.id === jobId ? { ...j, progressPct: pct, materialsDeviation } : j,
      ),
      activities: materialsDeviation
        ? log(s.activities, jobId, 'System', 'Material usage deviation alert — exceeds approved BOM by >10%')
        : s.activities,
    })),

  submitAdditionalDamage: (jobId, amount, desc) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job) return s
      return {
        mnrJobs: s.mnrJobs.map((j) => (j.id === jobId ? { ...j, additionalDamagePending: true } : j)),
        approvals: [
          {
            id: apId(),
            entityType: 'repair_estimate' as const,
            entityId: `${jobId}:delta`,
            bookingId: null,
            summary: `Additional damage delta ${job.containerNo} — $${amount.toLocaleString()}: ${desc}`,
            requestedBy: 'Vendor (mid-repair)',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ],
        activities: log(s.activities, jobId, 'Vendor', `Additional Damage Request — $${amount.toLocaleString()} delta routed to Approval Engine (approved items continue in parallel)`),
      }
    }),

  vendorCompleteRepair: (jobId) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job || job.progressPct < 100 || job.additionalDamagePending) return s
      return {
        mnrJobs: s.mnrJobs.map((j) => (j.id === jobId ? { ...j, stage: 'Quality Control' } : j)),
        activities: log(s.activities, jobId, 'Vendor', 'Repair complete — QC begins (independent inspector, system-enforced)'),
      }
    }),

  setQcLine: (jobId, dpId, pass) =>
    set((s) => ({
      mnrJobs: s.mnrJobs.map((j) =>
        j.id === jobId
          ? { ...j, damagePoints: j.damagePoints.map((d) => (d.id === dpId ? { ...d, qcPass: pass } : d)) }
          : j,
      ),
    })),

  qcRework: (jobId) =>
    set((s) => ({
      mnrJobs: s.mnrJobs.map((j) =>
        j.id === jobId
          ? {
              ...j,
              stage: 'Repair Execution',
              progressPct: 80,
              damagePoints: j.damagePoints.map((d) => (d.qcPass === false ? { ...d, qcPass: null } : d)),
            }
          : j,
      ),
      activities: log(s.activities, jobId, 'QC Inspector', 'QC FAIL on one or more lines — routed back to Repair Execution (vendor-liability flag, rework not billable)'),
    })),

  qcSignoff: (jobId, extra) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job || job.damagePoints.some((d) => d.qcPass !== true)) return s
      return {
        mnrJobs: s.mnrJobs.map((j) =>
          j.id === jobId ? { ...j, ...extra, qcSignedOff: true, stage: 'Finance Posting' } : j,
        ),
        activities: log(
          s.activities,
          jobId,
          'QC Inspector',
          `QC sign-off (digital signature)${extra.cscRecertDone ? ' · CSC re-certified' : ''}${extra.ptiRepeatDone ? ' · repeat PTI passed' : ''}${extra.punchList.length ? ` · punch-list: ${extra.punchList.length} item(s), 5-day window` : ''}`,
        ),
      }
    }),

  postFinance: (jobId, fin) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job) return s
      const est = latestEstimate(job)
      const approved = est?.total ?? 0
      const variancePct = approved > 0 ? ((fin.vendorBill - approved) / approved) * 100 : 0
      const overTolerance = Math.abs(variancePct) > 10
      const patch: Partial<DataState> = {
        mnrJobs: s.mnrJobs.map((j) => (j.id === jobId ? { ...j, ...fin } : j)),
        activities: log(
          s.activities,
          jobId,
          'Finance',
          `Vendor bill $${fin.vendorBill.toLocaleString()} matched vs approved $${approved.toLocaleString()} (${variancePct.toFixed(1)}%)${overTolerance ? ' — OVER TOLERANCE, routed to Approvals Queue' : ''} · ${fin.costClass} · root-cause ${fin.rootCause}${fin.warrantyClaim !== 'None' ? ` · warranty: ${fin.warrantyClaim}` : ''}`,
        ),
      }
      if (overTolerance) {
        patch.approvals = [
          {
            id: apId(),
            entityType: 'invoice' as const,
            entityId: jobId,
            bookingId: null,
            summary: `MNR vendor bill variance ${job.containerNo} — billed $${fin.vendorBill.toLocaleString()} vs approved $${approved.toLocaleString()}`,
            requestedBy: 'Finance (auto)',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ]
      }
      return patch
    }),

  issueDebitNote: (jobId) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job || job.rootCause !== 'Customer' || job.debitNoteIssued) return s
      const amount = job.vendorBill ?? latestEstimate(job)?.total ?? 0
      const invoiceNo = `KLDN-26-${String(100 + s.invoices.length)}`
      return {
        mnrJobs: s.mnrJobs.map((j) => (j.id === jobId ? { ...j, debitNoteIssued: true } : j)),
        invoices: [
          {
            id: uid('inv'),
            invoiceNo,
            bookingId: job.bookingRef ?? '',
            type: 'AR' as const,
            status: 'Draft' as const,
            lines: [{ chargeLineId: '', chargeName: `Damage recovery — ${job.containerNo} (DSR + photos attached)`, amount, currency: 'USD' as const }],
            zohoInvoiceId: null,
            createdAt: now(),
          },
          ...s.invoices,
        ],
        activities: log(s.activities, jobId, 'Ops/CS', `Customer debit note ${invoiceNo} confirmed and issued via shared Invoicing engine — $${amount.toLocaleString()}`),
      }
    }),

  closeMnrJob: (jobId, outcome) =>
    set((s) => {
      const job = s.mnrJobs.find((j) => j.id === jobId)
      if (!job) return s
      const statusMap: Record<MnrOutcome, FleetContainer['status']> = {
        Available: 'Available',
        'Off-Hire': 'Off Hire',
        Scrap: 'Scrapped',
      }
      return {
        mnrJobs: s.mnrJobs.map((j) => (j.id === jobId ? { ...j, stage: 'Closed', outcome } : j)),
        fleet: s.fleet.map((f) =>
          f.id === job.containerId ? { ...f, status: statusMap[outcome] } : f,
        ),
        activities: log(
          s.activities,
          jobId,
          'System',
          `MNR cycle closed — ${outcome}${outcome === 'Available' ? ' (returns to Empty Yard pool, feeds CRO allocation)' : outcome === 'Off-Hire' ? ' (redelivery certificate issued, lease closed)' : ' (de-registered, GL write-off posted)'} · immutable history entry appended`,
        ),
      }
    }),

  /* ── Freight Forwarding actions ──────────────────────────── */

  // starts empty (stability check 20 Dec): the five demo shipments used to show in the bell, the last-booking hint and the
  // booking lookups until the real list loaded, and stayed for good if that read failed
  ffShipments: [],

  fetchFfShipments: () => fetchFfShipmentsOnce(),
  refreshFfShipment: (dbId) => !dbId ? get().fetchFfShipments() : refreshOne(`f:${dbId}`, ffReads, async () => {
    await assertActiveCompany({ throttleMs: 15000 })
    const [{ data, error }, reqDates, contTypes] = await Promise.all([forCompany(supabase.rpc('ff_shipments_read')).eq('id', dbId), loadRequestDates([dbId]), loadContainerTypes(dbId)])
    if (error || data?.length !== 1 || !get().ffShipments.some((f) => f.dbId === dbId)) return null
    const row = { ...rowToFfShipment(data[0]), requestDate: reqDates.get(dbId) ?? null, containerTypes: contTypes.get(dbId) }
    return () => set((s) => {
      const held = s.ffShipments.filter((f) => f.dbId)
      return { ffShipments: [...s.ffShipments.filter((f) => !f.dbId), ...sortNewestFirst(held.map((f) => (f.dbId === dbId ? row : f)))] }
    })
  }, () => get().fetchFfShipments()),
  // (the body lives in fetchFfShipmentsImpl below so that simultaneous callers share one read)
  fetchFfShipmentsImpl: async () => {
    // The saved active company is one value per login: if another tab or test run moved it, this read would come back with the OTHER company's rows
    // and replace the list ("Booking not found" on a row that was just clicked). Put it back first.
    await assertActiveCompany({ throttleMs: 15000 })
    // Read through ff_shipments_read (0831): the same rows, with sell / quoted sell / sales owner blank unless the reader is Admin
    // kr/014: page by page. One request hands back at most 1000 rows, so the oldest bookings would have dropped off the list without a word.
    let { data, error }: { data: Record<string, unknown>[]; error: { message: string; code?: string } | null } = await readAll((from, to) => forCompany(supabase
      .rpc('ff_shipments_read'))
      .order('created_at', { ascending: false }).order('id').range(from, to))
    // until 0831 is applied the function does not exist yet: fall back to the plain table read. Only for a missing function
    // (stability check 20 Dec): a timeout or any other error no longer swaps to the unmasked table read.
    if (error && (error.code === 'PGRST202' || error.code === '42883')) ({ data, error } = await readAll((from, to) => forCompany(supabase.from('ff_shipments').select('*')).order('created_at', { ascending: false }).order('id').range(from, to)))
    if (error || !data) { set({ ffFailed: true }); return }
    // the two side reads run together instead of one after the other
    const [reqDates, contTypes] = await Promise.all([loadRequestDates(), loadContainerTypes()])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fetched = sortNewestFirst((data as any[]).map((r) => ({ ...rowToFfShipment(r), requestDate: reqDates.get(r.id) ?? null, containerTypes: contTypes.get(r.id) })))
    set((s) => {
      // The database rows are the truth. Kept besides them: a shipment just created whose insert has not landed
      // yet (no dbId).
      const fetchedRefs = new Set(fetched.map((f) => f.ref))
      const pending = s.ffShipments.filter((f) => !fetchedRefs.has(f.ref) && !f.dbId)
      return { ffShipments: [...pending, ...fetched], ffFailed: false }
    })
  },

  createFfShipment: (s, vendorLines, legs, more, formKey) => {
    const st = get()
    // RKS numbering, per Siddharth: RKSF + financial year + six digits,
    // mirroring Kinetic's KLNVO2627NNNNNN, and starting at 000001.
    //
    // The older KINFF-00NN refs are a separate, retired series and are NOT
    // counted here: a different prefix cannot collide, so carrying their
    // maximum across would only skip the first thirty-six numbers of a brand
    // new series for no reason.
    const maxSeq = st.ffShipments.reduce((max, x) => {
      const m = x.ref.match(/^RKSF\d{4}(\d{6})/)
      return m ? Math.max(max, +m[1]) : max
    }, 0)
    const ref = `${FF_REF_PREFIX}${String(maxSeq + 1).padStart(6, '0')}`
    const id = ref
    // Flow 1 credit gate: over the sell-amount limit → held for Finance
    // sign-off. Any Days of Credit at all is a second, separate trigger for
    // the same hold — that one needs Admin sign-off specifically.
    const overSellLimit = s.sellAmount > CREDIT_LIMIT_USD
    const hasCreditDays = (s.daysOfCredit ?? 0) > 0
    const creditHold = overSellLimit || hasCreditDays
    const shipment: FfShipment = {
      ...s,
      id,
      ref,
      stage: creditHold ? 'Booking' : 'Carrier & Pickup',
      creditHold,
      parentId: null,
      consolClosed: false,
      carrierName: '',
      linkedNvoccRef: null,
      rateReconfirmed: true,
      agentId: null,
      pickupProof: false,
      siReceived: false,
      weightVarianceFlagged: false,
      mblUploaded: false,
      houseDocStatus: 'None',
      houseDocVersion: 0,
      houseReleaseType: null,
      brokerAssigned: false,
      exportHold: false,
      letExportReceived: false,
      gateInDone: false,
      vgmDone: false,
      cutoffMet: null,
      departed: false,
      transhipmentLegs: 0,
      arrivalNoticeSent: false,
      importHold: false,
      outOfCharge: false,
      ddOutcome: null,
      doIssued: false,
      podCaptured: false,
      vendorLines: vendorLines.map((v) => ({ ...v, id: uid('fv'), billedAmount: null, varianceFlag: false })),
      clientInvoiced: false,
      paid: false,
      createdAt: now(),
    }
    const holdReasons: string[] = []
    if (overSellLimit) holdReasons.push(`sell $${s.sellAmount.toLocaleString()} exceeds limit ($${CREDIT_LIMIT_USD.toLocaleString()}) — Finance sign-off`)
    if (hasCreditDays) holdReasons.push(`${s.daysOfCredit} days of credit requested — Admin sign-off`)

    set((state) => ({
      ffShipments: [shipment, ...state.ffShipments],
      approvals: creditHold
        ? [
            {
              id: apId(),
              entityType: 'credit_hold' as const,
              entityId: id,
              bookingId: null,
              summary: `Credit clearance ${ref} — ${s.customerName}: ${holdReasons.join('; ')}`,
              requestedBy: 'System (credit gate)',
              requestedAt: now(),
              status: 'Pending' as const,
              // Marks this hold as Admin-only to decide (see ApprovalRow's
              // adminOnly check) — set whenever days-of-credit is part of
              // why it's held, even if the sell-limit reason is ALSO
              // present, since Admin can cover both.
              ...(hasCreditDays ? { fieldChange: { field: 'daysOfCredit', value: String(s.daysOfCredit) } } : {}),
            },
            ...state.approvals,
          ]
        : state.approvals,
      activities: log(
        state.activities,
        id,
        'BD/Ops',
        `FF booking ${ref} created (${s.mode})${creditHold ? ` — HELD: ${holdReasons.join('; ')}` : ''}${s.isConsolParent ? ' — LCL consolidation parent' : ''}`,
      ),
    }))

    // Persist to Supabase in the background — same optimistic pattern as
    // NVOCC's createBooking. Patches dbId onto the shipment on success and
    // inserts its vendor lines, ready for later actions/documents.
    // The screen waits for this outcome (awaitFfInsert): the server may refuse the booking, and it assigns the real number.
    let resolveOutcome: (r: FfInsertOutcome) => void = () => undefined
    ffInsertOutcome.set(id, new Promise<FfInsertOutcome>((res) => { resolveOutcome = res }))
    ;(async () => {
      // F70: with `more` (containers, received date, note, rates ...) the booking and all of it are saved in one step, or nothing is (SQL 3326)
      const plain = () => supabase.rpc('rks_new_booking', { p_row: ffShipmentToInsertRow(shipment), p_more: more }).single<{ id: string; ref: string; again?: boolean }>()
      const { data, error, lost, safe }: { data: { id: string; ref: string; again?: boolean } | null; error: { message?: string } | null | undefined; lost?: boolean; safe?: boolean } = more
        ? formKey
          ? await saveOnce(() => supabase.rpc('rks_new_booking_once', { p_row: ffShipmentToInsertRow(shipment), p_more: more, p_key: formKey }).single<{ id: string; ref: string; again?: boolean }>(), plain)
          : await plain()
        : await supabase
          .from('ff_shipments')
          .insert(ffShipmentToInsertRow(shipment))
          .select('id, ref')
          .single()
      if (error || !data) {
        console.error('createFfShipment: failed to persist to Supabase', error)
        // nothing was saved: take the booking back out of the list instead of leaving a phantom row
        set((state) => ({ ffShipments: state.ffShipments.filter((x) => x.id !== id) }))
        resolveOutcome({ ok: false, message: error?.message ?? 'The booking could not be saved.', lost, safe })
        return
      }
      const dbId = data.id as string
      const liveId = typeof data.ref === 'string' && data.ref ? (data.ref as string) : id
      set((state) => ({
        ffShipments: state.ffShipments.filter((x) => x.id === id || x.dbId !== dbId).map((x) => (x.id === id ? { ...x, id: liveId, dbId, ref: liveId } : x)),
      }))
      resolveOutcome({ ok: true, id: liveId, dbId, again: !!data.again })
      if (legs && legs.length > 0) {
        const { error: legErr } = await supabase.from('ff_legs').insert(
          legs.map((l, i) => ({
            ff_shipment_id: dbId, seq: i + 1, mode: l.mode, origin: l.origin, origin_port_id: l.originPortId,
            destination: l.destination, destination_port_id: l.destinationPortId,
            carrier: l.carrier || null, vessel_or_flight: l.vesselOrFlight || null, etd: l.etd || null, eta: l.eta || null,
          })),
        )
        if (legErr) saveFailed('createFfShipment: failed to persist the legs', legErr)
      }
      // Inserted one at a time (not a batch) so each real row's id can be
      // matched back to its local line — needed later by ffMatchVendorBill.
      for (const v of shipment.vendorLines) {
        const { data: vRow, error: vErr } = await supabase
          .from('ff_vendor_lines')
          .insert({
            ff_shipment_id: dbId,
            role: v.role,
            vendor_id: v.vendorId,
            vendor_name: v.vendorName,
            buy_amount: v.buyAmount,
            billed_amount: v.billedAmount,
            variance_flag: v.varianceFlag,
          })
          .select()
          .single()
        if (vErr || !vRow) {
          saveFailed('createFfShipment: failed to persist a vendor line', vErr)
          continue
        }
        const vendorDbId = vRow.id as string
        set((state) => ({
          ffShipments: state.ffShipments.map((x) =>
            x.id === liveId
              ? { ...x, vendorLines: x.vendorLines.map((line) => (line.id === v.id ? { ...line, dbId: vendorDbId } : line)) }
              : x,
          ),
        }))
      }
    })()

    return id
  },

  addChildHbl: (parentId, child) => {
    const parent = get().ffShipments.find((f) => f.id === parentId)
    if (!parent || parent.consolClosed) return
    const childCount = get().ffShipments.filter((f) => f.parentId === parentId).length
    const ref = `${parent.ref}/H${childCount + 1}`
    const shipment: FfShipment = {
      ...parent,
      id: ref,
      ref,
      isConsolParent: false,
      parentId,
      customerId: child.customerId,
      customerName: child.customerName,
      sellAmount: child.sellAmount,
      vendorLines: [],
      creditHold: false,
      createdAt: now(),
    }
    set((s) => ({
      ffShipments: [...s.ffShipments, shipment],
      activities: log(s.activities, parentId, 'Ops', `Child HBL ${ref} added — ${child.customerName} (manifest auto-updated)`),
    }))

    // Persist the child as its own ff_shipments row — same fire-and-forget
    // pattern as createFfShipment. Only proceeds if the parent itself has a
    // real dbId; a demo-data parent has nothing to link a child DB row to.
    if (parent.dbId) {
      ;(async () => {
        const { data, error } = await supabase
          .from('ff_shipments')
          .insert({ ...ffShipmentToInsertRow(shipment), parent_id: parent.dbId })
          .select('id, ref')
          .single()
        if (error || !data) {
          saveFailed('addChildHbl: failed to persist to Supabase', error)
          return
        }
        const dbId = data.id as string
        set((s) => ({
          ffShipments: s.ffShipments.map((x) => (x.id === ref ? { ...x, dbId } : x)),
        }))
      })()
    }
  },

  closeConsolRun: (parentId) =>
    set((s) => {
      const parent = s.ffShipments.find((f) => f.id === parentId)
      const children = s.ffShipments.filter((f) => f.parentId === parentId)
      if (!parent || children.length === 0) return s
      // Container-level cost apportioned across child HBLs by revenue share
      const containerCost = buyTotal(parent)
      const totalSell = children.reduce((a, c) => a + c.sellAmount, 0) || 1

      persistFfUpdate(parent.dbId, { consol_closed: true }, 'closeConsolRun')

      return {
        ffShipments: s.ffShipments.map((f) => {
          if (f.id === parentId) return { ...f, consolClosed: true }
          if (f.parentId === parentId) {
            const share = Math.round(containerCost * (f.sellAmount / totalSell))
            const newLine = {
              id: uid('fv'),
              role: 'Carrier' as const,
              vendorId: 'vn1',
              vendorName: 'Apportioned container cost (by revenue share)',
              buyAmount: share,
              billedAmount: null,
              varianceFlag: false,
            }
            // Real insert for the new apportioned line, if this child has a
            // real dbId — mirrors createFfShipment's per-line insert so the
            // returned id can be patched back for later ffMatchVendorBill.
            if (f.dbId) {
              ;(async () => {
                const { data, error } = await supabase
                  .from('ff_vendor_lines')
                  .insert({
                    ff_shipment_id: f.dbId,
                    role: newLine.role,
                    vendor_id: newLine.vendorId,
                    vendor_name: newLine.vendorName,
                    buy_amount: newLine.buyAmount,
                    billed_amount: newLine.billedAmount,
                    variance_flag: newLine.varianceFlag,
                  })
                  .select()
                  .single()
                if (error || !data) {
                  saveFailed('closeConsolRun: failed to persist apportioned vendor line', error)
                  return
                }
                const vendorDbId = data.id as string
                set((state) => ({
                  ffShipments: state.ffShipments.map((x) =>
                    x.id === f.id
                      ? { ...x, vendorLines: x.vendorLines.map((v) => (v.id === newLine.id ? { ...v, dbId: vendorDbId } : v)) }
                      : x,
                  ),
                }))
              })()
            }
            return { ...f, vendorLines: [newLine] }
          }
          return f
        }),
        activities: log(s.activities, parentId, 'Ops', `Consolidation run closed — $${containerCost.toLocaleString()} apportioned across ${children.length} child HBL(s); container milestones now apply to all`),
      }
    }),

  ffConfirmCarrier: (id, opts) =>
    set((s) => {
      persistFfUpdate(
        findFfDbId(s.ffShipments, id),
        { linked_nvocc_ref: opts.linkedNvoccRef, carrier_name: opts.carrierName, agent_id: opts.agentId, rate_reconfirmed: true },
        'ffConfirmCarrier',
      )
      return {
        ffShipments: s.ffShipments.map((f) =>
          f.id === id ? { ...f, ...opts, rateReconfirmed: true } : f,
        ),
        activities: log(
          s.activities,
          id,
          'Ops',
          opts.linkedNvoccRef
            ? `Linked internally to NVOCC ${opts.linkedNvoccRef} as master — milestones auto-subscribe`
            : `External carrier confirmed: ${opts.carrierName} — booking confirmation uploaded`,
        ),
      }
    }),

  ffPickupComplete: (id) =>
    set((s) => {
      persistFfUpdate(findFfDbId(s.ffShipments, id), { pickup_proof: true, stage: 'Documentation' }, 'ffPickupComplete')
      return {
        ffShipments: s.ffShipments.map((f) =>
          f.id === id ? { ...f, pickupProof: true, stage: 'Documentation' } : f,
        ),
        activities: log(s.activities, id, 'Transporter', 'Cargo collected — signed proof of collection logged as milestone'),
      }
    }),

  updateFfField: (shipmentId, field, value, actor) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === shipmentId)
      if (!f || (f[field] ?? '') === value) return s
      const column = String(field).replace(/([A-Z])/g, '_$1').toLowerCase()
      persistFfUpdate(f.dbId, { [column]: value }, 'updateFfField')
      return {
        ffShipments: s.ffShipments.map((x) => (x.id === shipmentId ? { ...x, [field]: value } : x)),
        activities: log(s.activities, shipmentId, actor, `${String(field)} updated`),
      }
    }),

  setFfWorkflowStatus: (shipmentId, status, actor) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === shipmentId)
      if (!f || f.workflowStatus === status) return s
      persistFfUpdate(f.dbId, { workflow_status: status }, 'setFfWorkflowStatus')
      return {
        ffShipments: s.ffShipments.map((x) => (x.id === shipmentId ? { ...x, workflowStatus: status } : x)),
        activities: log(s.activities, shipmentId, actor, `Shipment status → ${status}`),
      }
    }),

  setFfHazmatStatus: (shipmentId, status, actor) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === shipmentId)
      if (!f || f.hazmatStatus === status) return s
      persistFfUpdate(f.dbId, { hazmat_status: status }, 'setFfHazmatStatus')
      return {
        ffShipments: s.ffShipments.map((x) => (x.id === shipmentId ? { ...x, hazmatStatus: status } : x)),
        activities: log(s.activities, shipmentId, actor, `Product info: cargo marked ${status}`),
      }
    }),

  updateFfHazmatDetail: (shipmentId, field, value, actor) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === shipmentId)
      if (!f || (f.hazmatDetails?.[field] ?? '') === value) return s
      const nextDetails = { ...f.hazmatDetails, [field]: value }
      persistFfUpdate(f.dbId, { hazmat_details: nextDetails }, 'updateFfHazmatDetail')
      return {
        ffShipments: s.ffShipments.map((x) =>
          x.id === shipmentId ? { ...x, hazmatDetails: nextDetails } : x,
        ),
        activities: log(s.activities, shipmentId, actor, `Hazmat ${field} updated`),
      }
    }),

  ffDocAction: (id, action, releaseType) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === id)
      if (!f) return s
      let patchS: Partial<FfShipment> = {}
      let patchDb: Record<string, unknown> = {}
      let msg = ''
      switch (action) {
        case 'si_received':
          patchS = { siReceived: true }
          patchDb = { si_received: true }
          msg = 'Shipping Instructions received — completeness checked'
          break
        case 'weight_variance':
          patchS = { weightVarianceFlagged: true }
          patchDb = { weight_variance_flagged: true }
          msg = 'Weight/measure variance vs cargo receipt beyond tolerance — Ops sign-off required'
          break
        case 'mbl_uploaded':
          patchS = { mblUploaded: true }
          patchDb = { mbl_uploaded: true }
          msg = 'Master document (MBL/MAWB) received from carrier and uploaded'
          break
        case 'draft_house':
          patchS = { houseDocStatus: 'Draft', houseDocVersion: f.houseDocVersion + 1 }
          patchDb = { house_doc_status: 'Draft', house_doc_version: f.houseDocVersion + 1 }
          msg = `House ${f.mode === 'Air' ? 'AWB' : 'BL'} auto-drafted from SI + booking data (governed fields, clause library) — v${f.houseDocVersion + 1}`
          break
        case 'customer_edit':
          patchS = { houseDocStatus: 'Awaiting approval' }
          patchDb = { house_doc_status: 'Awaiting approval' }
          msg = 'Customer edit on governed fields — routed to Ops Approval Queue'
          break
        case 'release':
          patchS = { houseDocStatus: 'Released', houseReleaseType: releaseType ?? 'Original', stage: 'Export & Transit' }
          patchDb = { house_doc_status: 'Released', house_release_type: releaseType ?? 'Original', stage: 'Export & Transit' }
          msg = `House document RELEASED (${releaseType}) — locked; further edits need a formal Amendment`
          break
      }
      persistFfUpdate(f.dbId, patchDb, 'ffDocAction')
      const extra: Partial<DataState> = {}
      if (action === 'customer_edit') {
        // Approval itself stays local-only — no approvals table yet, same
        // as NVOCC's submitCustomerBlEdit.
        extra.approvals = [
          {
            id: apId(),
            entityType: 'bl_edit' as const,
            entityId: `ff:${id}`,
            bookingId: null,
            summary: `FF house-doc customer edit on ${f.ref} (governed fields)`,
            requestedBy: f.customerName,
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ]
      }
      return {
        ...extra,
        ffShipments: s.ffShipments.map((x) => (x.id === id ? { ...x, ...patchS } : x)),
        activities: log(s.activities, id, 'Ops', msg),
      }
    }),

  ffExportAction: (id, action) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === id)
      if (!f) return s
      let patchS: Partial<FfShipment> = {}
      let patchDb: Record<string, unknown> = {}
      let msg = ''
      switch (action) {
        case 'broker':
          patchS = { brokerAssigned: true }
          patchDb = { broker_assigned: true }
          msg = 'Customs broker assigned — shipping bill / export declaration filed before cut-off'
          break
        case 'hold':
          patchS = { exportHold: true }
          patchDb = { export_hold: true }
          msg = 'EXPORT CUSTOMS HOLD — Ops + customer notified'
          break
        case 'resolve_hold':
          patchS = { exportHold: false }
          patchDb = { export_hold: false }
          msg = 'Export hold resolved with broker'
          break
        case 'let_export':
          patchS = { letExportReceived: true }
          patchDb = { let_export_received: true }
          msg = '"Let Export Order" / export clearance received'
          break
        case 'gate_in_vgm':
          patchS = { gateInDone: true, vgmDone: true }
          patchDb = { gate_in_done: true, vgm_done: true }
          msg = f.mode === 'Air' ? 'Cargo tendered to airline — final SI/chargeable weight submitted' : 'Gate-in done — VGM submitted with final SI before carrier cut-off'
          break
        case 'cutoff_met':
          patchS = { cutoffMet: true }
          patchDb = { cutoff_met: true }
          msg = 'Cut-off met — on schedule'
          break
        case 'cutoff_missed':
          patchS = { cutoffMet: false }
          patchDb = { cutoff_met: false }
          msg = 'CUT-OFF MISSED — delay flag raised, re-plan to next sailing/flight'
          break
        case 'depart':
          patchS = { departed: true, cutoffMet: true, stage: 'Arrival & Delivery' }
          patchDb = { departed: true, cutoff_met: true, stage: 'Arrival & Delivery' }
          msg = 'Departed — SOB/uplift confirmation received, notation added to released house document; in-transit vs ETA'
          break
      }
      persistFfUpdate(f.dbId, patchDb, 'ffExportAction')
      return {
        ffShipments: s.ffShipments.map((x) => (x.id === id ? { ...x, ...patchS } : x)),
        activities: log(s.activities, id, 'Ops', msg),
      }
    }),

  ffArrivalAction: (id, action) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === id)
      if (!f) return s
      let patchS: Partial<FfShipment> = {}
      let patchDb: Record<string, unknown> = {}
      let msg = ''
      switch (action) {
        case 'arrival_notice':
          patchS = { arrivalNoticeSent: true }
          patchDb = { arrival_notice_sent: true }
          msg = 'Arrival Notice auto-generated → consignee/notify party; destination agent takes over'
          break
        case 'import_hold':
          patchS = { importHold: true }
          patchDb = { import_hold: true }
          msg = 'IMPORT CUSTOMS HOLD — Ops + customer notified'
          break
        case 'resolve_hold':
          patchS = { importHold: false }
          patchDb = { import_hold: false }
          msg = 'Import hold resolved with broker'
          break
        case 'out_of_charge':
          patchS = { outOfCharge: true }
          patchDb = { out_of_charge: true }
          msg = 'Bill of Entry filed, duty paid — "Out of Charge" customs release confirmed'
          break
        case 'dd_customer':
          patchS = { ddOutcome: 'Customer-billed' }
          patchDb = { dd_outcome: 'Customer-billed' }
          msg = 'Free time exceeded — D&D charge auto-drafted, customer-caused → billed to customer'
          break
        case 'dd_absorbed':
          patchS = { ddOutcome: 'Absorbed' }
          patchDb = { dd_outcome: 'Absorbed' }
          msg = 'Free time exceeded — carrier/Kinetic-caused → absorbed as operational cost'
          break
        case 'dd_none':
          patchS = { ddOutcome: 'None' }
          patchDb = { dd_outcome: 'None' }
          msg = 'Gate-out within free time — no D&D exposure'
          break
        case 'issue_do':
          patchS = { doIssued: true }
          patchDb = { do_issued: true }
          msg = 'Delivery Order issued — last-mile transport dispatched'
          break
        case 'pod':
          patchS = { podCaptured: true, stage: 'Financial Close' }
          patchDb = { pod_captured: true, stage: 'Financial Close' }
          msg = 'POD (signature/photo) captured — booking status → Delivered; financial closure begins'
          break
      }
      persistFfUpdate(f.dbId, patchDb, 'ffArrivalAction')
      return {
        ffShipments: s.ffShipments.map((x) => (x.id === id ? { ...x, ...patchS } : x)),
        activities: log(s.activities, id, 'Agent/Ops', msg),
      }
    }),

  ffInvoiceClient: (id) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === id)
      if (!f || f.clientInvoiced) return s
      const invoiceNo = `KLI-26-${String(500 + s.invoices.length)}`
      persistFfUpdate(f.dbId, { client_invoiced: true }, 'ffInvoiceClient')
      return {
        ffShipments: s.ffShipments.map((x) => (x.id === id ? { ...x, clientInvoiced: true } : x)),
        invoices: [
          {
            id: uid('inv'),
            invoiceNo,
            bookingId: id,
            type: 'AR' as const,
            status: 'Draft' as const,
            lines: [{ chargeLineId: '', chargeName: `FF consolidated sell — ${f.ref} (${f.origin} → ${f.destination})`, amount: f.sellAmount, currency: 'USD' as const }],
            zohoInvoiceId: null,
            createdAt: now(),
          },
          ...s.invoices,
        ],
        activities: log(s.activities, id, 'Finance', `Client invoice ${invoiceNo} raised off consolidated sell — $${f.sellAmount.toLocaleString()}`),
      }
    }),

  ffMatchVendorBill: (id, lineId, billedAmount) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === id)
      const line = f?.vendorLines.find((v) => v.id === lineId)
      if (!f || !line) return s
      const flag = overTolerance(line.buyAmount, billedAmount)
      persistFfVendorLineUpdate(line.dbId, { billed_amount: billedAmount, variance_flag: flag }, 'ffMatchVendorBill')
      const extra: Partial<DataState> = {}
      if (flag) {
        extra.approvals = [
          {
            id: apId(),
            entityType: 'invoice' as const,
            entityId: `${id}:${lineId}`,
            bookingId: null,
            summary: `FF vendor bill variance ${f.ref} — ${line.vendorName} billed $${billedAmount.toLocaleString()} vs booked $${line.buyAmount.toLocaleString()}`,
            requestedBy: 'Finance (auto)',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ]
      }
      return {
        ...extra,
        ffShipments: s.ffShipments.map((x) =>
          x.id === id
            ? { ...x, vendorLines: x.vendorLines.map((v) => (v.id === lineId ? { ...v, billedAmount, varianceFlag: flag } : v)) }
            : x,
        ),
        activities: log(s.activities, id, 'Finance', `Vendor bill matched — ${line.vendorName}: $${billedAmount.toLocaleString()} vs booked $${line.buyAmount.toLocaleString()}${flag ? ' — OVER TOLERANCE, routed to Approvals Queue before posting' : ' — posted as AP'}`),
      }
    }),

  ffMarkPaid: (id) =>
    set((s) => {
      persistFfUpdate(findFfDbId(s.ffShipments, id), { paid: true }, 'ffMarkPaid')
      return {
        ffShipments: s.ffShipments.map((x) => (x.id === id ? { ...x, paid: true } : x)),
        activities: log(s.activities, id, 'Finance', 'Client payment received in full — marked Paid'),
      }
    }),

  ffFinancialClose: (id) =>
    set((s) => {
      const f = s.ffShipments.find((x) => x.id === id)
      if (!f) return s
      const allMatched = f.vendorLines.length > 0 && f.vendorLines.every((v) => v.billedAmount !== null)
      if (!f.paid || !allMatched) return s
      persistFfUpdate(f.dbId, { stage: 'Closed' }, 'ffFinancialClose')
      return {
        ffShipments: s.ffShipments.map((x) => (x.id === id ? { ...x, stage: 'Closed' } : x)),
        activities: log(s.activities, id, 'Finance', 'Every vendor bill matched — P&L flipped to Actual GP; booking marked Financially Closed'),
      }
    }),

  /* ── Customer Management actions ─────────────────────────── */

  customers: [],

  fetchCustomers: async (opts) => {
    const page = (from: number, to: number) => { const q = forCompany(supabase.from('parties').select('*')).order('legal_name', { ascending: true }).order('id').range(from, to); return opts?.allParties ? q.is('merged_into', null).neq('party_type', 'Control') : q.contains('roles', ['Customer']) } // kr/014: page by page
    const [parties, accounts] = await Promise.all([
      readAll(page),
      readAll((from, to) => supabase.from('customer_accounts').select('*').order('party_id').range(from, to)),
    ])
    if (parties.error) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const byParty = new Map<string, any>()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const a of ((accounts.data as any[]) ?? [])) byParty.set(a.party_id, a)
    set({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      customers: (parties.data as any[]).map((p) => toCustomerRecord(p, byParty.get(p.id))),
    })
  },

  updateCustomer: (id, patch, auditNote) =>
    set((s) => {
      const next = s.customers.map((c) => {
        if (c.id !== id) return c
        const merged = { ...c, ...patch }
        // §8.1 onboarding gate: all four conditions met → auto-flip to Active
        if (
          merged.status === 'Prospect' &&
          merged.kycDocs.length > 0 &&
          merged.kycDocs.every((d) => d.verified) &&
          merged.screening === 'Clear' &&
          (merged.creditApproved || merged.cashInAdvanceOnly) &&
          merged.salesSignoff
        ) {
          merged.status = 'Active'
        }
        return merged
      })
      const flipped =
        s.customers.find((c) => c.id === id)?.status === 'Prospect' &&
        next.find((c) => c.id === id)?.status === 'Active'
      let acts = log(s.activities, id, 'Admin', auditNote)
      if (flipped) acts = log(acts, id, 'System', 'All four onboarding conditions met — status auto-flipped Prospect → Active')

      /* Commercial terms belong to the company, not the browser. The account
         row may not exist yet -- most parties have never had terms agreed --
         so this upserts rather than updating, and the status flip above is
         written with the rest. */
      const columns = customerPatchToColumns(flipped ? { ...patch, status: 'Active' } : patch)
      if (Object.keys(columns).length > 0) {
        const was = { ...s.customers.find((c) => c.id === id) } as Loose
        ;(async () => {
          const { error } = await supabase
            .from('customer_accounts')
            .upsert({ party_id: id, ...columns }, { onConflict: 'tenant_id,party_id' })
          if (!error) return
          useDataStore.setState((now) => ({ customers: now.customers.map((c) => (c.id === id ? { ...c, ...Object.fromEntries([...Object.keys(patch), 'status'].map((k) => [k, was[k]])) } : c)) }))
          putBackAndSay('updateCustomer', 'the customer', reasonOf(error))
        })()
      }
      return { customers: next, activities: acts }
    }),

  requestCreditLimit: (id, amount) =>
    set((s) => {
      const c = s.customers.find((x) => x.id === id)
      if (!c) return s
      return {
        customers: s.customers.map((x) => (x.id === id ? { ...x, pendingCreditRequest: amount } : x)),
        approvals: [
          {
            id: apId(),
            entityType: 'credit_hold' as const,
            entityId: `cust:${id}:credit`,
            bookingId: null,
            summary: `Credit limit ${c.code} ${c.legalName} — $${amount.toLocaleString()} requested (Finance approval matrix)`,
            requestedBy: 'Admin',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ],
        activities: log(s.activities, id, 'Admin', `Credit limit $${amount.toLocaleString()} requested — routed through Finance approval matrix`),
      }
    }),

  requestBlacklist: (id, reason) =>
    set((s) => {
      const c = s.customers.find((x) => x.id === id)
      if (!c) return s
      return {
        approvals: [
          {
            id: apId(),
            entityType: 'blacklist' as const,
            entityId: `cust:${id}:blacklist`,
            bookingId: null,
            summary: `Blacklist ${c.code} ${c.legalName} — reason: ${reason} (requires Regional Head)`,
            requestedBy: 'Admin',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ],
        customers: s.customers.map((x) => (x.id === id ? { ...x, blacklistReason: reason } : x)),
        activities: log(s.activities, id, 'Admin', `Blacklist requested — reason: ${reason}; two-person gate, Regional Head approval pending`),
      }
    }),

  requestBlacklistReversal: (id) =>
    set((s) => {
      const c = s.customers.find((x) => x.id === id)
      if (!c) return s
      return {
        approvals: [
          {
            id: apId(),
            entityType: 'blacklist' as const,
            entityId: `cust:${id}:reverse`,
            bookingId: null,
            summary: `Blacklist REVERSAL ${c.code} ${c.legalName} — requires same Regional Head level`,
            requestedBy: 'Admin',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ],
        activities: log(s.activities, id, 'Admin', 'Blacklist reversal requested — logged separately from original decision'),
      }
    }),

  /* ── Agent Management actions ────────────────────────────── */

  // The old demo agent list is gone (REQ-133); agents are read live from the agents master.
  agents: [],

  updateAgent: (id, patch, auditNote) =>
    set((s) => ({
      agents: s.agents.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      activities: log(s.activities, id, 'Admin', auditNote),
    })),

  requestAgentActivation: (id) =>
    set((s) => {
      const a = s.agents.find((x) => x.id === id)
      if (!a || a.status !== 'Prospect') return s
      return {
        agents: s.agents.map((x) => (x.id === id ? { ...x, activationRequested: true } : x)),
        approvals: [
          {
            id: apId(),
            entityType: 'agent_gate' as const,
            entityId: `agt:${id}:onboard`,
            bookingId: null,
            summary: `Agent onboarding ${a.code} ${a.legalName} (${a.direction}) — Regional Head approval to activate`,
            requestedBy: 'Admin',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ],
        activities: log(s.activities, id, 'Admin', 'Onboarding submitted — Regional Head review (higher bar than customer onboarding: Active grants booking/document rights)'),
      }
    }),

  requestCommissionChange: (id, description) =>
    set((s) => {
      const a = s.agents.find((x) => x.id === id)
      if (!a) return s
      return {
        agents: s.agents.map((x) => (x.id === id ? { ...x, pendingCommissionChange: description } : x)),
        approvals: [
          {
            id: apId(),
            entityType: 'agent_gate' as const,
            entityId: `agt:${id}:commission`,
            bookingId: null,
            summary: `Commission change ${a.code} ${a.legalName} — ${description} (Finance Head approval)`,
            requestedBy: 'Admin',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ],
        activities: log(s.activities, id, 'Admin', `Commission change proposed on Active agent: ${description} — Finance Head approval required`),
      }
    }),

  suspendAgent: (id, reason) =>
    set((s) => ({
      // Deliberately fast — single Ops Manager action, no queue (risk containment)
      agents: s.agents.map((a) =>
        a.id === id ? { ...a, status: 'Suspended', createBooking: false, blEdit: 'None' } : a,
      ),
      activities: log(s.activities, id, 'Ops Manager', `SUSPENDED (immediate) — ${reason}; booking-creation and BL-edit rights revoked instantly, in-flight bookings continue`),
    })),

  clearAgentSuspension: (id) =>
    set((s) => ({
      agents: s.agents.map((a) => (a.id === id ? { ...a, status: 'Active' } : a)),
      activities: log(s.activities, id, 'Ops Manager', 'Investigation cleared — status returns to Active (permissions to be re-granted deliberately)'),
    })),

  requestAgentTermination: (id) =>
    set((s) => {
      const a = s.agents.find((x) => x.id === id)
      if (!a) return s
      // §9.2 settlement gate: SOA must be zero/reconciled before termination can even be requested
      if (a.soaBalanceUsd !== 0) {
        return {
          activities: log(s.activities, id, 'System', `Termination BLOCKED — Agency SOA balance $${a.soaBalanceUsd.toLocaleString()} must be zero/reconciled in both directions first`),
        }
      }
      return {
        approvals: [
          {
            id: apId(),
            entityType: 'agent_gate' as const,
            entityId: `agt:${id}:terminate`,
            bookingId: null,
            summary: `Termination ${a.code} ${a.legalName} — SOA settled; Regional Head + Finance dual sign-off`,
            requestedBy: 'Admin',
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ],
        activities: log(s.activities, id, 'Admin', 'Termination requested — settlement confirmed; Regional Head + Finance sign-off pending'),
      }
    }),

  /* ── HR actions ──────────────────────────────────────────── */

  // Stored in the database; loaded by loadHr (persistedSlices.ts)
  employees: [],
  leaveRequests: [],
  payrollRuns: [],

  updateEmployee: (id, patch, auditNote) =>
    set((s) => ({
      employees: s.employees.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      activities: log(s.activities, id, 'HR', auditNote),
    })),

  requestLeave: (input) =>
    set((s) => {
      const emp = s.employees.find((e) => e.id === input.employeeId)
      if (!emp) return s
      const days = daysBetween(input.from, input.to)
      if (days <= 0) return s
      const req: LeaveRequest = {
        id: uid('lv'),
        employeeId: emp.id,
        employeeName: emp.name,
        type: input.type,
        from: input.from,
        to: input.to,
        days,
        reason: input.reason,
        medicalCert: input.medicalCert,
        status: 'Pending',
        lopDays: 0,
        requestedAt: now(),
      }
      const bal = balanceFor(emp, input.type)
      const short = input.type === 'Loss of Pay' ? 0 : Math.max(0, days - bal)
      return {
        leaveRequests: [req, ...s.leaveRequests],
        approvals: [
          {
            id: apId(),
            entityType: 'leave_request' as const,
            entityId: `emp:${emp.id}:leave:${req.id}`,
            bookingId: null,
            summary: `Leave — ${emp.name}: ${days}d ${input.type} (${input.from} → ${input.to})${short > 0 ? ` — balance short by ${short}d, excess converts to LOP` : ''}${input.medicalCert ? ' · medical cert attached' : ''}`,
            requestedBy: emp.name,
            requestedAt: now(),
            status: 'Pending' as const,
          },
          ...s.approvals,
        ],
        activities: log(s.activities, emp.id, emp.name, `Leave requested: ${days}d ${input.type} (${input.from} → ${input.to}) — routed to manager approval`),
      }
    }),

  cancelLeave: (requestId) =>
    set((s) => {
      const req = s.leaveRequests.find((r) => r.id === requestId)
      if (!req || req.status !== 'Pending') return s
      return {
        leaveRequests: s.leaveRequests.map((r) => (r.id === requestId ? { ...r, status: 'Cancelled' } : r)),
        approvals: s.approvals.map((a) =>
          a.entityId === `emp:${req.employeeId}:leave:${requestId}` && a.status === 'Pending'
            ? { ...a, status: 'Rejected' }
            : a,
        ),
        activities: log(s.activities, req.employeeId, req.employeeName, 'Leave request cancelled by employee'),
      }
    }),

  confirmProbation: (id) =>
    set((s) => ({
      employees: s.employees.map((e) =>
        e.id === id && e.status === 'Probation'
          ? { ...e, status: 'Active', probationEndsAt: null, leave: { ...e.leave, earned: { ...e.leave.earned, entitled: 15 } } }
          : e,
      ),
      activities: log(s.activities, id, 'HR', 'Probation confirmed — status → Active; earned-leave accrual (15/yr) begins'),
    })),

  startNotice: (id, lastDay) =>
    set((s) => ({
      employees: s.employees.map((e) =>
        e.id === id ? { ...e, status: 'On Notice', noticeEndsAt: lastDay } : e,
      ),
      activities: log(s.activities, id, 'HR', `Resignation accepted — On Notice, last working day ${lastDay}; exit clearance checklist opened`),
    })),

  setExitClearance: (id, key) =>
    set((s) => ({
      employees: s.employees.map((e) =>
        e.id === id ? { ...e, exitClearance: { ...e.exitClearance, [key]: true } } : e,
      ),
      activities: log(s.activities, id, 'HR', `Exit clearance: ${key === 'handover' ? 'knowledge handover complete' : key === 'assetsReturned' ? 'assets returned' : 'final settlement processed (incl. earned-leave encashment)'}`),
    })),

  completeExit: (id) =>
    set((s) => {
      const e = s.employees.find((x) => x.id === id)
      if (!e) return s
      const c = e.exitClearance
      // Exit gate mirrors the platform's settlement-gated closures
      if (!c.handover || !c.assetsReturned || !c.financeSettled) {
        return {
          activities: log(s.activities, id, 'System', 'Exit BLOCKED — handover, asset return and final settlement must all complete first'),
        }
      }
      void endAccessFor(e.email, e.id)
      return {
        employees: s.employees.map((x) => (x.id === id ? { ...x, status: 'Exited' } : x)),
        activities: log(s.activities, id, 'HR', 'Exited — record retained for audit; platform access revoked'),
      }
    }),

  decideApproval: (approvalId, decision, decidedBy, reason) =>
    set((s) => {
      const ap = s.approvals.find((a) => a.id === approvalId)
      if (!ap || ap.status !== 'Pending') return s
      if (decision === 'Rejected' && !reason?.trim()) {
        return {
          activities: log(s.activities, ap.bookingId ?? '', decidedBy?.name ?? 'Unknown',
            `Rejection refused — a reason is required for "${ap.summary}"`),
        }
      }

      // Hiding the buttons is not the control; this is.
      if (!decidedBy?.isAdmin) {
        return {
          activities: log(s.activities, ap.bookingId ?? '', decidedBy?.name ?? 'Unknown',
            `Approval refused — only an Admin or an Approver can decide "${ap.summary}"`),
        }
      }
      const samePerson =
        !!decidedBy.name &&
        ap.requestedBy.trim().toLowerCase() === decidedBy.name.trim().toLowerCase()
      if (samePerson && !decidedBy.ownOk) {
        return {
          activities: log(s.activities, ap.bookingId ?? '', decidedBy.name,
            `Approval refused — ${decidedBy.name} cannot decide their own request "${ap.summary}"`),
        }
      }
      let patch: Partial<DataState> = {}
      const done = () => ({
        ...patch,
        approvals: s.approvals.map((a) =>
          a.id === approvalId
            ? { ...a, status: decision, decidedBy: decidedBy.name, rejectReason: decision === 'Rejected' ? reason?.trim() : undefined }
            : a,
        ),
      })
      // Approvals with a server step (invoice change, amendment, master change, quotation margin, vendor bill,
      // portal login) are carried out by the Approvals screen BEFORE this runs; see src/lib/approvalServer.ts.
      // HR leave approvals (entityId emp:{id}:leave:{reqId})
      if (ap.entityId.startsWith('emp:') && ap.entityType === 'leave_request') {
        const [, empId, , reqId] = ap.entityId.split(':')
        const req = s.leaveRequests.find((r) => r.id === reqId)
        const emp = s.employees.find((e) => e.id === empId)
        if (!req || !emp) return done()
        if (decision === 'Approved') {
          const bal = balanceFor(emp, req.type)
          const noBalance = req.type !== 'Casual' && req.type !== 'Sick' && req.type !== 'Earned'
          const paidDays = noBalance ? 0 : Math.min(req.days, bal)
          const lopDays = req.type === 'Loss of Pay' ? req.days : noBalance ? 0 : req.days - paidDays
          const key = req.type === 'Casual' ? 'casual' : req.type === 'Sick' ? 'sick' : 'earned'
          patch = {
            leaveRequests: s.leaveRequests.map((r) => (r.id === reqId ? { ...r, status: 'Approved', lopDays } : r)),
            employees:
              noBalance
                ? s.employees
                : s.employees.map((e) =>
                    e.id === empId
                      ? { ...e, leave: { ...e.leave, [key]: { ...e.leave[key], used: e.leave[key].used + paidDays } } }
                      : e,
                  ),
            activities: log(
              s.activities, empId, 'Manager',
              `Leave approved: ${req.days}d ${req.type}${lopDays > 0 ? ` (${lopDays}d as LOP — flows to payroll deduction)` : ''}`,
            ),
          }
        } else {
          patch = {
            leaveRequests: s.leaveRequests.map((r) => (r.id === reqId ? { ...r, status: 'Rejected' } : r)),
            activities: log(s.activities, empId, 'Manager', `Leave rejected: ${req.days}d ${req.type}`),
          }
        }
        return done()
      }
      // Agent Management approvals (entityId agt:{id}:{kind})
      if (ap.entityId.startsWith('agt:')) {
        const [, agtId, kind] = ap.entityId.split(':')
        if (kind === 'onboard') {
          patch = {
            agents: s.agents.map((a) =>
              a.id === agtId
                ? decision === 'Approved'
                  ? { ...a, status: 'Active', activationRequested: false }
                  : { ...a, activationRequested: false }
                : a,
            ),
            activities: log(
              s.activities, agtId, 'Regional Head',
              decision === 'Approved' ? 'Onboarding approved — status → Active' : 'Onboarding rejected — terms/documentation to be revised and resubmitted',
            ),
          }
        } else if (kind === 'commission') {
          patch = {
            agents: s.agents.map((a) =>
              a.id === agtId ? { ...a, pendingCommissionChange: null } : a,
            ),
            activities: log(
              s.activities, agtId, 'Finance Head',
              decision === 'Approved'
                ? 'Commission change approved — new terms apply going forward, prior terms retained for historical SOA reference'
                : 'Commission change rejected — proposal to be revised',
            ),
          }
        } else if (kind === 'terminate') {
          patch = {
            agents: s.agents.map((a) =>
              a.id === agtId && decision === 'Approved'
                ? { ...a, status: 'Terminated', portalEnabled: false, createBooking: false, blEdit: 'None' }
                : a,
            ),
            activities: log(
              s.activities, agtId, 'Regional Head + Finance',
              decision === 'Approved'
                ? 'TERMINATED — forward-looking access cut (portal, new bookings); historical bookings/documents remain permanently queryable'
                : 'Termination declined — status stands, decision revisited',
            ),
          }
        }
        return done()
      }
      // Customer Management approvals (entityId cust:{id}:{kind})
      if (ap.entityId.startsWith('cust:')) {
        const [, custId, kind] = ap.entityId.split(':')
        if (kind === 'credit') {
          patch = {
            customers: s.customers.map((c) => {
              if (c.id !== custId) return c
              if (decision === 'Approved') {
                return {
                  ...c,
                  creditLimit: c.pendingCreditRequest ?? c.creditLimit,
                  creditApproved: true,
                  cashInAdvanceOnly: false,
                  pendingCreditRequest: null,
                }
              }
              return { ...c, pendingCreditRequest: null }
            }),
            activities: log(
              s.activities, custId, 'Finance',
              decision === 'Approved'
                ? 'Credit limit approved — change logged, cross-referenced to Finance approval record'
                : 'Credit limit rejected — proposed limit to be revised and resubmitted',
            ),
          }
        } else if (kind === 'blacklist') {
          patch = {
            customers: s.customers.map((c) =>
              c.id === custId && decision === 'Approved'
                ? { ...c, status: 'Blacklisted', portalEnabled: false }
                : c,
            ),
            activities: log(
              s.activities, custId, 'Regional Head',
              decision === 'Approved'
                ? 'Blacklist approved — all new quotes/bookings/portal access blocked; open bookings flagged for manual Ops review'
                : 'Blacklist declined — customer remains Active, request logged',
            ),
          }
        } else if (kind === 'reverse') {
          patch = {
            customers: s.customers.map((c) =>
              c.id === custId && decision === 'Approved'
                ? { ...c, status: 'Active', blacklistReason: null }
                : c,
            ),
            activities: log(
              s.activities, custId, 'Regional Head',
              decision === 'Approved' ? 'Blacklist reversed — status returns to Active' : 'Reversal declined — status stands',
            ),
          }
        }
        return done()
      }
      if (ap.entityType === 'credit_hold') {
        patch = {
          ffShipments: s.ffShipments.map((f) =>
            f.id === ap.entityId
              ? decision === 'Approved'
                ? { ...f, creditHold: false, stage: 'Carrier & Pickup' }
                : { ...f, stage: 'Closed' }
              : f,
          ),
          activities: log(s.activities, ap.entityId, 'Finance', decision === 'Approved' ? 'Credit hold cleared by Finance — booking proceeds' : 'Credit declined — booking closed'),
        }
        return {
          ...patch,
          approvals: s.approvals.map((a) => (a.id === approvalId ? { ...a, status: decision, decidedBy: decidedBy.name, rejectReason: decision === 'Rejected' ? reason?.trim() : undefined } : a)),
        }
      }
      if (ap.entityType === 'bl_edit' && ap.entityId.startsWith('ff:')) {
        const ffId = ap.entityId.slice(3)
        patch = {
          ffShipments: s.ffShipments.map((f) =>
            f.id === ffId
              ? decision === 'Approved'
                ? { ...f, houseDocStatus: 'Draft', houseDocVersion: f.houseDocVersion + 1 }
                : { ...f, houseDocStatus: 'Draft' }
              : f,
          ),
          activities: log(s.activities, ffId, 'Ops', decision === 'Approved' ? 'Customer house-doc edit approved — version logged' : 'Customer house-doc edit rejected — reason sent to customer'),
        }
        return {
          ...patch,
          approvals: s.approvals.map((a) => (a.id === approvalId ? { ...a, status: decision, decidedBy: decidedBy.name, rejectReason: decision === 'Rejected' ? reason?.trim() : undefined } : a)),
        }
      }
      if (ap.entityType === 'repair_estimate') {
        const isDelta = ap.entityId.endsWith(':delta')
        const jobId = isDelta ? ap.entityId.split(':')[0] : ap.entityId
        if (decision === 'Approved') {
          patch = {
            mnrJobs: s.mnrJobs.map((j) => {
              if (j.id !== jobId) return j
              if (isDelta) return { ...j, additionalDamagePending: false }
              return {
                ...j,
                stage: 'Repair Execution',
                estimates: j.estimates.map((e, i) =>
                  i === j.estimates.length - 1 ? { ...e, status: 'Approved' } : e,
                ),
              }
            }),
            activities: log(s.activities, jobId, 'Approver', isDelta ? 'Additional damage delta approved — work order updated' : 'Estimate approved — work order auto-generated, sent to vendor'),
          }
        } else {
          patch = {
            mnrJobs: s.mnrJobs.map((j) => {
              if (j.id !== jobId) return j
              if (isDelta) return { ...j, additionalDamagePending: false }
              return {
                ...j,
                stage: 'Estimate',
                estimates: j.estimates.map((e, i) =>
                  i === j.estimates.length - 1 ? { ...e, status: 'Rejected' } : e,
                ),
              }
            }),
            activities: log(s.activities, jobId, 'Approver', isDelta ? 'Additional damage delta rejected' : 'Estimate rejected — loops back to vendor for re-quote'),
          }
        }
        return {
          ...patch,
          approvals: s.approvals.map((a) => (a.id === approvalId ? { ...a, status: decision, decidedBy: decidedBy.name, rejectReason: decision === 'Rejected' ? reason?.trim() : undefined } : a)),
        }
      }
      if (decision === 'Approved') {
        if (ap.entityType === 'bl_edit' && ap.bookingId && ap.payload) {
          patch = {
            // Approving the change request only merges the edit and un-locks it —
            // final BL approval ("Approve & lock") is a separate, Admin-only step,
            // even for a change Admin just cleared through this queue.
            blStates: s.blStates.map((b) =>
              b.bookingId === ap.bookingId
                ? { ...b, lifecycle: 'Edited', currentFields: { ...b.currentFields, ...ap.payload } }
                : b,
            ),
            blVersions: [
              ...s.blVersions,
              {
                id: uid('blv'),
                bookingId: ap.bookingId,
                version: s.blVersions.filter((v) => v.bookingId === ap.bookingId).length + 1,
                fields: {
                  ...(s.blStates.find((b) => b.bookingId === ap.bookingId)?.currentFields as BlFields),
                  ...ap.payload,
                },
                editedBy: ap.requestedBy,
                editedByRole: 'customer',
                editedAt: now(),
                amendment: false,
              },
            ],
          }
        } else if (ap.entityType === 'invoice') {
          patch = {
            invoices: s.invoices.map((i) =>
              i.id === ap.entityId && i.status === 'Pending approval' ? { ...i, status: 'Approved' } : i,
            ),
          }
        } else if (ap.entityType === 'booking_costing' && ap.bookingId && ap.chargePayload) {
          const newCharges = ap.chargePayload.map((c) => ({ ...c, id: uid('ch') }))
          const dbId = findDbId(s.bookings, ap.bookingId)
          // after this step, so the lines stand in the store when their ids come back
          if (dbId) void Promise.resolve().then(() => saveCharges(dbId, newCharges, 'decideApproval:booking_costing failed to persist'))
          patch = { charges: [...s.charges, ...newCharges] }
        } else if (ap.entityType === 'booking_field_edit' && ap.bookingId && ap.fieldChange) {
          const { field, value } = ap.fieldChange
          const target = s.bookings.find((b) => b.id === ap.bookingId)
          const column = field.replace(/([A-Z])/g, '_$1').toLowerCase()
          const applied: string | number = NUMERIC_BOOKING_FIELDS.has(field) ? Number(value) || 0 : value
          persistBookingUpdate(target?.dbId, { [column]: applied }, 'decideApproval:booking_field_edit', false)
          patch = {
            bookings: s.bookings.map((b) => (b.id === ap.bookingId ? { ...b, [field]: applied } : b)),
          }
        } else if (ap.entityType === 'ff_field_edit' && ap.fieldChange) {
          const { field, value } = ap.fieldChange
          const target = s.ffShipments.find((f) => f.id === ap.entityId)
          const column = field.replace(/([A-Z])/g, '_$1').toLowerCase()
          persistFfUpdate(target?.dbId, { [column]: value }, 'decideApproval:ff_field_edit', false)
          patch = {
            ffShipments: s.ffShipments.map((f) => (f.id === ap.entityId ? { ...f, [field]: value } : f)),
          }
        }
      } else if (ap.entityType === 'bl_edit' && ap.bookingId) {
        patch = {
          blStates: s.blStates.map((b) =>
            b.bookingId === ap.bookingId ? { ...b, lifecycle: 'Edited' } : b,
          ),
        }
      }
      // ff_field_edit has no bookingId (it's FF-sourced) — log against
      // entityId (the FF shipment's local id) instead so the decision still
      // shows up in that shipment's activity log. credit_hold is FF-sourced
      // too but returns early above, so it never reaches here.
      const activityTarget = ap.bookingId ?? (ap.entityType === 'ff_field_edit' ? ap.entityId : null)
      return {
        ...patch,
        approvals: s.approvals.map((a) => (a.id === approvalId ? { ...a, status: decision, decidedBy: decidedBy.name, rejectReason: decision === 'Rejected' ? reason?.trim() : undefined } : a)),
        activities: activityTarget
          ? log(s.activities, activityTarget, 'Ops', `Approval ${decision.toLowerCase()}: ${ap.summary}`)
          : s.activities,
      }
    }),
}))

/* ── Keeping the queue in the database ───────────────────────────
   Approvals are raised from nineteen places in this file. Rather than a
   write at each one -- nineteen chances to forget, and a twentieth written
   by someone who never read this -- the queue itself is watched, and
   anything that appears in it or changes status is mirrored.

   See src/store/approvalSync.ts for why the writes are fire-and-forget. */
useDataStore.subscribe((state, prev) => {
  if (state.approvals === prev.approvals) return
  const bookings = state.bookings
  void syncApprovals(state.approvals, (bookingId) =>
    bookingId ? bookings.find((b) => b.id === bookingId)?.dbId ?? null : null,
  (id, was, message) => {
    // the queue never says "decided" for what the database refused (health check, 26 Dec)
    useDataStore.setState((s) => ({ approvals: s.approvals.map((a) => (a.id === id ? { ...a, status: was as typeof a.status, decidedBy: undefined, rejectReason: undefined } : a)) }))
    toastError(`Not recorded: ${message}`)
  })
})
