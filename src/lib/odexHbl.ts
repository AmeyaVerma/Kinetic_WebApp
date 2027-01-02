/**
 * ODeX's "HBL Upload" sheet for one import booking (30 Dec): one row per container, 78 columns, filled from the house BL as read. The master's number and date
 * come from the booking, because they say which master the house BL stands under. What the HBL does not print stays empty and is named, never guessed.
 *
 * In ODeX's own template the two state headings of the consignor (Q, R) and of the consignee (AD, AE) carry each other's name; the columns are filled by the
 * block they stand in. Pure: no app imports besides the BL readers.
 */
import { portOnBl, samePort, ctypeKey } from './blCompare.ts'
import { plain, type BlRead } from './blParse.ts'
import { boxExtras } from './blExtras.ts'
import { gstStateCodeFromName, gstStateName } from './invoiceCalc.ts'
import { excelDay, type Cell } from './xlsFill.ts'

export type Kind = 'text' | 'code' | 'date' | 'num' | 'pick'
export interface Field { key: string; col: number; label: string; max?: number; kind?: Kind; pick?: [value: string, label: string][]; /** ODeX needs it, or the manifest is wrong without it */ need?: boolean; group: Group; hint?: string }
export type Group = 'BLs and ports' | 'Consignor' | 'Consignee' | 'Notify party' | 'Cargo'
export type Values = Record<string, string>
export interface Box { no: string; values: Values }
export interface Sheet { head: Values; boxes: Box[]; notes: string[] }
/** What a person typed over the HBL: "csn" for a field of the BL, "ABCU1234567.tare" for one of a container. */
export type Typed = Record<string, string>

const NATURE: [string, string][] = [['C - Containerized', 'Containerized'], ['P - Packaged', 'Packaged'], ['CP - Part of Consignment is containerized and remaining are packaged but not containerized', 'Part containerized'], ['LB - Liquid Bulk', 'Liquid bulk'], ['DB - Dry Bulk', 'Dry bulk']]
export const PACKS: [string, string][] = ([['BLO', 'Blocks'], ['PKG', 'Packages'], ['PLT', 'Pallets'], ['CTN', 'Cartons'], ['BDL', 'Bundles'], ['BGS', 'Bags'], ['BOX', 'Boxes'], ['CRT', 'Crates'], ['CAS', 'Cases'], ['DRM', 'Drums'], ['BRL', 'Barrels'], ['BLS', 'Bales'], ['RLS', 'Rolls'], ['REL', 'Reels'], ['PCS', 'Pieces'], ['CLS', 'Coils'], ['LOS', 'Loose'], ['BLK', 'Bulk'], ['LOG', 'Logs'], ['CON', 'Container']] as [string, string][]).map(([c, n]) => [c, `${c}, ${n}`])
export const ISO: [string, string][] = ['2210 - 20GP', '4210 - 40GP', '4410 - 40HQ', '9410 - 45HQ', '2231 - 20RF', '4431 - 40RQ', '2261 - 20FL', '4261 - 40FL', '2251 - 20OT', '4251 - 40OT', '2270 - 20TK', '4270 - 40TK'].map((v) => [v, v])
const ISO_OF: Record<string, string> = { '20GP': '2210 - 20GP', '40GP': '4210 - 40GP', '40HC': '4410 - 40HQ', '45HC': '9410 - 45HQ', '20RF': '2231 - 20RF', '40RH': '4431 - 40RQ', '20FR': '2261 - 20FL', '40FR': '4261 - 40FL', '20OT': '2251 - 20OT', '40OT': '4251 - 40OT', '20TK': '2270 - 20TK', '40TK': '4270 - 40TK' }
export const SEALS: [string, string][] = [['BTSL', 'BTSL, bottle seal'], ['ESEAL', 'ESEAL, electronic seal'], ['OTH', 'OTH, other']]
const ITEMS: [string, string][] = [['OT', 'OT, other cargo'], ['GC', 'GC, government cargo'], ['UB', 'UB, unaccompanied baggage']]

