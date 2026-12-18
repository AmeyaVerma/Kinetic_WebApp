// Sample data for scripts/render-kinetic-docs-sample.tsx. Dev tool only: nothing here is read by the app.
// Company identity is Kinetic's own (Company settings, read 17 Dec 2026). Every party, booking, vessel and container
// below is invented and says SAMPLE, so a printed page can never pass for a real document.
import type { DocCompany, DocContainerRow, DocParty, OpDocSnapshot, OpDocType } from '../src/lib/pdf/opDocSnapshot'

export const KL_COMPANY = {
  legalName: 'KINETIC INTERNATIONAL LOGISTICS PVT. LTD.',
  principalName: 'KINETIC INTERNATIONAL LOGISTICS PVT. LTD.',
  corporateAddress: 'Crescent Business Square, Office 1009, 10th Floor, Kherani Road, Saki Naka, Andheri East, Mumbai 400072, Maharashtra, India',
  gstAddress: 'A/304, Pratik Harmony, Plot No 35, Sector 20, Kalamboli, Navi Mumbai, Raigad, Maharashtra, 410218',
  tel: '+91 86559 44515', email: 'doc@kintlog.com', website: 'www.kintlog.com',
  gstin: '27AAJCK5409R1ZT', pan: 'AAJCK5409R', cin: 'U63030MH2022PTC383096',
  mto: 'MTO/DGS/3605/JUL/2027', placeOfIssue: 'Mumbai',
  invoiceAddress: 'Crescent Business Square, Office 1009, 10th Floor, Kherani Road,\nSaki Naka, Andheri East, Mumbai, Maharashtra 400072',
  lut: 'AD271025013720M', state: 'Maharashtra', stateCode: '27',
}

const party = (name: string, address: string, extra: Partial<DocParty> = {}): DocParty => ({ name, address, gstin: '', iec: '', trn: '', contactName: '', email: '', phone: '', ...extra })

export const SHORT = {
  shipper: party('SAMPLE EXPORTS LLP', 'Unit 4, Sample Industrial Estate, Bhiwandi 421302, Maharashtra', { gstin: '27AAAAA0000A1Z5', iec: 'AAAAA0000A' }),
  consignee: party('SAMPLE TRADING FZE', 'Office 12, Sample Free Zone, Jebel Ali, Dubai, UAE', { trn: '100000000000003' }),
  commodity: 'SAMPLE CARGO: PLASTIC HOUSEHOLD ITEMS',
}
export const LONG = {
  shipper: party('SAMPLE INTERNATIONAL EXPORTS AND MANUFACTURING COMPANY PRIVATE LIMITED (A VERY LONG SAMPLE NAME FOR TESTING)',
    'Plot No. 1234/5678, Sample Industrial Development Corporation Area, Phase III, Opposite Sample Water Tank, Near Sample Railway Crossing, Taloja MIDC, Panvel, Raigad District, Navi Mumbai 410208, Maharashtra, India',
    { gstin: '27AAAAA0000A1Z5', iec: 'AAAAA0000A', contactName: 'Sample Person', phone: '+91 90000 00000', email: 'sample@example.com' }),
  consignee: party('SAMPLE GENERAL TRADING AND CONTRACTING COMPANY W.L.L. FOR BUILDING MATERIALS, HOUSEHOLD GOODS AND GENERAL MERCHANDISE',
    'Building 45, Street 2310, Zone 57, Sample Industrial Area, Behind Sample Logistics Park, P.O. Box 00000, Doha, State of Qatar, Attention: Sample Imports Department, Second Floor',
    { trn: '100000000000003', contactName: 'Sample Contact', phone: '+974 0000 0000', email: 'imports@example.com' }),
  commodity: 'SAMPLE CARGO: CERAMIC GLAZED VITRIFIED FLOOR AND WALL TILES, POLISHED AND MATT FINISH, IN CARTONS ON WOODEN PALLETS, FUMIGATED, HS CODE 6907.21.00, SHIPPER\'S LOAD STOW AND COUNT',
}

export const boxes = (n: number): DocContainerRow[] => Array.from({ length: n }, (_, i) => ({
  containerNo: `SMPU${String(1000000 + i * 7919).slice(-7)}`,
  size: i % 3 === 2 ? "40'" : "20'", type: i % 3 === 2 ? 'HC' : 'GP',
  sealNo: `SAMPLESEAL${String(100 + i)}`,
  grossWeight: (24000 + i * 37.5).toFixed(3), netWeight: (23500 + i * 37.5).toFixed(3), packages: String(1000 + i),
  status: 'Laden', acceptUpto: i % 5 === 0 ? '' : '30-12-2026',
}))

