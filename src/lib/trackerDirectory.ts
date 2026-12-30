/**
 * The contact sheets of the Master Tracker as companies: who they are, where they sit, which ports they handle (Siddharth, 30 Dec: "make a database like the sales thingy").
 * Read from the sheets themselves, so a change in one is a change in the other. Pure; tested in tests/mylists/directory.test.mjs.
 */
export interface DirSheet { id: string; name: string; columns: string[]; rows: { id: string; pos: number; cells: string[] }[] }
export type Role = 'company' | 'office' | 'person' | 'phone' | 'email' | 'ports' | 'note'
export type Roles = Partial<Record<Role, number>>
export interface Contact { sheet: string; row: string; person: string; phone: string; email: string; office: string; /** the office as a port code or its own words */ at: string; ports: string; note: string }
export interface Lane { from: string; to: string; rates: { size: string; rate: string }[]; sheet: string }
export interface Company { key: string; name: string; sheets: string[]; contacts: Contact[]; offices: string[]; handles: string[]; lanes: Lane[] }

/** No real name: empty, in brackets like "[Company name illegible in PDF]", or without a letter or figure. */
export const unnamed = (s: string | null | undefined): boolean => { const x = (s ?? '').trim(); return !/[\p{L}\p{N}]/u.test(x) || /^[[(<]/.test(x) || /^(unnamed|unknown|no name|name not given|not known|n\/?a)$/i.test(x) }
/** A to Z, those without a name at the bottom. */
export const byName = (a: string, b: string): number => Number(unnamed(a)) - Number(unnamed(b)) || a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true })

const PORTS: [code: string, name: string, ...also: string[]][] = [
  ['NSA', 'Nhava Sheva / Mumbai', 'innsa', 'nhava sheva', 'jnpt', 'mumbai', 'navi mumbai'], ['MUN', 'Mundra', 'inmun', 'mundra'], ['HZA', 'Hazira', 'hz', 'inhza', 'hazira'], ['IXY', 'Kandla', 'inixy', 'kandla'], ['MAA', 'Chennai', 'inmaa', 'chennai'],
  ['BND', 'Bandar Abbas', 'irbnd', 'bandar abbas'], ['SOH', 'Sohar', 'omsoh', 'sohar'], ['JEA', 'Jebel Ali', 'aejea', 'jebel ali'], ['KLF', 'Khor Fakkan', 'aeklf', 'khor fakkan', 'khor al fakkan', 'khorfakkan'], ['FUJ', 'Fujairah', 'aefjr', 'fujairah'], ['KHL', 'Khalifa', 'aekhl', 'khalifa'],
  ['JED', 'Jeddah', 'sajed', 'jeddah'], ['DMM', 'Dammam', 'sadmm', 'dammam'], ['KAP', 'King Abdullah Port', 'sakac', 'king abdullah'], ['SOK', 'Sokhna', 'egsok', 'sokhna'], ['HMD', 'Hamad', 'qahmd', 'hamad'], ['AQJ', 'Aqaba', 'joaqj', 'aqaba'],
  ['MER', 'Mersin', 'trmer', 'mersin'], ['LTK', 'Lattakia', 'syltk', 'stlyk', 'lattakia'], ['PKG', 'Port Klang', 'mypkg', 'port klang'], ['SIN', 'Singapore', 'sgsin', 'singapore'], ['SHA', 'Shanghai', 'cnsha', 'shng', 'shanghai'], ['NGB', 'Ningbo', 'cnngb', 'ningbo'],
  ['PUS', 'Busan', 'krpus', 'busan'], ['TSN', 'Tianjin', 'cntsn', 'tianjin'], ['XMN', 'Xiamen', 'cnxmn', 'xiamen'], ['KHI', 'Karachi', 'pkkhi', 'karachi'],
]
const CODE = new Map(PORTS.flatMap(([c, , ...also]) => [c.toLowerCase(), ...also].map((x) => [x, c] as const))), NAME = new Map(PORTS.map(([c, n]) => [c, n]))
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** "Mumbai" and "INNSA" are NSA, "far-east" is Far East; what is not known stays in its own words. */
export const portOf = (s: string): string => { const x = plain(s); return CODE.get(x) ?? (x && x.length <= 3 ? x.toUpperCase() : x.replace(/(^| )\p{L}/gu, (l) => l.toUpperCase())) }
/** "Bandar Abbas" for BND; empty when the code says it already */
export const portName = (code: string): string => NAME.get(code) ?? ''
const several = (s: string) => [...new Set(s.split(/\s*(?:[,;/&\n]|\band\b)\s*/i).map(portOf).filter(Boolean))]
/** Ports named inside a sentence: known ones only. */
const inWords = (s: string) => { const x = ` ${plain(s)} `; return [...new Set([...CODE].filter(([w]) => x.includes(` ${w} `)).map(([, c]) => c))] }

