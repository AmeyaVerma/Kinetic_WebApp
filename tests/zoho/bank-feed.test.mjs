// 19 Dec (Ameya): the Zoho bank feed's pure parts (supabase/functions/zoho-bank-feed/work.ts): which accounts a run reads, how a Zoho
// line is saved, and from which date a read is complete. Run: node tests/zoho/bank-feed.test.mjs
import { accountTag, balanceTrail, compactAmount, dailyFlow, dayLabel, groupByDay, shortDate, staleness, feedLine, sinceText } from '../../src/components/finance/section/bankFeedText.ts'
import { fingerprint, isFeedAccount, isTokenProblem, mapAccount, mapTxn, oldestWanted, pickAccounts, windowOf } from '../../supabase/functions/zoho-bank-feed/work.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }

const icici = { account_id: '1', account_name: 'ICICI CA', account_type: 'bank', currency_code: 'INR', balance: 1000.5, bank_balance: 1200, uncategorized_transactions: 3, is_active: true }
const card = { account_id: '2', account_name: 'Amex', account_type: 'credit_card', currency_code: 'INR', balance: -50, is_active: true }
const cash = { account_id: '3', account_name: 'Petty cash', account_type: 'cash', balance: 10, is_active: true }
const closed = { account_id: '4', account_name: 'Old', account_type: 'bank', balance: 0, is_active: false }
const all = [icici, card, cash, closed]

eq([icici, card, cash].map(isFeedAccount), [true, true, false], 'bank and card accounts are in the feed, cash is not')
eq(fingerprint(icici) === fingerprint({ ...icici }), true, 'same account, same fingerprint')
eq(fingerprint(icici) === fingerprint({ ...icici, bank_balance: 1300 }), false, 'a new feed line changes the bank balance and the fingerprint')
eq(fingerprint(icici) === fingerprint({ ...icici, uncategorized_transactions: 2 }), false, 'matching a line changes the fingerprint')
eq(mapAccount(icici), { account_id: '1', name: 'ICICI CA', account_type: 'bank', currency: 'INR', balance: 1000.5, bank_balance: 1200, uncategorized: 3, is_active: true }, 'account saved as Zoho shows it')
eq(mapAccount(card).bank_balance, null, 'no bank statement balance: null, not 0')

const none = new Map()
eq(pickAccounts('quick', all, none), [{ account_id: '1', pages: 5 }, { account_id: '2', pages: 5 }], 'never read: 5 pages, inactive and cash skipped')
const seen = new Map([['1', fingerprint(icici)], ['2', fingerprint(card)]])
eq(pickAccounts('quick', all, seen), [], 'quick run, nothing changed: no line read at all (one Zoho call per run)')
eq(pickAccounts('quick', [{ ...icici, bank_balance: 9 }, card], seen), [{ account_id: '1', pages: 1 }], 'quick run reads only the changed account, page 1')
eq(pickAccounts('full', all, seen), [{ account_id: '1', pages: 1 }, { account_id: '2', pages: 1 }], 'full run: page 1 of each')
eq(pickAccounts('deep', all, seen), [{ account_id: '1', pages: 5 }, { account_id: '2', pages: 5 }], 'deep run: up to 5 pages of each')

eq(mapTxn({ transaction_id: 'T1', date: '2026-12-18', amount: -250, debit_or_credit: 'credit', status: 'Categorized', description: 'Rent', payee: 'X', reference_number: 'R' }, icici),
  { txn_id: 'T1', date: '2026-12-18', amount: 250, direction: 'out', status: 'categorized', description: 'Rent', payee: 'X', reference: 'R', currency: 'INR' }, 'a credit to the bank account is money out, amount positive')
eq(mapTxn({ transaction_id: 'T2', date: '2026-12-18', amount: 90, debit_or_credit: 'debit' }, icici).direction, 'in', 'a debit to the bank account is money in (a customer pays us)')

