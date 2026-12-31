// Loads the Fedrex masters (Zoho CSV exports) and the customer tariffs (from the quotations) into the Fedrex company.
// Usage (after migrations 0400 and 0401 are applied and the Fedrex test logins exist):
//   node scripts/fedrex-import.mjs "<folder with Item.csv, Vendors.csv, Contacts.csv>"
// Signs in as the Fedrex TEST Admin (TEST_FX_ADMIN_EMAIL / TEST_FX_ADMIN_PASSWORD in .env.test), so every row goes through the same RLS as the app.
// Vendor bank account numbers in the export are NOT imported. Re-running is safe (upsert by Zoho id; tariffs only if the customer has none).
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const env = Object.fromEntries([...fs.readFileSync('.env.local', 'utf8').split(/\r?\n/), ...(fs.existsSync('.env.test') ? fs.readFileSync('.env.test', 'utf8').split(/\r?\n/) : [])].filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]))
const sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY)
const { error: ae } = await sb.auth.signInWithPassword({ email: env.TEST_FX_ADMIN_EMAIL, password: env.TEST_FX_ADMIN_PASSWORD })
if (ae) throw new Error('Sign-in failed: ' + ae.message)
const { data: ten } = await sb.from('tenants').select('id, name').ilike('name', 'fedrex%').single()
const T = ten.id
const dir = process.argv[2]
if (!dir) throw new Error('Give the folder with the CSV exports')

function parseCsv(text) {
  const rows = []; let row = [], f = '', q = false
  text = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++ } else q = false } else f += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(f); f = '' }
    else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = '' }
    else f += c
  }
  if (f || row.length) { row.push(f); rows.push(row) }
  const h = rows.shift()
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(h.map((k, i) => [k, (r[i] ?? '').trim()])))
}
const num = (s) => { const v = parseFloat(String(s).replace(/[^0-9.\-]/g, '')); return Number.isFinite(v) ? v : null }
const read = (n) => parseCsv(fs.readFileSync(`${dir}/${n}.csv`, 'utf8'))
async function load(table, rows, conflict = 'tenant_id,zoho_id') {
  let ok = 0
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await sb.from(table).upsert(rows.slice(i, i + 200), { onConflict: conflict })
    if (error) throw new Error(`${table}: ${error.message}`)
    ok += Math.min(200, rows.length - i)
  }
  return ok
}
const log = async (entity, n, detail) => sb.from('cfs_sync_log').insert({ tenant_id: T, entity, action: 'import from Zoho CSV export', detail, added: n, by_name: 'import script' })

const items = read('Item').map((r) => ({ tenant_id: T, zoho_id: r['Item ID'], name: r['Item Name'], sac: r['HSN/SAC'] || null, gst_rate: num(r['Intra State Tax Rate']), rate: num(r['Rate']), description: r['Description'] || null, status: r['Status'] || 'Active', synced_at: new Date().toISOString() }))
console.log('items', await load('cfs_items', items)); await log('items', items.length, 'Item.csv')
const vendors = read('Vendors').map((r) => ({ tenant_id: T, zoho_id: r['Contact ID'], name: r['Display Name'] || r['Contact Name'], gstin: r['GST Identification Number (GSTIN)'] || null, tds_name: r['TDS Name'] || null, tds_pct: num(r['TDS Percentage']), tds_section: r['TDS Section Code'] || null, city: r['Billing City'] || null, state: r['Billing State'] || null, email: r['EmailID'] || null, phone: r['Phone'] || r['MobilePhone'] || null, msme_no: r['MSME/Udyam No'] || r['CF.MSME No'] || null, status: r['Status'] || 'Active' }))
console.log('vendors', await load('cfs_vendors', vendors)); await log('vendors', vendors.length, 'Vendors.csv (bank details not imported)')
const cust = read('Contacts').map((r) => ({ tenant_id: T, zoho_id: r['Contact ID'], name: r['Display Name'] || r['Contact Name'], legal_name: r['Legal Name'] || r['Company Name'] || null, gstin: r['GST Identification Number (GSTIN)'] || null, address: [r['Billing Address'], r['Billing Street2']].filter(Boolean).join(', ') || null, city: r['Billing City'] || null, state: r['Billing State'] || null, pincode: r['Billing Code'] || null, email: r['EmailID'] || null, phone: r['Phone'] || r['MobilePhone'] || null, payment_terms: num(r['Payment Terms']), status: r['Status'] || 'Active' }))
console.log('customers', await load('cfs_customers', cust)); await log('customers', cust.length, 'Contacts.csv')