export function rolesOf(columns: string[]): Roles | null {
  const r: Roles = {}, put = (k: Role, i: number) => { r[k] ??= i }
  columns.forEach((c, i) => {
    const x = plain(c)
    if (/^(line|carrier|vessel operator|operator|agent|agent name|company|company name)$/.test(x)) put('company', i)
    else if (/^(branch|office|pol|country|city|location|port)$/.test(x)) put('office', i)
    else if (/^(contact person|contact name|contact|person|name)$/.test(x)) put('person', i)
    else if (/mail/.test(x)) put('email', i)
    else if (/^(mobile|phone|number|contact no|contact number)( no| number)?$/.test(x)) put('phone', i)
    else if (/note|remark/.test(x)) put('note', i)
    else if (/^ports?\b|coverage|rotation/.test(x)) put('ports', i)
  })
  return r.company !== undefined && r.person !== undefined && (r.phone !== undefined || r.email !== undefined) ? r : null
}

/** "KMTC SHIPPING - MLO" and "KMTC Shipping" are one company; anything less alike stays apart. */
const keyOf = (s: string) => (unnamed(s) ? '' : plain(s.replace(/\s*[-(]\s*(mlo|nvo|nvocc)\s*\)?\s*$/i, '')))
const LANE = /^([a-z]{2,12})\s*[-–]\s*([a-z]{2,12}(?:\/[a-z]{2,12})*)$/i
const clean = (s: string) => s.replace(/\s*\(\d+\)$/, '').trim()
/** "20' (/TEU)" and "20' (2)" are 20' */
const sizeOf = (s: string) => { const x = clean(s); return /^20/.test(x) ? "20'" : /^40/.test(x) ? "40'" : /^ref/i.test(x) ? 'REF' : x }

/** Rates of a sheet laid out as "POL – POD | 20' | 40' | Line", as often as it stands beside or below each other, or with the lanes as column names and a size block for each. */
export function lanesOf(s: DirSheet): { line: string; lane: Lane }[] {
  const out: { line: string; lane: Lane }[] = []
  const put = (line: string, route: RegExpExecArray, rates: { size: string; rate: string }[]) => { for (const from of route[1].split('/')) for (const to of route[2].split('/')) out.push({ line, lane: { from: portOf(from), to: portOf(to), rates, sheet: s.name } }) }
  let blocks: { at: number; line: number; sizes: string[] }[] = []
  const heads = (cells: string[]) => cells.forEach((c, at) => {
    if (!/^pol\s*[-–]\s*pod/i.test(c.trim())) return
    const line = cells.findIndex((x, j) => j > at && j <= at + 6 && /^line\b/i.test(x.trim()))
    if (line > 0) blocks = [...blocks.filter((b) => b.line < at || b.at > line), { at, line, sizes: cells.slice(at + 1, line).map(sizeOf) }]
  })
  heads(s.columns)
  for (const { cells } of s.rows) {
    heads(cells)
    for (const b of blocks) {
      const route = LANE.exec((cells[b.at] ?? '').trim()), line = (cells[b.line] ?? '').trim()
      if (route && line && !/^pol$/i.test(route[1])) put(line, route, b.sizes.map((size, k) => ({ size, rate: (cells[b.at + 1 + k] ?? '').trim() })).filter((x) => x.rate))
    }
  }
  const routes = s.columns.map((c) => LANE.exec(clean(c))), n = routes.findIndex((r) => !r)
  if (n >= 2 && routes[0]) {
    const sizes = s.columns.slice(n + 1).map(sizeOf), wide = Math.floor(sizes.length / n)
    if (wide) for (const { cells } of s.rows) {
      const line = (cells[n] ?? '').trim()
      if (!/^\p{L}[^\d]*$/u.test(line)) continue
      for (let k = 0; k < n; k++) { const rates = sizes.slice(k * wide, (k + 1) * wide).map((size, j) => ({ size, rate: (cells[n + 1 + k * wide + j] ?? '').trim() })).filter((x) => /^\d/.test(x.rate)); if (rates.length) put(line, routes[k]!, rates) }
    }
  }
  return out
}

