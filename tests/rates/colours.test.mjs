// The rate boxes also open in a panel outside the booking page: the colour names have to come with them.
import { readFileSync } from 'node:fs'
const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8')
const bad = [], ok = (v, m) => { if (!v) bad.push(m) }
const block = read('src/components/rks-booking/bk.css').match(/\.bk, \.bk-colours \{([^}]*)\}/)?.[1] ?? ''
for (const n of read('src/components/rates/rates.css').match(/--bk-[a-z0-9-]+/g) ?? []) ok(block.includes(`${n}:`), `${n} is used by the rate boxes and not defined for .bk-colours`)
ok(read('src/components/rates/RateBoxes.tsx').includes('className="bk-colours rc rc-steps"'), 'the rate boxes carry .bk-colours')
ok(read('src/components/ff/AgentRatesSection.tsx').includes('className="bk-colours space-y-3" data-testid="simple-rates"'), 'the Rates panel carries .bk-colours')
const edges = read('src/styles/clear-borders.css')
ok(edges.includes('--cg-head: var(--surface-head)'), 'a table header that stays in place is solid')
ok(!/fedrex/i.test(edges), 'Fedrex is as it was')
if (bad.length) { console.error(bad.join('\n')); process.exit(1) }
console.log('rate colours: all right')
