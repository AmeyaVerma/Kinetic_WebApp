import { hasMoneyColumn, hasAmountColumn } from '../../src/lib/exportRules.ts'
const must = [['Ref', 'Sell', 'GP'], ['Ref', 'gp'], ['NP'], ['Gross Profit'], ['Margin %'], ['Est. GP'], ['Actual GP (USD)'], ['Net profit'], ['Rebate from agent (USD)'], ['FX gain/loss'], ['Loss'], ['fx_gain_loss']]
const mustNot = [['Ref', 'Sell', 'Stage'], ['Agent', 'Status'], ['Group', 'Gpa'], ['Shipping', 'Tonnage'], ['Lost reason'], ['Closing balance']]
let bad = 0
for (const h of must) if (!hasMoneyColumn(h)) { console.error('NOT CAUGHT:', h.join(', ')); bad++ }
for (const h of mustNot) if (hasMoneyColumn(h)) { console.error('WRONGLY CAUGHT:', h.join(', ')); bad++ }
for (const h of [['Ref','Balance'],['Invoice','Amount (USD)'],['Ref','Rate']]) if (!hasAmountColumn(h)) { console.error('AMOUNT NOT CAUGHT:', h.join(', ')); bad++ }
for (const h of [['Ref','Stage','Status'],['Booking','Customer','ETA']]) if (hasAmountColumn(h)) { console.error('AMOUNT WRONGLY CAUGHT:', h.join(', ')); bad++ }
if (bad) process.exit(1)
console.log('export margin columns: ok')
