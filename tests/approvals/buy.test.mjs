// kr/182: the buy and the freight margin an Admin sees while approving a proforma. Run: node tests/approvals/buy.test.mjs
import assert from 'node:assert/strict'
import { buyFacts, moneyText, partText } from '../../src/lib/approvalBuy.ts'

const sell = (type, qty, rate) => ({ type, qty, upto: false, currency: 'USD', rate }), buy = (type, rate, incentive = 0, qty = null) => ({ type, currency: 'USD', rate, qty, incentive })

// one size: the number comes from the sell; margin = final sell - buy - incentive
let f = buyFacts([buy('40HC', 1079, 100)], [sell('40HC', 2, 1365)])
assert.equal(moneyText(f.total), 'USD 2,158'); assert.equal(moneyText(f.margin), 'USD 372'); assert.equal(f.lack, null); assert.equal(partText(f.parts[0]), "2x40' at USD 1,079")
// two sizes
f = buyFacts([buy('20GP', 500), buy('40HC', 900)], [sell('20GP', 3, 600), sell('40HC', 1, 850)])
assert.equal(moneyText(f.total), 'USD 2,400'); assert.equal(moneyText(f.margin), 'USD 250')
// a loss keeps its minus
assert.equal(moneyText(buyFacts([buy('20GP', 700)], [sell('20GP', 2, 600)]).margin), '−USD 200')
// NVOCC: the sell has no size
f = buyFacts([buy("20'", 300, 50, 13)], [sell(null, 13, 950)]); assert.equal(moneyText(f.total), 'USD 3,900'); assert.equal(moneyText(f.margin), 'USD 7,800')
// nothing is guessed: no buy, no sell, a size without a buy, a number that does not add up
f = buyFacts([], [sell('40HC', 2, 1365)]); assert.equal(f.lack, 'buy'); assert.equal(f.total, null); assert.equal(f.margin, null)
f = buyFacts([buy('40HC', 1079)], []); assert.equal(f.lack, 'sell'); assert.equal(f.margin, null)
assert.equal(buyFacts([], []).lack, 'buy and sell')
f = buyFacts([buy('20GP', 500), buy('40HC', 0)], [sell('20GP', 1, 600), sell('40HC', 1, 850)]); assert.equal(f.lack, 'buy'); assert.equal(f.margin, null)
assert.equal(buyFacts([buy('20GP', 500, 0, 1)], [sell('20GP', 3, 600)]).margin, null)
console.log('approval buy: all right')