/** The way a rate sheet writes a line, where it is not the start of its name. */
const SHORT: Record<string, string> = { dpw: 'dp world', esl: 'emirates', anglog: 'anglo galleon' }

export function directory(sheets: DirSheet[]): Company[] {
  const all = new Map<string, Company>()
  const at = (name: string, key: string) => { let c = all.get(key); if (!c) all.set(key, (c = { key, name, sheets: [], contacts: [], offices: [], handles: [], lanes: [] })); return c }
  const add = (to: string[], ...v: string[]) => { for (const x of v) if (x && !to.includes(x)) to.push(x) }
  for (const s of sheets) {
    const r = rolesOf(s.columns)
    if (!r) continue
    const country = r.office !== undefined && plain(s.columns[r.office]) === 'country'
    let last: Company | null = null
    for (const row of [...s.rows].sort((a, b) => a.pos - b.pos)) {
      const of = (k: Role) => (r[k] === undefined ? '' : (row.cells[r[k]!] ?? '').trim()), name = of('company')
      if (name && plain(name) === plain(s.columns[r.company!])) continue // the headings once more
      const [person, phone, email, office, ports, note] = (['person', 'phone', 'email', 'office', 'ports', 'note'] as const).map(of)
      if (name) last = at(name, keyOf(name) || `row:${row.id}`)
      else if (!person && !phone && !email && !ports && !note) continue
      else if (!last || country) last = at('', `row:${row.id}`) // a sheet by country names every agent: a blank one is not the one above
      const c = last
      add(c.sheets, s.name)
      const spot = office ? portOf(office.split('/')[0]) : ''
      if (person || phone || email || office || ports || note) c.contacts.push({ sheet: s.id, row: row.id, person, phone, email, office, at: spot, ports, note })
      if (office) add(c.offices, ...office.split('/').map(portOf))
      if (ports) add(c.handles, ...several(ports))
      if (note) add(c.handles, ...inWords(note))
    }
  }
  for (const s of sheets) for (const { line, lane } of rolesOf(s.columns) ? [] : lanesOf(s)) {
    const k = keyOf(line), want = SHORT[k] ?? k, starts = [...all.values()].filter((c) => c.key.startsWith(`${want} `))
    const c = all.get(want) ?? (starts.length === 1 ? starts[0] : at(line, k))
    add(c.sheets, s.name); add(c.handles, lane.from, lane.to)
    if (!c.lanes.some((x) => x.from === lane.from && x.to === lane.to && JSON.stringify(x.rates) === JSON.stringify(lane.rates))) c.lanes.push(lane)
  }
  for (const c of all.values()) c.contacts.sort((a, b) => Number(unnamed(a.person)) - Number(unnamed(b.person)))
  return [...all.values()].sort((a, b) => byName(a.name, b.name))
}

/** Before a row goes: the row below that takes its company from it, which then needs the name itself. */
export function heir(s: DirSheet, row: string): { row: string; col: number; name: string } | null {
  const r = rolesOf(s.columns), rows = [...s.rows].sort((a, b) => a.pos - b.pos), i = rows.findIndex((x) => x.id === row)
  if (!r || i < 0) return null
  const name = (rows[i].cells[r.company!] ?? '').trim(), next = rows[i + 1]
  return name && next && !(next.cells[r.company!] ?? '').trim() && next.cells.some((x) => x.trim()) ? { row: next.id, col: r.company!, name } : null
}
export const mails = (s: string): string[] => s.match(/[^\s,;/<>()]+@[^\s,;/<>()]+/g) ?? []
export const phones = (s: string): string[] => s.split(/\s*[/;,]\s*/).filter((x) => /\d/.test(x))
