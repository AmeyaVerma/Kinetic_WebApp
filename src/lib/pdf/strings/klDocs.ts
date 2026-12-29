/**
 * Wording of the Kinetic Line operational documents in the revised format (17 Dec 2026, built to the RKS formats).
 *
 * The meaning of every line is the one on Kinetic's blank formats (strings/cro.ts, strings/operationalDocs.ts); the
 * capitals are now sentence case like the RKS documents, and the spelling slips of the blanks are corrected ("advice"
 * for advise, "consignemnt", "aution", "alll", "markes", "incase"). The company name is never written here: it comes from
 * Company settings. The CRO's standing terms (the CC points) and the detention rates are read from strings/cro.ts, so
 * they stay in one place.
 */

export const KL_CRO = {
  title: 'CONTAINER RELEASE ORDER',
  sub: 'Release of empty containers for stuffing',
  deliver: (shipper: string, group: string, pod: string, commodity: string) =>
    `Please release on a first-in, first-out basis to M/s ${shipper || '________'}: ${group || '________'} for factory stuffing or ICD yard stuffing, for the port of ${pod || '________'}. Commodity: ${commodity || '________'}.`,
  clean: (commodity: string) => `Containers must be clean, sea-worthy and fit to carry ${commodity || 'the commodity above'}.`,
  confirm: 'Please confirm by return the container numbers released against this order, quoting the booking number, so that we can update our records.',
  validity: 'VALIDITY: This release order is valid until the "valid till" date shown above.',
  ccHeading: 'For the attention of shippers, brokers and forwarding and clearing agents',
  tariffHeading: 'Detention tariff (USD per day per container), charged after the free days above',
  tariffCols: ["Period", "Standard 20'", "Standard 40'", "Special 20'", "Special 40'"],
  specialNote: 'Special equipment: flat racks, open top and reefer.',
  freeDaysNote: (days: string, port = '', pol = '') => `${days ? `Free days from the empty pick-up to gate-in: ${days}, the first day included.` : 'Free days from the empty pick-up to gate-in: as per the booking.'}${port && !/confirmed/i.test(port) ? ` After gate-in${pol ? ` at ${pol}` : ''}: ${port}.` : ''}`,
}

export const KL_ONBOARD = {
  title: 'ONBOARD CONFIRMATION',
  sub: 'Your cargo is shipped on board',
  transhipment: 'For transhipment cargo, we will advise the connecting vessel once the container arrives at the port of discharge.',
}

export const KL_CAN = {
  title: 'CARGO ARRIVAL NOTICE',
  sub: 'Advance notice of arrival of your consignment at the port of discharge',
  terms: (legalName: string) => [
    'This notice advises the expected arrival of your consignment as stated above. Please bring the original documents to our office to collect the delivery order after paying all applicable charges.',
    `All charges are payable by demand draft or cheque in favour of ${legalName.replace(/\.+$/, '')}.`,
    'If the cargo is not cleared within the time allowed, it may be auctioned or sold as per the law of the land, at your cost, risk and consequences.',
    'Detention, where applicable, is charged until the equipment is returned, at the prescribed terms and rates.',
    'For any further information, please contact our imports department at the contact details above.',
  ],
  noSignature: 'This is a computer-generated notice and does not need a stamp or signature.',
}

export const KL_DO = {
  title: 'DELIVERY ORDER',
  sub: 'Release of import cargo',
  deliver: (cha: string, consignee: string) =>
    `Please deliver the following cargo to CHA M/s ${cha || '________'} on behalf of consignee M/s ${consignee || '________'}, or bearer, and take a proper receipt for it.`,
  issuedAgainst: 'This delivery order is issued against the letter of guarantee or bill of lading in our possession, and is subject to all its clauses and terms.',
  eir: 'Please collect a copy of the EIR from our surveyors when picking up the loaded container, and hand it in at our empty container yard when off-loading.',
  validUpto: (d: string) => `This delivery order is valid up to ${d || '________'}.`,
  returnEmpty: (depot: string) =>
    `The consignee, CHA, ICD or CFS is responsible for returning the empty container to ${depot || 'the empty yard named by us'} in safe and sound condition.`,
  damage: 'If the container is damaged, the full repair cost will be recovered. The repair estimate of our surveyors is final.',
  totalLoss: 'If the container is a total loss, its replacement value will be recovered.',
}

export const KL_OFFLOADING = {
  title: 'OFF-LOADING LETTER',
  sub: 'Acceptance of empty containers at your yard',
  accept: 'Please accept the following empty containers on arrival at your yard, up to the dates shown. Please do not off-load an empty container at the yard without a re-validated letter.',
  damaged: 'Note: containers that arrive at the depot in damaged condition after 10 pm will be off-loaded the next morning, after the survey and settlement.',
}
