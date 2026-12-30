import { supabase } from './supabaseClient'

/** The consignee's factory bond (Siddharth, 30 Dec 2026): the DO of a Kinetic NVOCC import goes out only with the bond of that year in the customer's profile. The database decides (SQL 4067). */
export const BOND = 'factory_bond:'
export interface BondSeen { bond: boolean; year: boolean; name: boolean }

/** The years a bond may be uploaded for on an Indian day (YYYY-MM-DD): that year, and in December the next one too, as in the database. */
export function bondYears(today: string): number[] {
  const y = Number(today.slice(0, 4))
  return today.slice(5, 7) === '12' ? [y, y + 1] : [y]
}

const NOISE = /\b(m s|pvt|private|ltd|limited|llp|llc|inc|co|company|corp|corporation|the|and|of|india)\b/g
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ')

/** What the text of the file shows. The name counts when most of its words are there: a stamp or a poor scan can hide one. */
export function bondSeen(text: string, year: number, customer: string): BondSeen {
  const t = plain(text), yy = String(year).slice(2), words = plain(customer).replace(NOISE, ' ').split(' ').filter((w) => w.length > 1)
  const found = words.filter((w) => new RegExp(`\\b${w}\\b`).test(t)).length
  return {
    bond: /\bbond\b/.test(t),
    // 2027, 31/12/27, 2026-27
    year: new RegExp(`(^|\\D)${year}(\\D|$)|\\b\\d{1,2}\\s*[./-]\\s*(\\d{1,2}|[a-z]{3,9})\\s*[./-]\\s*${yy}(\\D|$)|\\b20\\d\\d\\s*[-/]\\s*${yy}(\\D|$)`, 'i').test(text),
    name: words.length > 0 && found > words.length / 2,
  }
}
export const notShown = (s: BondSeen, year: number): string => [!s.bond && 'the word "bond"', !s.year && `the year ${year}`, !s.name && 'the name of this customer'].filter(Boolean).join(', ')

/** The words of a PDF or a photo, scans too. '' when it cannot be read. */
export async function bondText(file: File, say?: (m: string) => void): Promise<string> {
  try {
    const { pdfLines, pdfPages } = await import('./blReader'), { readTdsPage } = await import('./tdsPage')
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return (await readTdsPage([file], say)).text
    const buf = await file.arrayBuffer(), typed = (await pdfLines(buf).catch(() => [])).map((l) => l.text).join('\n')
    return typed.replace(/[^A-Za-z]/g, '').length >= 40 ? typed : (await readTdsPage(await pdfPages(buf, 3), say)).text
  } catch { return '' }
}

/** Uploads a bond that was looked at. `reason`: an Admin keeps a file that does not show everything. Returns what went wrong, or null. */
export async function addBond(party: string, year: number, file: File, seen: BondSeen, reason: string | null): Promise<string | null> {
  const path = `${party}/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`
  const up = await supabase.storage.from('party-documents').upload(path, file)
  if (up.error) return up.error.message
  const { error } = await supabase.rpc('factory_bond_add', { p_party: party, p_year: year, p_path: path, p_seen: seen, p_reason: reason })
  return error?.message ?? null
}