eq(windowOf('2026-12-01', false, 40), { all: true, window_from: null }, 'no more pages: the whole history was read')
eq(windowOf('2026-12-01', true, 200), { all: false, window_from: '2026-12-02' }, 'more pages: complete from the day after the oldest date read')
eq(windowOf('', true, 0), { all: false, window_from: null }, 'nothing read and more pages: nothing can be marked removed')
eq(windowOf('2026-02-28', true, 200).window_from, '2026-03-01', 'month end')
eq(oldestWanted('2026-12-19'), '2026-09-20', 'deep runs go back 90 days')
eq([isTokenProblem(401, {}), isTokenProblem(200, { code: 57 }), isTokenProblem(400, { code: 2 })], [true, true, false], 'token refused: ask once for a new one')

const NOW = Date.parse('2026-12-19T10:00:00Z')
const ago = (s) => new Date(NOW - s * 1000).toISOString()
eq([sinceText(ago(20), NOW), sinceText(ago(300), NOW), sinceText(ago(7300), NOW), sinceText(ago(200000), NOW)], ['just now', '5 min ago', '2 h ago', '2026-12-17'], 'how long ago')
const st = { set_up: true, enabled: true, connected: true, busy_minutes: 1, daily_call_cap: 1000, calls_today: 10, last_ok_at: ago(40), running: false, last_error: null, last_error_at: null }
eq(feedLine(st, NOW), { text: 'Last synced just now. Live: Zoho is read every minute while this page is open.', tone: 'ok' }, 'live line')
eq(feedLine({ ...st, last_error: 'Zoho: boom', last_error_at: ago(10) }, NOW).tone, 'bad', 'a failure after the last good sync is shown')
eq(feedLine({ ...st, last_error: 'Zoho: old', last_error_at: ago(100) }, NOW).tone, 'ok', 'an older failure is not')
eq(feedLine({ ...st, calls_today: 1000 }, NOW).text.includes('Paused until midnight'), true, 'cap reached')
eq(feedLine({ ...st, enabled: false }, NOW).text, 'Last synced just now. Automatic sync is off; Sync now still works.', 'off')
eq(feedLine({ ...st, connected: false }, NOW).tone, 'bad', 'not connected')

// The redesigned page's helpers (19 Dec, "make the bank live screen a little bold and creative")
eq(staleness('2026-11-13', '2026-12-19'), { days: 36, stale: true }, 'one account quiet since 13 Nov')
eq(staleness('2026-12-16', '2026-12-19'), { days: 3, stale: false }, 'three days is not quiet')
eq(staleness(null, '2026-12-19'), { days: null, stale: true }, 'no line in 90 days is quiet')
eq([dayLabel('2026-12-19', '2026-12-19'), dayLabel('2026-12-18', '2026-12-19'), dayLabel('2026-12-16', '2026-12-19'), shortDate('2025-03-01', '2026-12-19')], ['Today', 'Yesterday', 'Wed 16 Dec', '1 Mar 2025'], 'day headings')
const L = [{ date: '2026-12-16', amount: 100, direction: 'in' }, { date: '2026-12-18', amount: 40, direction: 'out' }, { date: '2026-12-16', amount: 10, direction: 'out' }]
eq(groupByDay(L).map((g) => [g.date, g.rows.length, g.inn, g.out]), [['2026-12-18', 1, 0, 40], ['2026-12-16', 2, 100, 10]], 'grouped by day, newest first')
eq(dailyFlow(L, '2026-12-16', '2026-12-18'), [{ date: '2026-12-16', inn: 100, out: -10 }, { date: '2026-12-17', inn: 0, out: 0 }, { date: '2026-12-18', inn: 0, out: -40 }], 'daily flow with empty days, out below the line')
eq(balanceTrail(1000, L, '2026-12-19', 5), [950, 1040, 1040, 1000, 1000], 'statement balance worked back day by day')
eq([compactAmount(11275282), compactAmount(625632.6), compactAmount(45200), compactAmount(-8351791), compactAmount(29.5)], ['₹1.13 Cr', '₹6.26 L', '₹45.2K', '−₹83.5 L', '₹30'], 'compact amounts')
const accs = [{ account_id: '4363049000000048014', name: 'RKS GLOBAL' }, { account_id: '4363049000000171005', name: 'RKS Global ' }, { account_id: '9', name: 'HDFC' }]
eq(accs.map((x) => accountTag(x.account_id, x.name, accs)), ['Zoho id ··8014', 'Zoho id ··1005', ''], 'same-named accounts told apart')

if (bad) { console.error(`${bad} failed`); process.exit(1) }
console.log('bank-feed ok')
