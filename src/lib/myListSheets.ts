/** The sheets of an Excel as lists (My page, Tracker). Pure; tested in tests/mylists/sheets.test.mjs. */
export type ImportSheet = { name: string; heading: string; columns: string[]; rows: string[][] }

/** A cell as words: dates DD/MM/YYYY, numbers without the noise of the file (0.30000000000000004 is 0.3). */
export function cellText(v: unknown): string {
  if (v == null) return ''
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return ''
    const p = (n: number) => String(n).padStart(2, '0'), day = `${p(v.getUTCDate())}/${p(v.getUTCMonth() + 1)}/${v.getUTCFullYear()}`
    return v.getUTCHours() || v.getUTCMinutes() ? `${day} ${p(v.getUTCHours())}:${p(v.getUTCMinutes())}` : day
  }
  if (typeof v === 'number') return Number.isFinite(v) ? String(Number(v.toPrecision(15))) : ''
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  return String(v).trim()
}

/** One sheet. The column names are the first row that fills at least half of the columns; a title above it is kept as the heading. Null for an empty sheet. */
export function toSheet(name: string, data: unknown[][]): ImportSheet | null {
  const all = data.map((r) => r.map(cellText))
  // columns with nothing in them at the right side of the sheet do not count
  const width = Math.max(0, ...all.map((r) => r.reduce((w, x, j) => (x ? j + 1 : w), 0)))
  if (!width) return null
  const filled = (r: string[]) => r.filter(Boolean).length
  const most = Math.max(...all.slice(0, 40).map(filled)), first = all.findIndex((r) => filled(r) >= Math.max(1, Math.ceil(most / 2)))
  const head = Math.max(0, first), used = new Map<string, number>()
  const columns = Array.from({ length: width }, (_, j) => {
    const c = all[head]?.[j] || `Column ${j + 1}`, n = (used.get(c) ?? 0) + 1
    used.set(c, n)
    return n > 1 ? `${c} (${n})` : c
  })
  const rows = all.slice(head + 1).filter(filled).map((r) => Array.from({ length: width }, (_, j) => r[j] ?? ''))
  return { name: name.trim().slice(0, 80) || 'Sheet', heading: all.slice(0, head).filter(filled).map((r) => r.filter(Boolean).join('  ')).join('\n'), columns, rows }
}

export type SheetCustomer = { company: string; people: { name: string; designation: string; phone: string; email: string; state: string }[]; offices: string[]; lanes: string[]; details: { label: string; value: string }[]; remark: string }
type Part = 'company' | 'name' | 'designation' | 'phone' | 'email' | 'office' | 'lane' | 'remark' | 'no' | ''
const partOf = (c: string): Part => {
  const x = c.toLowerCase().replace(/[^a-z#]+/g, ' ').trim()
  return /^(#|no|sr|sr no|s no)$/.test(x) ? 'no' : /^(company|customer|client)( name)?$/.test(x) ? 'company' : /^(contact person|contact|person|contact name|poc)$/.test(x) ? 'name' : /^(role|designation|position|post)$/.test(x) ? 'designation'
    : /^(number|phone|mobile|contact number|contact no|phone no|mobile no|phone number|mobile number)$/.test(x) ? 'phone' : /^(e ?mail|mail)( id| address)?$/.test(x) ? 'email' : /^(office |company )?(address|location)$/.test(x) ? 'office'
      : /^(ports?|lanes?|important lanes|sectors?)$/.test(x) ? 'lane' : /^(remarks?|notes?|comments?)$/.test(x) ? 'remark' : ''
}
/** "Asha Rao - Pricing" and "Asha Rao (Director)" are a name and a designation. */
const nameAndPost = (s: string): [string, string] => { const m = /^(.+?)\s+-\s*(.+)$/.exec(s) ?? /^([^(]+?)\s*\(([^()]+)\)$/.exec(s); return m ? [m[1].trim(), m[2].trim()] : [s.replace(/\s+-$/, '').trim(), ''] }

/**
 * The customers of a customer sheet: one with a company column and a contact, phone or mail column. Null for any other sheet.
 * A row without a company, or with the same company and no number of its own, is one more person of the customer above it.
 * Every other column is kept under its own name, so nothing on the sheet is lost.
 */
export function toCustomers(s: ImportSheet): SheetCustomer[] | null {
  const parts = s.columns.map(partOf), has = (p: Part) => parts.includes(p)
  if (!has('company') || !(has('name') || has('phone') || has('email'))) return null
  const out: SheetCustomer[] = [], add = (to: string[], v: string) => { if (v && !to.some((x) => x.toLowerCase() === v.toLowerCase())) to.push(v) }
  for (const r of s.rows) {
    const of = (p: Part) => r.filter((v, j) => parts[j] === p && v).join(' / ')
    let c = out.at(-1)
    const company = of('company').slice(0, 160)
    if (company && !(c && !of('no') && c.company.toLowerCase() === company.toLowerCase())) out.push(c = { company, people: [], offices: [], lanes: [], details: [], remark: '' })
    if (!company && !r.some((v, j) => v && parts[j] !== 'no')) continue
    if (!c) out.push(c = { company: 'No company name', people: [], offices: [], lanes: [], details: [], remark: '' })
    const [name, post] = nameAndPost(of('name')), p = { name, designation: of('designation') || post, phone: of('phone'), email: of('email'), state: '' }
    if (of('designation') && post) p.name = of('name')
    if (Object.values(p).some(Boolean)) c.people.push(p)
    add(c.offices, of('office')); add(c.lanes, of('lane'))
    const words = of('remark')
    if (words && !c.remark.split('\n').includes(words)) c.remark = c.remark ? `${c.remark}\n${words}` : words
    r.forEach((v, j) => {
      if (parts[j] || !v) return
      const d = c.details.find((x) => x.label === s.columns[j])
      if (!d) c.details.push({ label: s.columns[j], value: v }); else if (!d.value.split(' / ').includes(v)) d.value += ` / ${v}`
    })
  }
  return out.length ? out : null
}

export async function readSheets(file: File): Promise<{ sheets: ImportSheet[]; empty: string[] }> {
  const { default: readXlsxFile } = await import('read-excel-file/browser')
  const raw = (await readXlsxFile(file)) as unknown as { sheet: string; data: unknown[][] }[]
  const sheets: ImportSheet[] = [], empty: string[] = []
  for (const s of raw) { const t = toSheet(s.sheet, s.data); if (t) sheets.push(t); else empty.push(s.sheet) }
  return { sheets, empty }
}
