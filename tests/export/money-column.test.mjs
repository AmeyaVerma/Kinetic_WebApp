import { isMoneyColumn } from '../../src/lib/exportRules.ts'
import { isMoneyKey } from '../../src/lib/moneyWords.ts'
let bad = 0
for (const h of ['Total containers', 'Total weight', 'Total packages', 'Total CBM', 'Containers', 'Free days', 'Invoice no.', 'Booking ref']) if (isMoneyColumn(h)) { console.error('WRONGLY CUT:', h); bad++ }
for (const h of ['Sell amount', 'Buy rate', 'Rebate', 'Cost (USD)', 'Profit', 'Margin', 'Commission', 'Freight charges', 'Tax', 'Invoice value', 'SOA balance', 'Total amount']) if (!isMoneyColumn(h)) { console.error('NOT CUT:', h); bad++ }
for (const k of ['total_containers', 'gross_weight_kg', 'package_count', 'priceless_note', 'separate_bl']) if (isMoneyKey(k)) { console.error('KEY WRONGLY MONEY:', k); bad++ }
for (const k of ['sell_amount', 'agentRate', 'freight_charges', 'rebate_usd']) if (!isMoneyKey(k)) { console.error('KEY NOT MONEY:', k); bad++ }
if (bad) process.exit(1)
console.log('money-column rules ok')