// ------------------------------------------------------------------ tariffs (MSWC quotations, RATES.zip; Vardhaman/TCM docx). Storage rate per day stays blank (spec 9.7.5).
const COMMON = [
  ['weighment', 'Weighment', '20', 'per container', 800], ['weighment', 'Weighment', '40', 'per container', 1200],
  ['non_dpd_doc', 'Non-DPD documentation (LOI or bond)', null, 'per document', 1000], ['empty_dropoff', 'Empty container drop-off', null, 'at actuals', null],
  ['haz_extra', 'HAZ extra', null, 'per TEU', 2000], ['tank_extra', 'Tank extra', null, 'per TEU', 2000],
  ['storage_mult_2x', 'Storage for Reefer, HAZ and Tank: twice the normal rate', null, 'multiplier', null, 2], ['storage_mult_3x', 'Storage for ODC, FR and OT: three times the normal rate', null, 'multiplier', null, 3],
  ['size45_pct', '45 ft container: extra over 40 ft', '45', 'percent', 50], ['special_buffer', 'Special delivery: destuff at buffer yard for factory destuff DO', null, 'per TEU', 2000],
  ['storage_per_day', 'Storage per day after free days (rate to come from Siddharth)', null, 'per day', null],
]
const SCAN = (a, b) => [['scan', 'Scanning', '20', 'per container', a], ['scan', 'Scanning', '40', 'per container', b]]
const EXAM = (a1, a2, b1, b2) => [['exam_below25', 'Examination up to 25%', '20', 'per container', a1], ['exam_above25', 'Examination above 25%', '20', 'per container', a2], ['exam_below25', 'Examination up to 25%', '40', 'per container', b1], ['exam_above25', 'Examination above 25%', '40', 'per container', b2]]
const FUEL = (r) => [['fuel_congestion', 'Fuel and congestion surcharge', null, 'per TEU', r]]
const ASPER = [...SCAN(null, null), ...EXAM(null, null, null, null)]
const F = (jo, a, b, free) => ({ delivery: 'Factory destuff', jo, r20: a, r40: b, free })
const D = (jo, a, b, free) => ({ delivery: 'Dock destuff', jo, r20: a, r40: b, free })
const TARIFFS = [
  { customer: 'Movement Hub Logistics', src: 'Quotation for Movement Hub Logistics LLP', lines: [F('DPD', 5000, 6500, 10), F('Non-DPD', 5000, 6500, 10), D('Non-DPD', 14500, 18500, 7)], add: [...SCAN(2500, 3500), ...EXAM(1500, 2500, 2500, 4500), ...FUEL(1000)] },
  { customer: 'Three Rose', src: 'Quotation for Three Rose', lines: [F('DPD', 5000, 7000, 10), F('Non-DPD', 6000, 8000, 7), D('Non-DPD', 14500, 18500, 7)], add: [...ASPER, ...FUEL(null), ['risk_recovery', 'Risk recovery', null, 'per TEU', 200]] },
  { customer: 'Athena Logistics', src: 'Quotation for Athena Logistics', lines: [F('Non-DPD', 6500, 8000, 7), D('Non-DPD', 15500, 18500, 7)], add: [...ASPER, ...FUEL(null)] },
  { customer: 'BLR Logistics', src: 'Quotation for BLR Logistiks Ltd', lines: [F('DPD', 6500, 8500, 10), D('Non-DPD', 15000, 19000, 7)], add: [...ASPER, ...FUEL(1000)] },
  { customer: 'Pushkar Shipping', src: 'Quotation for Pushkar Shipping', lines: [F('DPD', 5000, 7000, 10), F('Non-DPD', 6000, 8000, 7), D('DPD', 13500, 17500, 10), D('Non-DPD', 14500, 18500, 7)], add: ASPER, note: 'Factory Non-DPD free days read as 7 (label cut off in the file)' },
  { customer: 'Raj Logistics', src: 'Quotation for Raj Logistics', lines: [F('DPD', 5000, 7000, 10), F('Non-DPD', 6000, 8000, 7), D('DPD', 13500, 17500, 10), D('Non-DPD', 14500, 18500, 7)], add: [...ASPER, ...FUEL(1000)], note: 'Factory Non-DPD free days read as 7 (label cut off in the file)' },
  { customer: 'Vardhaman Shipping', src: 'Quotation for Vardhaman Shipping', lines: [F('DPD', 5000, 7000, 10), F('Non-DPD', 6000, 8000, 7), D('Non-DPD', 14500, 18500, 7)], add: [...ASPER, ...FUEL(1000)] },
  { customer: 'Aspire Interglobe', src: 'Quotation for Aspire Globe', lines: [F('DPD', 4500, 6000, 12), F('Non-DPD', 6000, 8000, 10), D('DPD', 13500, 17500, 10), D('Non-DPD', 14500, 18500, 7)], add: [...SCAN(2000, 3000), ...EXAM(1500, 3000, 2500, 4500)] },
  { customer: 'Vardhaman Shipping: Imagine Marketing special', src: 'Vardhaman Shipping and TCM Logistics Rates.docx', lines: [{ delivery: 'Factory destuff', jo: 'Any', r20: 7000, r40: 9000, free: null }], common: false, note: 'Handling 7000 per 20 ft and 9000 per 40 ft; port congestion 700; fuel and energy 200; weighment 800 and 1200 (a lone 1000 line is in the file: confirm); scanning as per tariff. Free days not stated. The TCM Logistics section named in the file name is not in the document.', add: [['port_congestion', 'Additional port congestion surcharge', null, 'per container', 700], ['fuel_energy', 'Additional fuel and energy surcharge', null, 'per container', 200], ['weighment', 'Weighment', '20', 'per container', 800], ['weighment', 'Weighment', '40', 'per container', 1200], ...SCAN(null, null)] },
]
let made = 0
for (const t of TARIFFS) {
  const { data: have } = await sb.from('cfs_tariffs').select('id').eq('tenant_id', T).eq('partner_code', 'MSWC').ilike('customer_name', t.customer).limit(1)
  if (have?.length) continue
  // 31 Dec: a tariff is made only for a customer in the master, matched on the full name (the database also refuses one without a customer, SQL 3921)
  const { data: c } = await sb.from('cfs_customers').select('id').eq('tenant_id', T).is('merged_into', null).ilike('name', t.customer.replace(/[%_\\]/g, '\\$&')).limit(2)
  if (c?.length !== 1) { console.log(`skipped ${t.customer}: ${c?.length ? 'more than one customer has this name' : 'no customer of this name in the master'}`); continue }
  const free = t.lines.find((l) => l.free)?.free ?? null
  const { data: h, error } = await sb.from('cfs_tariffs').insert({ tenant_id: T, customer_id: c[0].id, customer_name: t.customer, partner_code: 'MSWC', name: `${t.customer} · MSWC`, free_days: free, source: t.src, notes: t.note ?? null }).select('id').single()
  if (error) throw new Error(error.message)
  const lines = t.lines.flatMap((l) => [['20', l.r20], ['40', l.r40]].map(([size, rate]) => ({ tenant_id: T, tariff_id: h.id, cargo_type: 'General', delivery: l.delivery, jo_type: l.jo, size, rate, free_days: l.free })))
  const adds = [...(t.common === false ? [] : COMMON), ...(t.add ?? [])].map(([code, label, size, unit, rate, mult]) => ({ tenant_id: T, tariff_id: h.id, code, label, size, unit, rate, multiplier: mult ?? null }))
  const a = await sb.from('cfs_tariff_lines').insert(lines); if (a.error) throw new Error(a.error.message)
  const b = await sb.from('cfs_tariff_addons').insert(adds); if (b.error) throw new Error(b.error.message)
  made++
}
console.log('tariffs created', made)
await sb.from('cfs_sync_log').insert({ tenant_id: T, entity: 'tariffs', action: 'import from quotations', detail: 'RATES.zip + Vardhaman/TCM docx', added: made, by_name: 'import script' })
console.log('done')
