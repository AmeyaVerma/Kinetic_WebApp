import { buildStatement } from '../../src/lib/statement.ts'
import { costingMath } from '../../src/lib/costing.ts'
import { checkImport } from '../../src/lib/excelImport.ts'
let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, JSON.stringify(a), JSON.stringify(b)); bad++ } }
const inv = (o) => ({ doc_kind: 'Tax Invoice', invoice_no: null, erp_ref: 'R1', invoice_date: '2026-05-01', created_at: '2026-05-01', currency: 'INR', grand_total: 100, paid_at: null, status: 'Issued', ...o })
const t = buildStatement([inv({ invoice_date: '2026-03-01', erp_ref: 'OLD' }), inv({}), inv({ erp_ref: 'R2', invoice_date: '2026-05-10', paid_at: '2026-05-20', grand_total: 50 }), inv({ doc_kind: 'Credit Note', erp_ref: 'CN', invoice_date: '2026-05-12', grand_total: 30 }), inv({ doc_kind: 'Proforma', erp_ref: 'PF' }), inv({ status: 'Cancelled', erp_ref: 'X' })], '2026-04-01', '2026-06-30')
eq(t.length, 1, 'one currency'); eq(t[0].opening, 100, 'opening'); eq(t[0].closing, 100 + 100 + 50 - 30 - 50, 'closing'); eq(t[0].rows.length, 4, 'rows')
const t2 = buildStatement([inv({ id: 'a', grand_total: 100 })], '2026-04-01', '2026-06-30', [{ invoice_id: 'a', received_on: '2026-05-05', amount: 90, tds_amount: 10, reference: 'X' }])
eq(t2[0].closing, 0, 'receipt with TDS settles')
const m = costingMath([{ quantity: 1, sell_rate: 10, currency: 'USD' }, { quantity: 2, sell_rate: 50, currency: 'INR' }], [{ amount_inr: 300, status: 'Matched' }, { amount_inr: 999, status: 'Rejected' }], 80)
eq([m.sellInr, m.costInr, m.gp], [900, 300, 600], 'costing')
const ci = checkImport('containers', [['container_no','net_weight_kg'],['CSQU3054383','18000'],['CSQU3054383','1'],['BAD1','50000']], { containers: new Set() })
eq(ci.rows.map((r) => r.problems.length > 0), [false, true, true], 'import rows')
eq(checkImport('lines', [['item_name','sell_rate','currency'],['Freight','100','USD'],['','x','EUR']]).rows.map((r) => r.problems.length > 0), [false, true], 'lines')
if (bad) process.exit(1)
console.log('statement and costing maths: ok')
