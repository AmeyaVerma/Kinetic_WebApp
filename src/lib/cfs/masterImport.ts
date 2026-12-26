/** Reads an Excel or CSV list into a Fedrex master: the columns are the ones of the master's own Excel, so a downloaded list can be corrected and loaded again. Pure. */
export interface ImpField { k: string; label: string; kind?: string; opts?: string[]; upper?: boolean }
export interface ImpRow { line: number; name: string; out: Record<string, string | number | boolean | null>; id: string | null; problem: string | null }
const h = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const SHORT: Record<string, string[]> = { name: ['name', 'customer', 'customername', 'vendor', 'vendorname', 'companyname'], gstin: ['gst', 'gstno', 'gstnumber'], payment_terms: ['paymentterms', 'creditperiod'], pincode: ['pin', 'pincode'], phone: ['mobile', 'phoneno'], email: ['emailid', 'mail'] }

export function readMasterTable(table: string[][], fields: ImpField[], have: { id: string; name: string; gstin?: string | null; kind?: string | null }[], gstinBad: (g: string) => string | null): { rows: ImpRow[]; unknown: string[]; problem: string | null } {
  const head = table[0] ?? []
  const at = new Map<string, number>()
  head.forEach((c, i) => { const x = h(c); const f = fields.find((y) => h(y.label) === x || h(y.k) === x || SHORT[y.k]?.includes(x)); if (f && !at.has(f.k)) at.set(f.k, i) })
  const unknown = head.filter((c, i) => c.trim() && ![...at.values()].includes(i)).map((c) => c.trim())
  if (!at.has('name')) return { rows: [], unknown, problem: 'The first row must hold the headings, with a name column.' }
  const byName = new Map(have.map((x) => [`${x.kind ?? ''}|${x.name.trim().toLowerCase()}`, x.id])); const byGst = new Map(have.filter((x) => x.gstin).map((x) => [x.gstin!.toUpperCase(), x.id]))
  const seen = new Set<string>()
  const rows = table.slice(1).map((r, n): ImpRow | null => {
    if (!r.some((c) => (c ?? '').trim())) return null
    const out: ImpRow['out'] = {}; let problem: string | null = null
    for (const f of fields) {
      const i = at.get(f.k); if (i === undefined) continue
      const v = (r[i] ?? '').trim()
      // an empty cell leaves what is saved as it is
      if (!v) continue
      if (f.kind === 'num') { const x = Number(v.replace(/[,%]/g, '')); if (Number.isFinite(x) && x >= 0) out[f.k] = x; else problem ??= `${f.label}: "${v}" is not a number` }
      else if (f.kind === 'bool') out[f.k] = !/^(no|n|false|0|off)$/i.test(v)
      else if (f.kind === 'select') { const o = f.opts?.find((y) => h(y) === h(v)); if (o) out[f.k] = o; else problem ??= `${f.label}: "${v}" is not one of ${f.opts?.join(', ')}` }
      else out[f.k] = f.upper ? v.toUpperCase() : v
    }
    const name = String(out.name ?? ''); const g = String(out.gstin ?? '')
    if (!name) problem ??= 'No name'
    if (g) { const p = gstinBad(g); if (p) problem ??= p }
    if (fields.some((f) => f.k === 'kind') && !out.kind) problem ??= 'No kind (cha, shipper or consignee)'
    const key = `${String(out.kind ?? '')}|${name.toLowerCase()}`
    if (name && seen.has(key)) problem ??= 'Twice in this file'
    seen.add(key)
    const id = byName.get(key) ?? (!fields.some((f) => f.k === 'kind') && g ? byGst.get(g) : undefined) ?? null
    return { line: n + 2, name, out, id, problem }
  }).filter((x): x is ImpRow => !!x)
  return { rows, unknown, problem: rows.length ? null : 'There is nothing under the headings.' }
}
