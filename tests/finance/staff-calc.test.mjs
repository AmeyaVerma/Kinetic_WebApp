// RKS staff Finance (SQL 1980, Ameya 19 Dec): the arithmetic behind the staff screens, and the rule that staff never get a sales or
// purchase total. Run: node tests/finance/staff-calc.test.mjs
import { readFileSync } from 'node:fs'
import { AGE_BUCKETS, ageing, bucketOf, byParty, collectionSpeed, daysLate, dueByWeek, fyQuarter, inrShort, monthsBetween, perMonth, registerTotals, STAFF_REPORTS, zohoDocUrl } from '../../src/components/finance/section/staffFinanceCalc.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
const today = '2026-12-19'

eq(daysLate('2026-12-10', '2026-11-01', today), 9, 'days late from the due date')
eq(daysLate(null, '2026-12-01', today), 18, 'no due date: from the document date')
eq([0, 1, 30, 31, 60, 61, 90, 91].map(bucketOf), ['Not due', '1-30 days', '1-30 days', '31-60 days', '31-60 days', '61-90 days', '61-90 days', 'Over 90 days'], 'buckets')

const docs = [
  { party: 'NITCO', due: '2026-12-25', date: '2026-12-01', inr: 1000 },
  { party: 'NITCO', due: '2026-12-01', date: '2026-11-01', inr: 500 },
  { party: 'ACME', due: '2026-08-01', date: '2026-07-01', inr: 2000 },
]
const age = ageing(docs, (d) => d, today)
eq(age.map((a) => [a.bucket, a.count, a.inr]), [['Not due', 1, 1000], ['1-30 days', 1, 500], ['31-60 days', 0, 0], ['61-90 days', 0, 0], ['Over 90 days', 1, 2000]], 'ageing by bucket')
const parties = byParty(docs, (d) => d, today)
eq(parties.map((p) => [p.party, p.count, p.inr, p.overdueInr, p.oldestLate, p.nextDue]), [['ACME', 1, 2000, 2000, 140, null], ['NITCO', 2, 1500, 500, 18, '2026-12-25']], 'debtors by party, biggest first')
eq(parties[1].byBucket, [1000, 500, 0, 0, 0], 'party split by age')

eq(monthsBetween('2026-11-15', '2027-02-01'), ['2026-11', '2026-12', '2027-01', '2027-02'], 'months across a year end')
const pm = perMonth([{ date: '2026-12-02', inr: 10 }, { date: '2026-12-09', inr: 5 }, { date: '2026-05-01', inr: 99 }], (x) => x, ['2026-11', '2026-12'], false)
eq(pm, [{ month: '2026-11', count: 0, inr: 0 }, { month: '2026-12', count: 2, inr: 0 }], 'per month without amounts for staff')
eq(perMonth([{ date: '2026-12-02', inr: 10 }], (x) => x, ['2026-12'], true)[0].inr, 10, 'per month with amounts for Admin')

// Ameya: "sales and purchase total only for admin"
eq(registerTotals([{ v: 100 }, { v: 50.5 }], (r) => r.v, false), null, 'staff get no register total')
eq(registerTotals([{ v: 100 }, { v: 50.5 }], (r) => r.v, true), 150.5, 'Admin gets the register total')

const weeks = dueByWeek([{ due: '2026-12-01', date: null, inr: 7 }, { due: '2026-12-20', date: null, inr: 3 }, { due: '2026-12-27', date: null, inr: 4 }, { due: '2027-06-01', date: null, inr: 1 }], (x) => x, today, 2)
eq(weeks.map((w) => [w.label, w.count, w.inr]), [['Overdue', 1, 7], ['This week', 1, 3], ['Week 2', 1, 4], ['Later', 1, 1]], 'payments due by week')

const speed = collectionSpeed([{ party: 'A', days_to_collect: 10, currency: 'INR', amount: 5 }, { party: 'A', days_to_collect: 30, currency: 'INR', amount: 5 }, { party: 'B', days_to_collect: 70, currency: 'USD', amount: 1 }], (r) => (r.currency === 'INR' ? r.amount : 0))
eq(speed.map((s) => [s.party, s.avgDays, s.slowest, s.collectedInr]), [['B', 70, 70, 0], ['A', 20, 30, 10]], 'collection speed, slowest first')

eq([fyQuarter('2026-12-19'), fyQuarter('2027-02-01'), fyQuarter('2026-04-01')], ['Q3 FY 2026-27', 'Q4 FY 2026-27', 'Q1 FY 2026-27'], 'Indian quarters')
eq([inrShort(12345678), inrShort(250000), inrShort(999)], ['₹1.23 Cr', '₹2.50 L', '₹999'], 'short rupees')
eq(zohoDocUrl('bill', '12 3'), 'https://books.zoho.in/app#/bills/12%203', 'Zoho link')
eq(AGE_BUCKETS.length, 5, 'five buckets')

// every staff report is opened by a box a staff member can hold (never a profit box), and has a body on the screen
const stems = new Set(STAFF_REPORTS.map((r) => r.stem))
eq([...stems].filter((s) => /(^|[._])(profit|margin|rebate|gp|pnl|loss)([._]|$)/.test(s) || s === 'fin.sales' || s === 'fin.home').length, 0, 'no staff report sits behind a profit box')
const screen = readFileSync(new URL('../../src/components/finance/section/StaffFinance.tsx', import.meta.url), 'utf8')
for (const r of STAFF_REPORTS) if (!screen.includes(`'${r.key}': () =>`) && !screen.includes(`${r.key}: () =>`)) { console.error('FAIL report has no body', r.key); bad++ }

// the staff screens never ask for sell rates, costing, rebates or GP
const api = readFileSync(new URL('../../src/components/finance/section/staffFinanceApi.ts', import.meta.url), 'utf8')
const code = (api + screen).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
eq([...code.matchAll(/(rpc|from)\('([a-z_]+)'/g)].map((m) => m[2]).filter((n) => !['fin_staff_ar', 'fin_staff_ap', 'fin_staff_receipts'].includes(n)), [], 'staff screens read only the 1980 lists')
eq(/bookingProfit|profitByMonth|\brebates\(|agentProfit|ownerFigures|ff_booking_money|costing/.test(code), false, 'staff screens use no profit, rebate or costing source')
// staff never see a sales or purchase total: each total on those two registers is behind a.full
for (const m of screen.matchAll(/label: '(Sales|Purchases)[^']*\(₹[^']*'/g)) if (!m[0].includes('Admin')) { console.error('FAIL a sales or purchase amount column is not marked Admin', m[0]); bad++ }

if (bad) { console.error(`${bad} check(s) failed`); process.exit(1) }
console.log('staff-calc ok')
