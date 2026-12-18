import { mixSummary, groupInOrder, quickAddQty } from '../../src/lib/containerLabel.ts'
let bad = 0
const eq = (a, b, m) => { if (a !== b) { console.error('FAIL', m, '=>', JSON.stringify(a), 'expected', JSON.stringify(b)); bad++ } }
eq(mixSummary([{ t: "20'HD", n: 20 }, { t: "40'RF", n: 3 }]), "20 × 20'HD + 3 × 40'RF", 'two groups')
eq(mixSummary([{ t: "40'HC", n: 1 }]), "1 × 40'HC", 'one group')
eq(mixSummary([]), '', 'empty')
eq(mixSummary([{ t: ' ', n: 4 }, { t: "20'GP", n: 0 }]), '', 'blank and zero dropped')
const rows = [...Array(20).fill("20'HD"), ...Array(3).fill("40'RF"), '', "20'HD"]
eq(mixSummary(groupInOrder(rows)), "21 × 20'HD + 3 × 40'RF", 'rows grouped in first-seen order')
eq(quickAddQty('20'), 20, 'qty 20'); eq(quickAddQty('0'), null, 'qty 0'); eq(quickAddQty('201'), null, 'qty 201'); eq(quickAddQty('200'), 200, 'qty 200')
eq(quickAddQty('2.5'), null, 'qty fraction'); eq(quickAddQty(''), null, 'qty blank'); eq(quickAddQty('abc'), null, 'qty text')
if (bad) process.exit(1)
console.log('mix-summary ok')