const party = (p: string, group: Group, c0: number, need: { iec?: boolean; pan?: boolean }): Field[] => [
  { key: `${p}.name`, col: c0, label: 'Name', max: 70, need: true, group }, { key: `${p}.a1`, col: c0 + 1, label: 'Address 1', max: 35, need: true, group }, { key: `${p}.a2`, col: c0 + 2, label: 'Address 2', max: 35, group }, { key: `${p}.a3`, col: c0 + 3, label: 'Address 3', max: 35, group },
  { key: `${p}.city`, col: c0 + 4, label: 'City', max: 70, need: true, group }, { key: `${p}.state`, col: c0 + 5, label: 'State name (outside India)', max: 35, group }, { key: `${p}.statecode`, col: c0 + 6, label: 'State code (India)', max: 2, kind: 'code', group },
  { key: `${p}.country`, col: c0 + 7, label: 'Country code', max: 2, kind: 'code', need: true, group }, { key: `${p}.zip`, col: c0 + 8, label: 'ZIP or PIN', max: 9, group },
  ...(p === 'ntf' ? [] : [{ key: `${p}.iec`, col: c0 + 9, label: 'IEC', max: 10, kind: 'code' as Kind, need: need.iec, group }, { key: `${p}.gst`, col: c0 + 10, label: 'GST', max: 15, kind: 'code' as Kind, group }, { key: `${p}.pan`, col: c0 + 11, label: 'PAN', max: 15, kind: 'code' as Kind, need: need.pan, group }, { key: `${p}.email`, col: c0 + 12, label: 'Email', max: 100, group }]),
]
export const HEAD: Field[] = [
  { key: 'mbl', col: 0, label: 'MBL no.', max: 20, need: true, group: 'BLs and ports' }, { key: 'mbldate', col: 1, label: 'MBL date', kind: 'date', need: true, group: 'BLs and ports' },
  { key: 'hbl', col: 2, label: 'HBL no.', max: 20, need: true, group: 'BLs and ports' }, { key: 'hbldate', col: 3, label: 'HBL date', kind: 'date', need: true, group: 'BLs and ports' },
  { key: 'csn', col: 4, label: 'CSN no. of the MBL', max: 20, need: true, group: 'BLs and ports', hint: 'From the line' }, { key: 'nature', col: 5, label: 'Nature of cargo', kind: 'pick', pick: NATURE, need: true, group: 'BLs and ports' },
  { key: 'poa', col: 6, label: 'Port of acceptance', max: 6, kind: 'code', need: true, group: 'BLs and ports' }, { key: 'pol', col: 7, label: 'Port of loading', max: 6, kind: 'code', need: true, group: 'BLs and ports' },
  { key: 'pod', col: 8, label: 'Port of discharge', max: 6, kind: 'code', need: true, group: 'BLs and ports' }, { key: 'fpod', col: 9, label: 'Final destination', max: 10, kind: 'code', need: true, group: 'BLs and ports', hint: 'Port, ICD or 10-character CFS code' },
  { key: 'status', col: 10, label: 'Container status', kind: 'pick', pick: [['FCL', 'FCL'], ['LCL', 'LCL'], ['EMP', 'EMP, empty']], need: true, group: 'BLs and ports' },
  ...party('cnr', 'Consignor', 11, {}), ...party('cne', 'Consignee', 24, { iec: true, pan: true }),
  { key: 'ntf.pan', col: 37, label: 'PAN', max: 15, kind: 'code', need: true, group: 'Notify party' }, ...party('ntf', 'Notify party', 38, {}),
  { key: 'marks', col: 47, label: 'Marks and numbers', max: 512, need: true, group: 'Cargo' }, { key: 'desc', col: 48, label: 'Cargo description', max: 512, need: true, group: 'Cargo' },
  { key: 'value', col: 49, label: 'Invoice value', kind: 'num', need: true, group: 'Cargo', hint: 'Of the consignment' }, { key: 'cur', col: 50, label: 'Currency', max: 3, kind: 'code', need: true, group: 'Cargo' },
  { key: 'hs', col: 72, label: 'HS code', max: 10, kind: 'code', need: true, group: 'Cargo' }, { key: 'item', col: 73, label: 'Item description', max: 256, group: 'Cargo' }, { key: 'itemtype', col: 74, label: 'Item type', kind: 'pick', pick: ITEMS, group: 'Cargo' },
]
export const BOX: Omit<Field, 'group'>[] = [
  { key: 'iso', col: 57, label: 'Type', kind: 'pick', pick: ISO, need: true }, { key: 'pack', col: 52, label: 'Package', kind: 'pick', pick: PACKS, need: true }, { key: 'pkgs', col: 53, label: 'Packages', kind: 'num', need: true },
  { key: 'gross', col: 55, label: 'Gross kg', kind: 'num', need: true }, { key: 'net', col: 54, label: 'Net kg', kind: 'num' }, { key: 'tare', col: 56, label: 'Tare kg', kind: 'num' }, { key: 'cbm', col: 69, label: 'CBM', kind: 'num' },
  { key: 'seal', col: 67, label: 'Seal no.', max: 15, need: true }, { key: 'sealtype', col: 66, label: 'Seal type', kind: 'pick', pick: SEALS, need: true },
]
export const COLUMNS = 78

// ── reading the parties ─────────────────────────────────────────────────────────────────────────
const COUNTRY: [RegExp, string][] = ([['TURKEY|TURKIYE', 'TR'], ['INDIA', 'IN'], ['PORTUGAL', 'PT'], ['ITALY|ITALIA', 'IT'], ['GREECE', 'GR'], ['SPAIN|ESPANA', 'ES'], ['EGYPT', 'EG'], ['CHINA', 'CN'], ['HONG KONG', 'HK'], ['UNITED ARAB EMIRATES|U\\.?A\\.?E', 'AE'], ['OMAN', 'OM'], ['QATAR', 'QA'],
  ['SAUDI ARABIA', 'SA'], ['BAHRAIN', 'BH'], ['KUWAIT', 'KW'], ['IRAN', 'IR'], ['VIET ?NAM', 'VN'], ['BRAZIL|BRASIL', 'BR'], ['TUNISIA', 'TN'], ['MOROCCO', 'MA'], ['ALGERIA', 'DZ'], ['FRANCE', 'FR'], ['GERMANY', 'DE'], ['BELGIUM', 'BE'], ['NETHERLANDS', 'NL'], ['UNITED KINGDOM', 'GB'], ['U\\.?S\\.?A|UNITED STATES', 'US'],
  ['SINGAPORE', 'SG'], ['MALAYSIA', 'MY'], ['INDONESIA', 'ID'], ['THAILAND', 'TH'], ['SRI LANKA', 'LK'], ['BANGLADESH', 'BD'], ['PAKISTAN', 'PK'], ['NAMIBIA', 'NA'], ['SOUTH AFRICA', 'ZA'], ['ANGOLA', 'AO'], ['MADAGASCAR', 'MG'], ['NORWAY', 'NO'], ['CROATIA', 'HR'], ['ALBANIA', 'AL'], ['BULGARIA', 'BG'], ['ISRAEL', 'IL'], ['JORDAN', 'JO'], ['LEBANON', 'LB'], ['JAPAN', 'JP']] as [string, string][])
  .map(([p, c]) => [new RegExp(`(^|[^A-Z])(${p})(?=$|[^A-Z])`), c])