export function opSnap(docType: OpDocType, long: boolean, logoSrc: string): OpDocSnapshot {
  const P = long ? LONG : SHORT
  const n = long ? 44 : 1
  const company: DocCompany = { logoSrc, ...KL_COMPANY }
  return {
    docType, date: '17-12-2026', company,
    bookingRef: long ? 'SAMPLE-KLB2627000999' : 'SAMPLE-KLB2627000001', customerReference: long ? 'SAMPLE-PO-2026-ABCDEFG-000123' : 'SAMPLE-PO-1',
    principal: company.principalName, shipper: P.shipper, consignee: P.consignee,
    vessel: long ? 'SAMPLE EXPRESS CONTAINER VESSEL NUMBER ONE' : 'SAMPLE VESSEL', voyage: long ? '2612W-SAMPLE' : '001W',
    shippingLine: 'SAMPLE LINE', terminal: long ? 'SAMPLE INTERNATIONAL CONTAINER TERMINAL (NSICT)' : 'SAMPLE TERMINAL',
    portOfReceipt: 'NHAVA SHEVA, IN', pol: 'NHAVA SHEVA, IN', pod: long ? 'HAMAD PORT, DOHA, QA' : 'JEBEL ALI, AE', finalDestination: long ? 'DOHA INLAND CONTAINER DEPOT, QA' : 'JEBEL ALI, AE',
    etd: '20-12-2026', eta: '28-12-2026', sob: '20-12-2026', gateOpen: '16-12-2026', gateCutOff: '18-12-2026',
    commodity: P.commodity, packages: String(boxes(n).reduce((a, b) => a + Number(b.packages), 0)), packageType: 'CTN',
    netWeightKgs: boxes(n).reduce((a, b) => a + Number(b.netWeight), 0).toFixed(3), grossWeightKgs: boxes(n).reduce((a, b) => a + Number(b.grossWeight), 0).toFixed(3),
    containers: boxes(n), shipmentType: 'FCL/FCL', shipmentTerms: 'CY/CY, Freight prepaid', freeDays: long ? '14 days at destination' : '5 days',
    cfs: long ? 'SAMPLE CONTAINER FREIGHT STATION, JNPT ROAD, NHAVA SHEVA' : 'SAMPLE CFS',
    hblNo: long ? 'KLMTD-SAMPLE-0999' : 'KLMTD-SAMPLE-0001', hblDate: '20-12-2026', mblNo: 'SAMPLEMBL000001', mblDate: '20-12-2026',
    igmNo: '2600001', igmDate: '28-12-2026', itemNumber: '42',
    depotName: long ? 'SAMPLE CONTAINER DEPOT AND LOGISTICS PARK PRIVATE LIMITED, YARD NO. 3' : 'SAMPLE DEPOT',
    depotAddress: long ? 'Survey No. 123, Sample Village, Off JNPT Highway, Near Sample Petrol Pump, Uran, Navi Mumbai 400702' : 'Sample Village, Uran 400702',
    depotAttn: 'Sample depot desk', depotPhone: '+91 22 0000 0000', depotEmail: 'depot@example.com',
    instructions: long ? ['Release food-grade boxes only (sample instruction).', 'Boxes must be clean, dry and odour free (sample instruction).', 'Send the EIR copy to doc@kintlog.com (sample instruction).'] : ['Release food-grade boxes only (sample instruction).'],
    equipmentGroup: long ? '44X20 GP' : '1X20 GP', surveyorName: 'SAMPLE SURVEYORS', surveyorAddress: 'Sample Road, Uran', surveyorPhone: '+91 90000 00001', validTill: '24-12-2026',
    doNumber: long ? 'KL/DO/SAMPLE/0999' : 'KL/DO/SAMPLE/0001', doTo: long ? 'THE MANAGER, SAMPLE CONTAINER FREIGHT STATION, JNPT ROAD, NHAVA SHEVA' : 'THE MANAGER, SAMPLE CFS',
    chaName: long ? 'SAMPLE CUSTOMS BROKERS AND FREIGHT CONSULTANTS PRIVATE LIMITED' : 'SAMPLE CHA', arrivalDate: '28-12-2026', destuffingType: 'Factory destuffing',
    placeOfSurvey: 'Sample depot', validUpto: '04-01-2027', returnDepot: long ? 'SAMPLE CONTAINER DEPOT AND LOGISTICS PARK PRIVATE LIMITED, YARD NO. 3, URAN' : 'SAMPLE DEPOT, URAN',
    doType: 'Factory destuffing', printedBy: 'Sample user', sbNumber: '1234567', sbDate: '18-12-2026',
  }
}
