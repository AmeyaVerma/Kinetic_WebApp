/**
 * Kinetic BL numbers (Siddharth, 21 Dec): KL + POL + POD + 6 digits, the port parts being the last three letters of the
 * port's UN/LOCODE. Sohar to Nhava Sheva = KLSOHNSA000000, Bandar Abbas to Jebel Ali = KLBNDJEA000000.
 *
 * The database gives the running number (next_kl_bl_number, SQL 2450); this file only works out the two port parts from the
 * booking, and checks that a BL's number still matches the booking's ports before it is issued. A port that cannot be coded
 * stops the BL rather than guessing, because a wrong lane on a BL number cannot be taken back once the BL is out.
 */

/** A row of the Ports master (sea_ports): name and UN/LOCODE. */
export interface PortRow {
  name: string
  code: string | null
}

/**
 * Ports Kinetic uses whose name on a booking does not match the master's name, or which are not in the master yet
 * (Bandar Abbas was missing from Kinetic's sea_ports on 21 Dec). Keys are compared after normName.
 */
const KNOWN_PORTS: Record<string, string> = {
  'sohar': 'OMSOH',
  'nhava sheva': 'INNSA',
  'jnpt': 'INNSA',
  'jawaharlal nehru': 'INNSA',
  'bandar abbas': 'IRBND',
  'jebel ali': 'AEJEA',
  'khor al fakkan': 'AEKLF',
  'khorfakkan': 'AEKLF',
  'mundra': 'INMUN',
  'mundra sez': 'INMUN',
  'port klang': 'MYPKG',
  'port kelang': 'MYPKG',
  'umm qasr': 'IQUQR',
  'jeddah': 'SAJED',
}

/** Lower case, punctuation gone, a trailing PORT and "(... SEZ)" kept as words. */
function normName(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\-_.,()/]+/g, ' ')
    .replace(/\bport\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The names a master row answers to: its name, the name without brackets, and what is inside the brackets. */
function namesOf(row: PortRow): string[] {
  const n = row.name ?? ''
  const inside = /\(([^)]*)\)/.exec(n)?.[1] ?? ''
  return [n, n.replace(/\([^)]*\)/g, ''), inside].map(normName).filter(Boolean)
}

/** The UN/LOCODE for a port name on a booking, or null when it cannot be told. Master first, then the known list. */
export function portLocode(name: string | null | undefined, ports: PortRow[] = []): string | null {
  const full = normName(name)
  if (!full) return null
  // A code typed as the name ("OMSOH") is taken as it is.
  if (/^[a-z]{5}$/.test(full) && ports.some((p) => (p.code ?? '').toLowerCase() === full)) return full.toUpperCase()
  // "JEBEL ALI ,UAE" or "MUNDRA PORT SEZ": try the whole name, then with trailing words dropped.
  const words = full.split(' ')
  for (let n = words.length; n >= 1; n--) {
    const want = words.slice(0, n).join(' ').replace(/\s+port$/, '')
    const hits = new Set(
      ports.filter((p) => /^[A-Z]{5}$/i.test(p.code ?? '') && namesOf(p).includes(want)).map((p) => (p.code ?? '').toUpperCase()),
    )
    if (hits.size > 1) return null // two codes for one name: refuse rather than pick
    if (hits.size === 1) return [...hits][0]
    if (KNOWN_PORTS[want]) return KNOWN_PORTS[want]
  }
  return null
}

/** The three letters a port gives the BL number (OMSOH -> SOH). */
export function portPart(name: string | null | undefined, ports: PortRow[] = []): string | null {
  const code = portLocode(name, ports)
  return code ? code.slice(2) : null
}

/** The lane of a booking for its BL number, or what stops it. */
export function blLane(
  booking: { pol?: string | null; pod?: string | null },
  ports: PortRow[] = [],
): { pol: string; pod: string } | { problem: string } {
  const pol = portPart(booking.pol, ports)
  const pod = portPart(booking.pod, ports)
  const missing = [
    !pol ? 'port of loading "' + (booking.pol || 'blank') + '"' : null,
    !pod ? 'port of discharge "' + (booking.pod || 'blank') + '"' : null,
  ].filter(Boolean)
  if (missing.length)
    return {
      problem:
        'No UN/LOCODE found for the ' + missing.join(' and ') +
        '. Add the port with its code in Masters > Ports, or pick the master port on the booking, then add the BL.',
    }
  return { pol: pol!, pod: pod! }
}

export const KL_BL_NUMBER_RE = /^KL([A-Z]{3})([A-Z]{3})(\d{6})$/

export function formatKlBlNumber(pol: string, pod: string, n: number): string {
  return 'KL' + pol + pod + String(n).padStart(6, '0')
}

/**
 * Before a BL is issued: does its number still carry the booking's lane? A draft is numbered when it is added, so if the
 * ports were changed afterwards the number would name the wrong lane. Old-style numbers (KLMTD...) are not checked.
 */
export function blNumberLaneProblem(
  blNumber: string | null | undefined,
  booking: { pol?: string | null; pod?: string | null },
  ports: PortRow[] = [],
): string | null {
  const m = KL_BL_NUMBER_RE.exec(blNumber ?? '')
  if (!m) return null
  const lane = blLane(booking, ports)
  if ('problem' in lane) return lane.problem
  if (lane.pol !== m[1] || lane.pod !== m[2])
    return (
      'The BL number ' + blNumber + ' is for ' + m[1] + ' to ' + m[2] + ', but the booking now runs ' + lane.pol + ' to ' +
      lane.pod + '. Cancel this BL and add a new one so the number matches the ports.'
    )
  return null
}
