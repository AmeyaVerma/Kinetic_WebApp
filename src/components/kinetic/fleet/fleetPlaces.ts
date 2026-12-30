/**
 * Where Kinetic's boxes can be: ports, ICDs and the depot towns around them, with a map position.
 * The masters (sea ports, ICDs, empty depots) have no latitude or longitude, so the Fleet map uses this built-in list.
 * Depot towns are folded into the port they serve (Uran, Panvel, Navi Mumbai and Dighode are the Nhava Sheva area), so
 * one pin stands for the port and its depots. Positions are rounded to about 1 km: right for a fleet map, not for driving.
 * Text that matches nothing here is listed under the map as "Not on map (no location set)", never guessed.
 */
export type PlaceKind = 'port' | 'icd' | 'city'
/** A depot that stands at another port than the one written on the box (Uran with Mundra); false when either is not known. */
export function depotDisagrees(port: string | null | undefined, depot: string | null | undefined, city?: string | null): boolean {
  const a = resolvePlace(port), b = resolvePlace(depot) ?? resolvePlace(city)
  return !!a && !!b && a.id !== b.id
}
export interface FleetPlace {
  id: string
  name: string
  kind: PlaceKind
  country: string
  lat: number
  lng: number
  /** Lower-case words that mean this place in typed text (port, depot name or depot town). */
  aliases: string[]
  /** UN/LOCODEs. */
  codes?: string[]
}

const P = (id: string, name: string, kind: PlaceKind, country: string, lat: number, lng: number, aliases: string[], codes: string[] = []): FleetPlace =>
  ({ id, name, kind, country, lat, lng, aliases, codes })

