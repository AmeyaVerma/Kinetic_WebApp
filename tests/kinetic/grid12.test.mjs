// kr/126: Home, the MD view, Finance and a booking's Overview stand on 12 columns with 16 px gaps.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = (f) => readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8')
const PAGES = ['components/ops/HomeSections.tsx', 'components/ops/RksAdminHome.tsx', 'components/ops/OpsHome.tsx', 'components/ops/StaffWorkHome.tsx', 'components/home/KlHomePage.tsx',
  'components/md/MdHome.tsx', 'components/md/MdHomeKl.tsx', 'components/md/BookingGlance.tsx', 'components/md/KlBookingGlance.tsx', 'components/finance/section/StaffFinance.tsx', 'components/rks-booking/OverviewGlance.tsx',
  'pages/cfs/CfsF9.tsx', 'pages/cfs/CfsFinancePage.tsx', 'pages/cfs/jo/Tabs.tsx']
test('no page of the four has a split of its own or a row of cards with another gap', () => {
  for (const f of PAGES) for (const line of read(f).split('\n')) {
    assert.doesNotMatch(line, /(?:lg|xl|\]):grid-cols-\[[^\]]*fr[_\]]/, `${f}: ${line.trim().slice(0, 120)}`)
    if (/m-stagger[^"`]*grid/.test(line)) assert.doesNotMatch(line, /m-stagger[^"`]*\bgap-(?:2|2\.5|3|5|6)\b/, `${f}: ${line.trim().slice(0, 120)}`)
  }
})
test('the classes make 12 equal columns, spans of 3, 4, 6, 8 or 12, and only from a tablet up', () => {
  const css = read('styles/grid12.css')
  assert.equal([...css.matchAll(/repeat\((\d+)/g)].every((m) => m[1] === '12'), true)
  assert.deepEqual([...new Set([...css.matchAll(/span (\d+)/g)].map((m) => +m[1]))].sort((a, b) => a - b), [3, 4, 6, 8])
  const base = css.replace(/@media[^{]*\{(?:[^{}]*\{[^}]*\})*[^}]*\}/g, '')
  assert.doesNotMatch(base, /grid-template-columns|span/)
  assert.match(css, /gap: 16px/)
})
