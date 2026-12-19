// 19 Dec (Ameya, SQL 1975): the rebate is From or To a party. Buy check, label and the agent's share.
// Run: node tests/booking/rebate.test.mjs
import { agentSideRebate, bookingRebate, buyMismatch, rebateDirOf, rebateLabel } from '../../src/lib/rebate.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
// Buy check: From = Payable − Rebate (as before), To = Payable + Rebate
eq(buyMismatch(790, 1053, 263, false), null, 'From: 1053 − 263 = 790 matches (default is From, older callers unchanged)')
eq(buyMismatch(790, 1053, 263, false, 'from'), null, 'From: matches')
eq(buyMismatch(800, 1053, 263, false, 'from'), 790, 'From: flags the Buy that would match')
eq(buyMismatch(1100, 1000, 100, false, 'to'), null, 'To: 1000 + 100 = 1100 matches')
eq(buyMismatch(900, 1000, 100, false, 'to'), 1100, 'To: flags 1100')
eq(buyMismatch(900, 1000, 100, true, 'to'), null, 'prepaid: no check')
// labels
eq(rebateLabel('from', 'Acme Lines'), 'Rebate from Acme Lines', 'from label')
eq(rebateLabel('to', 'ABC Traders'), 'Rebate to ABC Traders', 'to label')
eq(rebateLabel('from', null), 'Rebate from agent', 'blank party on From = agent')
eq(rebateDirOf(null), 'from', 'old rows read as From')
eq(rebateDirOf('to'), 'to', 'to')
// agent share: only From with no party or the agent's own party
eq(agentSideRebate(100, 'from', null, 'P1'), 100, 'From, no party: the agent owes it')
eq(agentSideRebate(100, null, null, null), 100, 'older row: the agent owes it')
eq(agentSideRebate(100, 'from', 'P1', 'P1'), 100, 'From the agent party: the agent owes it')
eq(agentSideRebate(100, 'from', 'P2', 'P1'), 0, 'From another party: not on the agent')
eq(agentSideRebate(100, 'to', null, 'P1'), 0, 'To: never on the agent')
// one rebate per booking, read from the row that has a rebate
eq(bookingRebate([{ rebate_rate: 0, rebate_direction: 'from', rebate_party_id: null }, { rebate_rate: 50, rebate_direction: 'to', rebate_party_id: 'P9' }]), { dir: 'to', partyId: 'P9' }, 'booking rebate from the row with a rebate')
eq(bookingRebate([]), { dir: 'from', partyId: null }, 'no rows: From the agent')
if (bad) { console.error(`${bad} failed`); process.exit(1) } else console.log('rebate: all ok')