const TR_CITIES = 'ADANA ADIYAMAN AFYONKARAHISAR AFYON AGRI AKSARAY AMASYA ANKARA ANTALYA ARDAHAN ARTVIN AYDIN BALIKESIR BARTIN BATMAN BAYBURT BILECIK BINGOL BITLIS BOLU BURDUR BURSA CANAKKALE CANKIRI CORUM DENIZLI DIYARBAKIR DUZCE EDIRNE ELAZIG ERZINCAN ERZURUM ESKISEHIR GAZIANTEP GIRESUN GUMUSHANE HAKKARI HATAY IGDIR ISPARTA ISTANBUL IZMIR KAHRAMANMARAS KARABUK KARAMAN KARS KASTAMONU KAYSERI KILIS KIRIKKALE KIRKLARELI KIRSEHIR KOCAELI KONYA KUTAHYA MALATYA MANISA MARDIN MERSIN MUGLA MUS NEVSEHIR NIGDE ORDU OSMANIYE RIZE SAKARYA SAMSUN SANLIURFA SIIRT SINOP SIRNAK SIVAS TEKIRDAG TOKAT TRABZON TUNCELI USAK VAN YALOVA YOZGAT ZONGULDAK'.split(' ')
const IN_CITIES = ['MUMBAI', 'NAVI MUMBAI', 'THANE', 'PUNE', 'NAGPUR', 'NASHIK', 'SILVASSA', 'DAMAN', 'VAPI', 'UMBERGAON', 'VALSAD', 'SURAT', 'VADODARA', 'AHMEDABAD', 'RAJKOT', 'MORBI', 'GANDHIDHAM', 'KANDLA', 'MUNDRA', 'BHAVNAGAR', 'JAMNAGAR', 'JAIPUR', 'KISHANGARH', 'UDAIPUR', 'RAJSAMAND', 'JODHPUR', 'KOTA', 'AJMER', 'NEW DELHI', 'DELHI', 'GURUGRAM', 'GURGAON', 'FARIDABAD', 'NOIDA', 'GHAZIABAD', 'LUDHIANA', 'CHANDIGARH', 'BENGALURU', 'BANGALORE', 'HOSUR', 'CHENNAI', 'COIMBATORE', 'HYDERABAD', 'VISAKHAPATNAM', 'KOCHI', 'COCHIN', 'KOLKATA', 'INDORE', 'BHOPAL', 'GOA', 'LUCKNOW', 'KANPUR']
/** The state's GST code of a town, for an address that prints no state ("MUMBAI - 400034"). */
const STATE_OF: [string, string][] = [['27', 'MUMBAI|NAVI MUMBAI|THANE|PUNE|NAGPUR|NASHIK'], ['26', 'SILVASSA|DAMAN'], ['24', 'VAPI|UMBERGAON|VALSAD|SURAT|VADODARA|AHMEDABAD|RAJKOT|MORBI|GANDHIDHAM|KANDLA|MUNDRA|BHAVNAGAR|JAMNAGAR'], ['08', 'JAIPUR|KISHANGARH|UDAIPUR|RAJSAMAND|JODHPUR|KOTA|AJMER'], ['07', 'NEW DELHI|DELHI'], ['06', 'GURUGRAM|GURGAON|FARIDABAD'], ['09', 'NOIDA|GHAZIABAD|LUCKNOW|KANPUR'], ['03', 'LUDHIANA'], ['04', 'CHANDIGARH'], ['29', 'BENGALURU|BANGALORE'], ['33', 'HOSUR|CHENNAI|COIMBATORE'], ['36', 'HYDERABAD'], ['37', 'VISAKHAPATNAM'], ['32', 'KOCHI|COCHIN'], ['19', 'KOLKATA'], ['23', 'INDORE|BHOPAL'], ['30', 'GOA']]
const stateOf = (city: string) => STATE_OF.find(([, t]) => t.split('|').includes(city))?.[0] ?? ''
/** The printed letters as plain ones ("İHRACAT" as "IHRACAT"), dashes and quotes simple: ODeX takes letters and digits. */
const clean = (s: string) => plain(s).replace(/[–—]/g, '-').replace(/[’‘´`]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim()
const has = (t: string, word: string) => t.search(new RegExp(`(^|[^A-Z])${word}(?=$|[^A-Z])`))

/** A party as printed on the HBL, taken apart for ODeX's boxes. */
export function partyOf(block: string | null | undefined): Values {
  const v: Values = {}, lines = String(block ?? '').split('\n').map(clean).filter(Boolean)
  while (lines.length && HEADING.test(lines[0])) lines.shift()
  // the box ends where the next heading of the form begins
  const end = lines.findIndex((l, i) => i > 0 && /^\(\d{1,2}\)\s/.test(l)); if (end > 0) lines.length = end
  if (!lines.length) return v
  let name = lines.shift()!
  if (/^(TO (THE )?ORDER( OF)?|CONSIGNED TO.*)\s*:?$/i.test(name) && lines.length) name = `${name} ${lines.shift()!}`
  v.name = name.replace(/[,;]$/, '')
  // "…1Z6IEC :0389…": the next word run into the GST number
  let t = lines.join(' \n ').replace(/([A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z])(?=IEC|PAN|GST|TEL|MOB)/gi, '$1 ')
  const flat = () => t.replace(/\s*\n\s*/g, ' ')
  const take = (re: RegExp) => { const m = t.match(re); if (m) t = t.replace(m[0], ' '); return m }
  const mail = take(/(?:E-?\s?MAIL|MAIL)?\s*(?:ID|ADDRESS)?\s*[:.]?\s*([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i); if (mail) v.email = mail[1].toLowerCase()
  t = t.replace(/\S+@\S+\.\S+/g, ' ')
  // a GST number stands in one piece, or its two digits at the end of one line and the rest on the next
  const U = () => t.toUpperCase()
  const gst = U().match(/(\d{2})([A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b/), split = gst ? null : U().match(/GST(?:IN)?[^0-9A-Z]*(?:NO|NUMBER)?[^0-9A-Z]*(\d{2})\b[^0-9]{0,40}?\b([A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b/)
  const g = gst ?? split; if (g) v.gst = g[1] + g[2]
  const iec = U().match(/\bI\.?E\.?C\b[^0-9A-Z]*(?:CODE|NO|NUMBER)?[^0-9A-Z]*(\d{10}|[A-Z]{5}\s?\d{4}\s?[A-Z])(?![0-9A-Z])/); if (iec) v.iec = iec[1].replace(/\s/g, '')
  const pan = U().match(/\bPAN\b\s*(?:NO|NUMBER|N)?[^0-9A-Z]*([A-Z]{5}\s?\d{4}\s?[A-Z])(?![0-9A-Z])/); v.pan = v.gst ? v.gst.slice(2, 12) : pan ? pan[1].replace(/\s/g, '') : ''
  // the address is what stands before and between these numbers
  if (split) t = t.replace(new RegExp(split[2], 'i'), ' ')
  t = t.replace(/\bGST(?:IN)?\b[^0-9A-Z\n]*(?:NO|NUMBER)?[^0-9A-Z\n]*(\d{2}[A-Z]{5}\w{8}|\d{2}(?!\d))?/gi, ' ').replace(/\bI\.?E\.?C\b[^0-9A-Z]*(?:CODE|NO|NUMBER)?[^0-9A-Z]*(\d{10}|[A-Z]{5}\s?\d{4}\s?[A-Z])?/gi, ' ')
    .replace(/\bPAN\b\s*(?:NO|NUMBER|N)?[^0-9A-Z]*([A-Z]{4,5}\s?\d{1,4}\s?[A-Z]?)?\*?/gi, ' ').replace(/\bTAN\b\s*:?\s*[A-Z]{4}\d{5}[A-Z]/gi, ' ').replace(/\b(MERSIS|VERGI|TIC\.? ?SIC|TAX)\b[^\n]*/gi, ' ')
    .replace(/\bPT\d{9}\b/g, ' ').replace(/\b(SWIFT|IFSC|MICR|ACCOUNT|A\/C)\b[^\n]*(\n\s*[A-Z0-9]{8,}(?=\s*(\n|$)))?/gi, ' ').replace(/\b(TEL|FAX|MOB|MOBILE|PHONE|PH|GSM)\b\.?\s*:?\s*[-+()\d\s/.]{6,}/gi, ' ').replace(/(^|\n)\s*\+?[\d\s()-]{9,}(?=\s*(\n|$))/g, ' ').replace(/\b(DRAFT|COPY)\b\s*-?\s*(NON)?\s*NEGOTIABLE/gi, ' ').replace(/\bE-?MAIL\s*(ID)?\s*:?/gi, ' ').replace(/\bAD+RESS?\s*:/gi, ' ').replace(/\*/g, ' ')
  // what is left of a number whose heading stood on another line, and phone numbers under other names
  t = t.replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/gi, ' ').replace(/\b(CONTACT|BANKERS|TEL|PHONE|MOB)\b\s*\.?\s*(NO|NUMBER)?\s*\.?\s*[:-]*\s*\+?[\d\s()/-]{7,}/gi, ' ').replace(/(^|\s)'(?=\s|$)/g, ' ')
  if (split) t = t.replace(new RegExp(`\\bNO\\s*:?\\s*${split[1]}\\b`, 'i'), ' ')
  const T = flat().toUpperCase()
  const cn = COUNTRY.filter(([re]) => re.test(T)).map(([, c]) => c)
  // "SILVASAA" and "AFYON" are the same towns printed another way
  const last = (list: string[]) => list.map((c) => ({ c, i: has(T, c) < 0 ? -1 : T.lastIndexOf(c) })).filter((x) => x.i >= 0).sort((a, b) => b.i - a.i || b.c.length - a.c.length)[0]?.c ?? ''
  const tr = last(TR_CITIES), ind = last(IN_CITIES) || (/SILVAS+A+/.test(T) ? 'SILVASSA' : '')
  const pin = (T.match(/(?:^|[^\d])([1-9]\d{2})\s?(\d{3})(?!\d)/g) ?? []).map((x) => x.replace(/\D/g, '')).filter((x) => x.length === 6).pop() ?? ''
  v.country = v.gst || cn.includes('IN') || (ind && pin && !cn.length) ? 'IN' : cn[0] ?? (tr && /\b(MAH|MAHALLESI|CAD|CADDESI|SOK|SK|SAN|TIC|STI|A\.S)\b/.test(`${v.name} ${T}`.toUpperCase()) ? 'TR' : '')
  if (v.country === 'IN') {
    v.city = ind; v.statecode = v.gst?.slice(0, 2) ?? Array.from({ length: 38 }, (_, i) => gstStateName(String(i + 1).padStart(2, '0'))).map((n) => (n && T.includes(n.toUpperCase()) ? gstStateCodeFromName(n) : null)).find(Boolean) ?? (/HAVELI|DAMAN|\bDIU\b/.test(T) ? '26' : stateOf(ind))
    v.zip = pin
  } else if (v.country === 'TR') {
    v.city = tr; v.state = tr === 'AFYON' ? 'AFYONKARAHISAR' : tr
    v.zip = (T.match(/(?<![\d:.])(?!00000)\d{5}(?!\d)/g) ?? []).pop() ?? ''
  } else if (v.country === 'PT') { const m = T.match(/\b(\d{4}-\d{3})\s+([A-Z ]+?)\s*(?=,|PORTUGAL|$)/); v.zip = m?.[1] ?? ''; v.city = m?.[2] ?? '' }
  const wrap = (words: string[]) => {
    const out: string[] = ['']
    for (const w of words) { const cur = out[out.length - 1]; if (!cur) out[out.length - 1] = w; else if (`${cur} ${w}`.length <= 35) out[out.length - 1] = `${cur} ${w}`; else out.push(w) }
    return out
  }
  let line = flat()
  const tidy = () => line.replace(/\s+([,;.])/g, '$1').replace(/([,;:/-])(?:\s*[,;])+/g, '$1').replace(/\s+/g, ' ').replace(/^[\s,;:/.-]+|[\s,;:/-]+$/g, '').split(' ').filter(Boolean)
  let words = tidy(), out = wrap(words)
  // ODeX gives an address three lines of 35. What has a box of its own (country, PIN, state) leaves the end of a longer one first
  const own = new RegExp(`^(INDIA|TURKEY|TURKIYE|${v.zip || 'INDIA'}|${(gstStateName(v.statecode) ?? 'INDIA').toUpperCase()}|-)$`)
  while (out.length > 3 && words.length && own.test(words[words.length - 1].toUpperCase().replace(/[,.]/g, ''))) { words.pop(); out = wrap(words) }
  // still too long: the territory, the PIN and the town go too, as each has its own box on the sheet
  const boxed = v.country === 'IN' ? [/\(?\s*U\.?\s?T\.?\s*OF\s+DADRA\s*&\s*NAGAR\s+HAVELI\s*\)?\s*,?\.?/i, ...(v.zip ? [new RegExp(`[-\\s]*\\b${v.zip.slice(0, 3)}\\s?${v.zip.slice(3)}\\b`)] : []), /[\s,]*\bINDIA\b\s*\.?/i, ...(v.city ? [new RegExp(`[\\s,]*\\b${v.city}\\b[\\s,.]*$`, 'i')] : [])] : []
  line = words.join(' ')
  for (const re of boxed) { if (out.length <= 3) break; line = line.replace(re, ' '); words = tidy(); out = wrap(words) }
  v.a1 = out[0] ?? ''; v.a2 = out[1] ?? ''; v.a3 = out.slice(2).join(' ')
  return v
}

/** A heading of the form that was read into a party's box. */
const HEADING = /^(CONSIGNEE|NOTIFY (PARTY|ADDRESS)|SHIPPER|CONSIGNOR)\b\s*(\(.*|:)?$/i
const ID_CELL = /\b(IEC|GST(IN)?|PAN|E-?\s?MAIL|TEL|MOB|CONTACT)\b|@|^\d{2}[A-Z]{5}\d{4}[A-Z]/i
const cells = (l: string) => l.trim().split(/\s{2,}/)

/** A party's box with what its form prints outside it: the lines carried on with "*" to another box, or the IEC, PAN, GST and mail lines right under it. */
function whole(block: string | null | undefined, text: string): string | null | undefined {
  if (!block) return block
  const all = text.split('\n'), own = String(block).trim(), extra: string[] = []
  const star = /\*$/.test(own) ? all.findIndex((l) => /^\s*\*/.test(l)) : -1
  if (star >= 0) {
    // what follows the "*" shares its lines with the vessel and the ports: of those only the numbers, phone and mail are the party's
    extra.push(all[star])
    for (let i = star + 1; i < Math.min(all.length, star + 8) && !/^\s*PORT OF DISCHARGE/i.test(all[i]); i++) extra.push(...cells(all[i]).filter((c) => ID_CELL.test(c)))
  }
  const end = own.split('\n').pop()!.trim(), at = all.findIndex((l) => l.includes(end))
  for (let i = at + 1; star < 0 && at >= 0 && i < Math.min(all.length, at + 5) && /^\s*(IEC|GST|PAN|MOB|TEL|E-?MAIL)/i.test(all[i]); i++) { const c = cells(all[i])[0]; if (!own.includes(c)) extra.push(c) }
  return [own, ...extra].join('\n')
}

/** The lines under a heading of the form, its left column only, up to the next heading. */
function under(text: string, head: RegExp, stop: RegExp): string {
  const all = text.split('\n'), at = all.findIndex((l) => head.test(l.trim())), out: string[] = []
  for (let i = at + 1; at >= 0 && i < Math.min(all.length, at + 14) && !stop.test(all[i].trim()); i++) { const c = cells(all[i])[0]; if (c && !/^(BILL OF LADING|ORIGINAL( BILL REQUIRED.*)?|(\*+ )?(DRAFT|COPY)\b.*|PH:.*)$/i.test(c)) out.push(c) }
  return out.join('\n')
}
const NEXT = /^(RECEIVED BY|NOTIFY|CONSIGNEE|CONSIGNED|VESSEL|PRE-?CARRIAGE|PORT OF|OCEAN VESSEL|ANY LOCAL)/i
/** The consignee's and notify party's boxes. A form without headings prints the two under the shipper, so a reader may bring none, or one's lines as the other's. */
function partiesOf(read: BlRead): { cnr: string; cne: string; ntf: string } {
  const text = read._text ?? '', all = text.split('\n'), first = (b: string) => b.split('\n')[0]?.trim() ?? ''
  let cnr = String(read.shipper_block ?? read.shipper ?? ''), cne = String(read.consignee_block ?? read.consignee ?? ''), ntf = String(read.notify_block ?? read.notify_party ?? '')
  if (cnr && !cnr.trim().includes('\n')) { const u = under(text, /^(SHIPPER|CONSIGNOR)\b/i, NEXT); if (u.startsWith(first(cnr)) && u.includes('\n')) cnr = u }
  if (/^NOTIFY\b/i.test(first(cne))) cne = under(text, /^CONSIGNEE\b/i, NEXT)
  if (/^CONSIGNEE\b/i.test(first(ntf))) { const u = under(text, /^NOTIFY\b/i, NEXT); ntf = /\bSAME\s+AS\b/i.test(u) || !u ? 'SAME AS CONSIGNEE' : ntf }
  // "TO ORDER" on a line of its own above the bank
  if (cne) { const at = all.findIndex((l) => l.trim().startsWith(first(cne))); if (at > 0 && /^TO (THE )?ORDER( OF)?$/i.test(all[at - 1].trim())) cne = `${all[at - 1].trim()}\n${cne}` }
  if (!cne && !ntf && cnr) {
    const from = all.findIndex((l) => l.trim().startsWith(String(cnr).trim().split('\n').pop()!.trim())), to = all.findIndex((l, i) => i > from && /AGENT AT THE PORT|APPLY TO|DELIVERY AGENT/i.test(l))
    const left = from >= 0 && to > from ? all.slice(from + 1, to).map((l) => cells(l)[0]) : [], order = left.findIndex((l) => /^TO (THE )?ORDER\b/i.test(l))
    const firm = left.findIndex((l, i) => i > order && /\b(LTD|LIMITED|LLP|PVT|INDUSTRIES|ENTERPRISES?|MARBLES?|GRANITES?)\b\.?$/i.test(l) && !/LOJISTIK|DENIZCILIK|TASIMACILIK/i.test(l))
    if (order >= 0 && firm > order) { cne = left.slice(order, firm).filter((l) => !/LOJISTIK|^TICARET LTD|^KAZIM/i.test(l)).join('\n'); ntf = left.slice(firm).join('\n') }
  }
  return { cnr, cne, ntf }
}

const PACK_WORD: [RegExp, string][] = [[/^BLOCKS?$/, 'BLO'], [/^(PKGS?|PACKAGES?)$/, 'PKG'], [/^(PLTS?|PALLETS?)$/, 'PLT'], [/^(CTNS?|CARTONS?)$/, 'CTN'], [/^BUNDLES?$/, 'BDL'], [/^BAGS?$/, 'BGS'], [/^BOX(ES)?$/, 'BOX'], [/^CRATES?$/, 'CRT'], [/^CASES?$/, 'CAS'], [/^DRUMS?$/, 'DRM'], [/^BALES?$/, 'BLS'], [/^ROLLS?$/, 'RLS'], [/^(PCS|PIECES?)$/, 'PCS']]
export const packCode = (w: string | null | undefined) => PACK_WORD.find(([re]) => re.test(String(w ?? '').trim().toUpperCase()))?.[1] ?? ''
const WORDS = 'BLOCKS?|PKGS?|PACKAGES?|PALLETS?|PLTS?|CARTONS?|CTNS?|BUNDLES?|BAGS?|BOXES|CRATES?|CASES?|DRUMS?|BALES?|ROLLS?|PCS|PIECES?'

/** The goods as printed: in a container's row, beside the marks, or on the line over the HS code. */
export function goodsOf(text: string): string {
  const lines = text.split('\n').map(clean)
  const ok = (s: string) => /[A-Z]{4}/i.test(s) && !/CONTAINER|TOTAL|SEAL|ATTACHED|FREIGHT|FREE TIME|SAID TO|WEIGHT|SHIPPER|NEGOTIABLE|PACKAGES AND|DESCRIPTION/i.test(s)
  const tidy = (s: string) => s.replace(new RegExp(`^.*?\\b\\d+\\s*(?:${WORDS})\\b\\s*`, 'i'), '').replace(/^(N\/M|N\.M\.)\s+/i, '').replace(/\s+[\d.,]+\s*(KGS?|KGY)?(\s+[\d.,]+\s*(CBM|M3)?)?$/i, '').trim()
  for (const l of lines) if (/\b[A-Z]{3}[UJZ]\s?\d{6}\s?-?\d\b/.test(l)) { const m = l.match(new RegExp(`\\b\\d+\\s*(?:${WORDS})\\s+([A-Z].*)$`, 'i')); if (m && ok(tidy(m[1]))) return tidy(m[1]) }
  const hs = lines.findIndex((l) => /\bH\.?T?\.?S\.?\s*(CODE|NO)?\s*[:.]?\s*\d{4}/i.test(l))
  for (let i = hs - 1; i >= Math.max(0, hs - 4); i--) { const s = tidy(lines[i]); if (ok(s)) return s }
  return ''
}

export interface PortRow { name: string; code: string | null }
/** The codes Indian customs gives the ports and depots, which ODeX asks for (six characters). Abroad it is the port's own five-letter code. */
const IN_PORTS: [string, string][] = [['ICD TUMB', 'INSAJ6'], ['TUMB', 'INSAJ6'], ['NHAVA SHEVA', 'INNSA1'], ['NHEVA SHEVA', 'INNSA1'], ['JAWAHARLAL NEHRU', 'INNSA1'], ['HAZIRA', 'INHZA1'], ['MUNDRA', 'INMUN1']]
export function portCode(name: string | null | undefined, ports: PortRow[]): string {
  const n = clean(String(name ?? '')).toUpperCase(); if (!n) return ''
  const own = IN_PORTS.find(([w]) => n.includes(w)); if (own) return own[1]
  return ports.find((p) => p.code && !p.code.startsWith('IN') && samePort(p.name, n))?.code ?? ''
}

export interface BookingPart { mblNo: string | null; mblDate: string | null; hblNo: string | null; hblDate: string | null; pol: string | null; pod: string | null; fpod: string | null; mode: string | null; boxes: (string | null)[] }
const kg = (v: string | null | undefined) => { const n = Number(String(v ?? '').replace(/,/g, '')); return n > 0 ? String(n) : '' }

/** Everything the HBL prints, in ODeX's fields. `notes` say what a person has to look at. */
export function sheetOf(read: BlRead, b: BookingPart, ports: PortRow[]): Sheet {
  const text = read._text ?? '', notes: string[] = [], head: Values = {}
  const put = (p: string, v: Values) => { for (const [k, x] of Object.entries(v)) if (x) head[`${p}.${k}`] = x }
  const on = partiesOf(read), same = /\bSAME\s+AS\b/i.test(on.ntf)
  put('cnr', partyOf(on.cnr)); put('cne', partyOf(whole(on.cne, text))); put('ntf', partyOf(whole(same ? on.cne : on.ntf, text)))
  // the same firm in both boxes: what one prints counts for the other
  if (head['ntf.name'] && head['ntf.name'] === head['cne.name']) for (const [a, b] of [['ntf', 'cne'], ['cne', 'ntf']]) for (const k of ['iec', 'gst', 'pan', 'email', 'statecode', 'city', 'zip']) if (!head[`${a}.${k}`] && head[`${b}.${k}`]) head[`${a}.${k}`] = head[`${b}.${k}`]
  // made out to a bank or to order: the importer is the notify party, and its numbers fill the consignee's columns (siddharth, 2 Jan)
  if (/^TO (THE )?ORDER|\bBANK\b/i.test(head['cne.name'] ?? '')) {
    const took = (['iec', 'gst', 'pan', 'email'] as const).filter((k) => !head[`cne.${k}`] && head[`ntf.${k}`])
    for (const k of took) head[`cne.${k}`] = head[`ntf.${k}`]
    notes.push(took.length ? `The HBL is made to order or to a bank. The consignee's ${took.map((k) => (k === 'email' ? 'email' : k.toUpperCase())).join(', ')} ${took.length > 1 ? 'are' : 'is'} the importer's, from the notify party.` : 'The HBL is made to order or to a bank, and prints no IEC, GST or PAN for the importer either. Type them in.')
  }
  for (const k of ['iec', 'gst', 'email']) delete head[`ntf.${k}`] // the sheet has no box for them

  const mbl = (b.mblNo ?? '').trim()
  Object.assign(head, { mbl, mbldate: b.mblDate?.slice(0, 10) ?? '', hbl: (read.bl_no ?? b.hblNo ?? '').trim(), hbldate: (read.bl_date ?? b.hblDate ?? '').slice(0, 10), nature: NATURE[0][0], status: /LCL/i.test(b.mode ?? '') ? 'LCL' : 'FCL' })
  // a port the reader could not place is looked for anywhere on the HBL, by the booking's own name for it
  const seen = (p: string | null | undefined, book: string | null) => portCode(p, ports) || (book && portOnBl(read, book) ? portCode(book, ports) : '')
  head.pol = seen(read.pol, b.pol); head.poa = head.pol; head.pod = seen(read.pod, b.pod)
  // the port of loading the reader missed: the one port abroad that stands in a box of its own
  if (!head.pol && /^IN/.test(head.pod)) { const own = new Set(text.split('\n').flatMap(cells).map((c) => ports.find((p) => p.code && !p.code.startsWith('IN') && clean(p.name).toUpperCase() === clean(c).toUpperCase())?.code).filter(Boolean)); if (own.size === 1) head.pol = head.poa = [...own][0]! }
  const inland = !!b.fpod && !samePort(b.fpod, b.pod ?? ''), depot = inland ? clean(b.fpod!).toUpperCase().replace(/^ICD\s+/, '') : ''
  // "TUMB,INDIA" in the box for the place of delivery is the booking's ICD TUMB
  const final = seen(read.fpod, inland ? b.fpod : null) || (depot && text.split('\n').flatMap(cells).some((c) => new RegExp(`^(ICD\\s+)?${depot.replace(/[^A-Z0-9 ]/g, '.')}\\s*(,|-|$)`).test(clean(c).toUpperCase())) ? portCode(b.fpod, ports) : '')
  head.fpod = final || (inland ? '' : head.pod)
  if (inland && !final) notes.push(`The HBL does not print ${b.fpod} as the place of delivery, and the booking has it as the final destination.`)
  head.marks = /(^|\s)N\s?\/\s?M(\s|$)/m.test(text) ? 'N/M' : /AS PER ATTACHED LIST/i.test(text) ? 'AS PER ATTACHED LIST' : ''
  head.desc = goodsOf(text); head.item = head.desc.slice(0, 256); head.itemtype = 'OT'
  // the code ends with its line, and customs' own is at most ten long ("251512000000" is 2515120000)
  const hs = clean(text.split('\n').find((l) => /\bH\.?T?\.?S\.?\s*(CODE|NO)?\s*[:.]?\s*\d{4}/i.test(l)) ?? '').match(/\bH\.?T?\.?S\.?\s*(?:CODE|NO)?\s*[:.]?\s*(\d[\d. ]{3,15})/i)?.[1].replace(/\D/g, '')
  head.hs = hs?.slice(0, 10) ?? ''

  const extra = boxExtras(read), unit = packCode(read.package_type)
  const boxes = (read.containers ?? []).filter((c) => c.valid !== false).map((c) => {
    const row = text.toUpperCase().split('\n').find((l) => l.replace(/\s/g, '').includes(c.no)) ?? '', word = row.match(new RegExp(`\\b\\d+\\s*(${WORDS})\\b`))?.[1]
    const x = extra.get(c.no)
    return { no: c.no, values: { iso: ISO_OF[ctypeKey(c.type)] ?? '', pack: packCode(word) || unit, pkgs: kg(c.packages), gross: kg(c.gross_kg), net: kg(c.net_kg), tare: x?.tare_kg ?? '', cbm: x?.cbm ?? '', seal: (c.seal ?? '').replace(/\s/g, ''), sealtype: '' } }
  })
  const mine = b.boxes.map((n) => String(n ?? '').replace(/\s/g, '').toUpperCase()).filter(Boolean), printed = boxes.map((x) => x.no)
  const less = mine.filter((n) => !printed.includes(n)), more = printed.filter((n) => !mine.includes(n))
  if (less.length) notes.push(`On the booking but not read on the HBL: ${less.join(', ')}.`)
  if (more.length) notes.push(`On the HBL but not on the booking: ${more.join(', ')}.`)
  return { head, boxes, notes }
}

/** The sheet with what a person typed laid over it. */
export function withTyped(s: Sheet, typed: Typed): Sheet {
  const head = { ...s.head }, boxes = s.boxes.map((b) => ({ ...b, values: { ...b.values } }))
  for (const [k, v] of Object.entries(typed)) {
    const at = k.match(/^([A-Z]{4}\d{7})\.(\w+)$/)
    if (!at) head[k] = v
    else { const b = boxes.find((x) => x.no === at[1]); if (b) b.values[at[2]] = v }
  }
  return { ...s, head, boxes }
}

export interface Gap { key: string; label: string; why: 'empty' | 'long' | 'wrong' }
const bad = (f: Pick<Field, 'kind' | 'max' | 'need'>, v: string): Gap['why'] | null => !v ? (f.need ? 'empty' : null) : f.max && v.length > f.max ? 'long' : (f.kind === 'num' && !(Number(v.replace(/,/g, '')) >= 0)) || (f.kind === 'date' && !/^\d{4}-\d\d-\d\d$/.test(v)) ? 'wrong' : null
/** What is still empty, too long for ODeX, or no number. A state is asked for by the country: India's code, elsewhere the name. */
export function gapsOf(s: Sheet): Gap[] {
  const out: Gap[] = []
  for (const f of HEAD) {
    const p = f.key.match(/^(cnr|cne|ntf)\.(state|statecode)$/), india = p && s.head[`${p[1]}.country`] === 'IN'
    const need = f.need || !!(p && s.head[`${p[1]}.country`] && (p[2] === 'statecode' ? india : !india))
    const why = bad({ ...f, need }, s.head[f.key] ?? '') ?? (f.key === 'hs' && !/^\d{6,10}$/.test(s.head.hs) ? 'wrong' : null)
    if (why) out.push({ key: f.key, label: /^(cnr|cne|ntf)\./.test(f.key) ? `${f.group}: ${f.label}` : f.label, why })
  }
  for (const f of BOX) for (const b of s.boxes) { const why = bad(f, b.values[f.key] ?? ''); if (why) out.push({ key: `${b.no}.${f.key}`, label: `${f.label} of ${b.no}`, why }) }
  return out
}

/** The rows as ODeX's columns take them. */
export function rowsOf(s: Sheet): Cell[][] {
  const cell = (f: Pick<Field, 'kind' | 'max'>, v: string | undefined): Cell => { if (!v) return null; if (f.kind === 'date') return /^\d{4}-\d\d-\d\d$/.test(v) ? excelDay(v) : null; if (f.kind === 'num') { const n = Number(v.replace(/,/g, '')); return Number.isFinite(n) ? n : null } return clean(v).slice(0, f.max ?? 4000) }
  return s.boxes.map((b) => {
    const row: Cell[] = Array(COLUMNS).fill(null)
    for (const f of HEAD) row[f.col] = cell(f, s.head[f.key])
    for (const f of BOX) row[f.col] = cell(f, b.values[f.key])
    row[51] = b.no; row[65] = 'N'
    return row
  })
}
