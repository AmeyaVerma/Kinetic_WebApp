// Reads "Invoice Items Master.xlsx" (already unzipped) and writes supabase/seed/invoice_items.json.
//
//   node scripts/parse-items-workbook.mjs <unzipped-folder>
//
// The workbook uses inline strings, so no spreadsheet library is needed. Sheet "Invoice Items" holds the 459
// items; sheet "Tax differs from Zoho" holds the 60 whose Zoho tax is not what the ERP rule gives.
import fs from 'node:fs'
import path from 'node:path'

const dir = process.argv[2]
if (!dir) throw new Error('Pass the folder the workbook was unzipped into')

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
function rows(file) {
  const xml = fs.readFileSync(path.join(dir, 'xl', 'worksheets', file), 'utf8')
  const out = []
  for (const r of xml.matchAll(/<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = {}
    for (const c of r[2].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const body = c[3] ?? ''
      const t = body.match(/<t[^>]*>([\s\S]*?)<\/t>/)
      const v = body.match(/<v>([\s\S]*?)<\/v>/)
      cells[c[1]] = t ? unesc(t[1]) : v ? v[1] : ''
    }
    out.push({ n: Number(r[1]), cells })
  }
  return out
}

const items = rows('sheet2.xml').filter((r) => r.n > 1).map((r) => {
  const c = r.cells
  return {
    item_code: c.A,
    name: c.B,
    item_group: c.C || null,
    sac_hsn: c.D || null,
    applies_to: c.E || null,
    gst_rate: Number(c.F || 0),
    taxable: (c.G || 'Yes').toLowerCase() !== 'no',
    default_uom: c.H || 'NOS',
    default_rate: Number(c.I || 0),
    description: c.J || null,
    zoho_item_id_source: c.K || null,
    zoho_status: c.L || null,
    review_notes: c.N || null,
  }
})
const diff = new Map(rows('sheet3.xml').filter((r) => r.n > 1).map((r) => [r.cells.A, Number(r.cells.D)]))
for (const it of items) it.zoho_gst_percent = diff.has(it.item_code) ? diff.get(it.item_code) : null

fs.mkdirSync('supabase/seed', { recursive: true })
fs.writeFileSync('supabase/seed/invoice_items.json', JSON.stringify(items))
const count = (f) => items.filter(f).length
console.log({
  total: items.length,
  groups: [...new Set(items.map((i) => i.item_group))],
  applies: [...new Set(items.map((i) => i.applies_to))],
  noSac: count((i) => !i.sac_hsn),
  taxDiffers: count((i) => i.zoho_gst_percent !== null),
  at5: count((i) => i.gst_rate === 5),
  at18: count((i) => i.gst_rate === 18),
  other: count((i) => i.gst_rate !== 5 && i.gst_rate !== 18),
  nonTaxable: count((i) => !i.taxable),
  dupCodes: items.length - new Set(items.map((i) => i.item_code)).size,
})