export const FLEET_PLACES: FleetPlace[] = [
  // India, west coast and the Mumbai area
  P('nhava-sheva', 'Nhava Sheva (JNPT)', 'port', 'India', 18.95, 72.95,
    ['nhava sheva', 'nhavasheva', 'nhava', 'jnpt', 'jnpa', 'jawaharlal nehru', 'nsa', 'nsict', 'nsigt', 'bmct', 'gti', 'uran', 'panvel', 'navi mumbai',
      'dighode', 'jasai', 'gavhan', 'gavhan phata', 'raigad', 'kalamboli', 'taloja', 'dronagiri', 'chirle', 'karal', 'jnpt panvel road', 'jasai road', 'jasai village', 'koproli'],
    ['INNSA', 'INJNP']),
  P('mumbai', 'Mumbai port', 'port', 'India', 18.94, 72.84, ['mumbai', 'bombay', 'mumbai port'], ['INBOM']),
  P('icd-tumb', 'ICD Tumb', 'icd', 'India', 20.25, 72.86, ['icd tumb', 'tumb', 'umbergaon', 'umargam', 'sarigam']),
  P('vapi', 'Vapi', 'city', 'India', 20.37, 72.91, ['vapi']),
  P('hazira', 'Hazira', 'port', 'India', 21.09, 72.64, ['hazira'], ['INHZA']),
  P('surat', 'Surat', 'city', 'India', 21.17, 72.83, ['surat', 'icd sachin', 'sachin']),
  P('ankleshwar', 'Ankleshwar', 'icd', 'India', 21.63, 73.0, ['ankleshwar']),
  P('vadodara', 'Vadodara', 'city', 'India', 22.31, 73.18, ['vadodara', 'baroda']),
  P('pipavav', 'Pipavav', 'port', 'India', 20.91, 71.51, ['pipavav'], ['INPAV']),
  P('mundra', 'Mundra', 'port', 'India', 22.74, 69.71, ['mundra', 'adani port', 'apsez'], ['INMUN']),
  P('kandla', 'Kandla', 'port', 'India', 23.01, 70.22, ['kandla', 'deendayal'], ['INIXY', 'INKDL']),
  P('ahmedabad', 'Ahmedabad ICDs', 'icd', 'India', 23.08, 72.57, ['ahmedabad', 'khodiyar', 'sabarmati', 'icd khodiyar', 'icd sabarmati', 'sanand'], ['INAMD', 'INSBI']),
  P('pune', 'Pune', 'icd', 'India', 18.6, 73.86, ['pune', 'talegaon', 'chakan', 'dighi pune', 'icd pune'], ['INPNQ']),
  P('goa', 'Mormugao (Goa)', 'port', 'India', 15.41, 73.79, ['mormugao', 'marmagao', 'goa'], ['INMRM']),
  P('mangalore', 'New Mangalore', 'port', 'India', 12.92, 74.8, ['mangalore', 'mangaluru', 'new mangalore'], ['INIXE']),
  P('cochin', 'Cochin', 'port', 'India', 9.97, 76.26, ['cochin', 'kochi', 'vallarpadam'], ['INCOK']),
  // India, east coast and south
  P('tuticorin', 'Tuticorin', 'port', 'India', 8.76, 78.19, ['tuticorin', 'thoothukudi'], ['INTUT']),
  P('chennai', 'Chennai', 'port', 'India', 13.1, 80.3, ['chennai', 'madras'], ['INMAA']),
  P('kattupalli', 'Kattupalli / Ennore', 'port', 'India', 13.27, 80.34, ['kattupalli', 'ennore', 'kamarajar'], ['INKAT', 'INENR']),
  P('krishnapatnam', 'Krishnapatnam', 'port', 'India', 14.25, 80.12, ['krishnapatnam'], ['INKRI']),
  P('vizag', 'Visakhapatnam', 'port', 'India', 17.69, 83.29, ['visakhapatnam', 'vizag', 'vishakhapatnam'], ['INVTZ']),
  P('kolkata', 'Kolkata', 'port', 'India', 22.55, 88.31, ['kolkata', 'calcutta'], ['INCCU']),
  P('haldia', 'Haldia', 'port', 'India', 22.03, 88.1, ['haldia'], ['INHAL']),
  P('paradip', 'Paradip', 'port', 'India', 20.26, 86.67, ['paradip', 'paradeep'], ['INPRT']),
  // India, inland ICDs
  P('delhi', 'Delhi ICDs (Tughlakabad)', 'icd', 'India', 28.52, 77.28, ['delhi', 'new delhi', 'tughlakabad', 'icd tkd', 'tkd', 'patparganj', 'icd ppg'], ['INTKD', 'INDEL', 'INPPG']),
  P('dadri', 'Dadri', 'icd', 'India', 28.56, 77.56, ['dadri', 'greater noida', 'icd dadri', 'cgml'], ['INDER']),
  P('ludhiana', 'Ludhiana', 'icd', 'India', 30.9, 75.85, ['ludhiana', 'icd ludhiana'], ['INLDH']),
  P('jaipur', 'Jaipur', 'icd', 'India', 26.91, 75.79, ['jaipur', 'kanakpura'], ['INJAI']),
  P('kanpur', 'Kanpur', 'icd', 'India', 26.45, 80.33, ['kanpur'], ['INCNB']),
  P('nagpur', 'Nagpur', 'icd', 'India', 21.15, 79.09, ['nagpur'], ['INNAG']),
  P('hyderabad', 'Hyderabad', 'icd', 'India', 17.39, 78.49, ['hyderabad', 'sanathnagar'], ['INSNF']),
  P('bangalore', 'Bengaluru (Whitefield)', 'icd', 'India', 12.98, 77.75, ['bangalore', 'bengaluru', 'whitefield'], ['INWFD']),
  P('indore', 'Indore (Pithampur)', 'icd', 'India', 22.61, 75.69, ['indore', 'pithampur'], ['INIDR']),
  // Gulf and Iran
  P('jebel-ali', 'Jebel Ali', 'port', 'United Arab Emirates', 25.01, 55.06, ['jebel ali', 'jabel ali', 'jebelali', 'dubai', 'jafza', 'jea'], ['AEJEA', 'AEDXB']),
  P('port-rashid', 'Port Rashid', 'port', 'United Arab Emirates', 25.27, 55.27, ['port rashid', 'mina rashid'], ['AEPRA']),
  P('sharjah', 'Sharjah (Khalid)', 'port', 'United Arab Emirates', 25.36, 55.38, ['sharjah', 'khalid', 'port khalid'], ['AESHJ']),
  P('khor-fakkan', 'Khor Fakkan', 'port', 'United Arab Emirates', 25.35, 56.36, ['khor fakkan', 'khorfakkan'], ['AEKLF']),
  P('abu-dhabi', 'Abu Dhabi (Khalifa)', 'port', 'United Arab Emirates', 24.81, 54.65, ['abu dhabi', 'khalifa port', 'mina zayed'], ['AEAUH', 'AEKHL']),
  P('sohar', 'Sohar', 'port', 'Oman', 24.51, 56.63, ['sohar'], ['OMSOH']),
  P('muscat', 'Muscat', 'port', 'Oman', 23.63, 58.57, ['muscat', 'sultan qaboos', 'mina qaboos'], ['OMMCT']),
  P('salalah', 'Salalah', 'port', 'Oman', 16.94, 54.01, ['salalah'], ['OMSLL']),
  P('bandar-abbas', 'Bandar Abbas', 'port', 'Iran', 27.11, 56.06, ['bandar abbas', 'bandarabbas', 'bnd', 'shahid rajaee', 'rajaee'], ['IRBND']),
  P('chabahar', 'Chabahar', 'port', 'Iran', 25.3, 60.61, ['chabahar', 'shahid beheshti'], ['IRZBR']),
  P('bushehr', 'Bushehr', 'port', 'Iran', 28.93, 50.84, ['bushehr'], ['IRBUZ']),
  P('imam-khomeini', 'Bandar Imam Khomeini', 'port', 'Iran', 30.43, 49.08, ['imam khomeini', 'bandar imam'], ['IRBKM']),
  P('tehran', 'Tehran', 'city', 'Iran', 35.69, 51.39, ['tehran']),
  P('dammam', 'Dammam', 'port', 'Saudi Arabia', 26.51, 50.2, ['dammam'], ['SADMM']),
  P('jeddah', 'Jeddah', 'port', 'Saudi Arabia', 21.46, 39.17, ['jeddah', 'jiddah'], ['SAJED']),
  P('riyadh', 'Riyadh dry port', 'icd', 'Saudi Arabia', 24.66, 46.74, ['riyadh'], ['SARUH']),
  P('hamad', 'Hamad (Doha)', 'port', 'Qatar', 25.0, 51.61, ['hamad', 'doha'], ['QAHMD', 'QADOH']),
  P('kuwait', 'Shuwaikh (Kuwait)', 'port', 'Kuwait', 29.35, 47.93, ['shuwaikh', 'kuwait', 'shuaiba'], ['KWSWK', 'KWSAA']),
  P('bahrain', 'Khalifa bin Salman (Bahrain)', 'port', 'Bahrain', 26.18, 50.7, ['bahrain', 'khalifa bin salman'], ['BHKBS']),
  P('umm-qasr', 'Umm Qasr', 'port', 'Iraq', 30.03, 47.94, ['umm qasr', 'basra', 'basrah'], ['IQUQR']),
  // South Asia and beyond
  P('karachi', 'Karachi', 'port', 'Pakistan', 24.83, 66.98, ['karachi'], ['PKKHI']),
  P('port-qasim', 'Port Qasim', 'port', 'Pakistan', 24.77, 67.34, ['port qasim', 'qasim'], ['PKBQM']),
  P('colombo', 'Colombo', 'port', 'Sri Lanka', 6.95, 79.85, ['colombo'], ['LKCMB']),
  P('chittagong', 'Chittagong', 'port', 'Bangladesh', 22.3, 91.8, ['chittagong', 'chattogram'], ['BDCGP']),
  P('singapore', 'Singapore', 'port', 'Singapore', 1.26, 103.83, ['singapore'], ['SGSIN']),
  P('port-klang', 'Port Klang', 'port', 'Malaysia', 3.0, 101.39, ['port klang', 'klang'], ['MYPKG']),
  P('shanghai', 'Shanghai', 'port', 'China', 31.23, 121.49, ['shanghai'], ['CNSHA']),
  P('ningbo', 'Ningbo', 'port', 'China', 29.87, 121.88, ['ningbo'], ['CNNGB']),
  P('busan', 'Busan', 'port', 'South Korea', 35.1, 129.04, ['busan', 'pusan'], ['KRPUS']),
  // Red Sea, East Africa and Europe
  P('djibouti', 'Djibouti', 'port', 'Djibouti', 11.6, 43.14, ['djibouti'], ['DJJIB']),
  P('berbera', 'Berbera', 'port', 'Somaliland', 10.44, 45.01, ['berbera'], ['SOBBO']),
  P('aden', 'Aden', 'port', 'Yemen', 12.8, 44.98, ['aden'], ['YEADE']),
  P('hodeidah', 'Hodeidah', 'port', 'Yemen', 14.83, 42.93, ['hodeidah', 'hodeida'], ['YEHOD']),
  P('port-sudan', 'Port Sudan', 'port', 'Sudan', 19.61, 37.22, ['port sudan'], ['SDPZU']),
  P('sokhna', 'Sokhna', 'port', 'Egypt', 29.6, 32.35, ['sokhna'], ['EGSOK']),
  P('port-said', 'Port Said', 'port', 'Egypt', 31.25, 32.31, ['port said'], ['EGPSD']),
  P('mombasa', 'Mombasa', 'port', 'Kenya', -4.06, 39.66, ['mombasa'], ['KEMBA']),
  P('dar-es-salaam', 'Dar es Salaam', 'port', 'Tanzania', -6.83, 39.29, ['dar es salaam', 'daressalaam'], ['TZDAR']),
  P('durban', 'Durban', 'port', 'South Africa', -29.87, 31.03, ['durban'], ['ZADUR']),
  P('mersin', 'Mersin', 'port', 'Turkey', 36.79, 34.63, ['mersin'], ['TRMER']),
  P('piraeus', 'Piraeus', 'port', 'Greece', 37.94, 23.63, ['piraeus'], ['GRPIR']),
  P('genoa', 'Genoa', 'port', 'Italy', 44.4, 8.91, ['genoa', 'genova'], ['ITGOA']),
  P('valencia', 'Valencia', 'port', 'Spain', 39.44, -0.32, ['valencia'], ['ESVLC']),
  P('algeciras', 'Algeciras', 'port', 'Spain', 36.13, -5.43, ['algeciras'], ['ESALG']),
  P('rotterdam', 'Rotterdam', 'port', 'Netherlands', 51.95, 4.13, ['rotterdam'], ['NLRTM']),
  P('antwerp', 'Antwerp', 'port', 'Belgium', 51.27, 4.36, ['antwerp', 'antwerpen'], ['BEANR']),
  P('hamburg', 'Hamburg', 'port', 'Germany', 53.54, 9.97, ['hamburg'], ['DEHAM']),
  P('felixstowe', 'Felixstowe', 'port', 'United Kingdom', 51.95, 1.31, ['felixstowe'], ['GBFXT']),
]

