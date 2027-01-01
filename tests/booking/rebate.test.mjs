// 19 Dec (Ameya, SQL 1975): the rebate is From or To a party. Buy check, label and the agent's share.
// Run: node tests/booking/rebate.test.mjs
import { agentSideRebate, bookingRebate, finalSell, oceanOf, payableToLine, rebateHead, rebateDirOf, rebateLabel } from '../../src/lib/rebate.ts'

let bad = 0
const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
// Buy check: From = Payable − Rebate (as before), To = Payable + Rebate
// labels
// 1 Jan 2027 (Siddharth): the sell is ocean freight + incentive; his own example, 1158 with an incentive of 100
eq(oceanOf(1158, 100), 1058, 'a saved sell of 1158 with an incentive of 100 is an ocean freight of 1058')
eq(finalSell(1058, 100), 1158, 'ocean freight + incentive = final sell')
eq(finalSell(1158, null), 1158, 'no incentive: the ocean freight is the final sell')
eq(finalSell(null, null), null, 'nothing typed: no sell')
eq(oceanOf(0, 0), null, 'no sell saved: no ocean freight')
eq(payableToLine(1058, 50), 1108, 'payable to line = final sell 1158 − incentive 100 + rebate 50')
eq(payableToLine(null, 50), null, 'no ocean freight: no payable')
eq(rebateHead('from', null, 'X'), 'Rebate to agent', 'the agent\'s rebate')
eq(rebateHead('to', 'p', 'ABC'), 'Rebate to ABC', 'another party by name')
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