const BY_ID = new Map(FLEET_PLACES.map((p) => [p.id, p]))
export const placeById = (id: string): FleetPlace | undefined => BY_ID.get(id)

/** Lower case, letters and digits only, single spaces. */
export function normPlaceText(t: string | null | undefined): string {
  return (t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
}

const ALIAS_LIST: { alias: string; place: FleetPlace }[] = FLEET_PLACES
  .flatMap((p) => [normPlaceText(p.name), ...p.aliases.map(normPlaceText)].map((alias) => ({ alias, place: p })))
  .filter((a) => a.alias.length > 0)
  .sort((a, b) => b.alias.length - a.alias.length)
const CODES = new Map(FLEET_PLACES.flatMap((p) => (p.codes ?? []).map((c) => [c.toLowerCase(), p] as const)))

/**
 * The place a piece of typed text means, or null. A UN/LOCODE anywhere in the text wins; otherwise the longest alias found
 * as whole words ("navi mumbai" before "mumbai", "icd tumb" before "tumb").
 */
export function resolvePlace(text: string | null | undefined): FleetPlace | null {
  const n = normPlaceText(text)
  if (!n) return null
  const words = n.split(' ')
  for (const w of words) { const p = CODES.get(w); if (p) return p }
  const padded = ` ${n} `
  for (const a of ALIAS_LIST) if (padded.includes(` ${a.alias} `)) return a.place
  return null
}

/** "SAI MARINE CONTAINER SERVICES" -> "Sai Marine Container Services" (for places that are not on the list). */
export function titleCasePlace(t: string): string {
  const s = t.trim().replace(/\s+/g, ' ')
  if (s !== s.toUpperCase()) return s
  return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Icd|Cfs|Llp|Pvt|Ltd|Jnpt|Nsa|Uae)\b/g, (m) => m.toUpperCase())
}
