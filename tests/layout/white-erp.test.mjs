// The sign-in page's look and its liquid gradient on every page of the app (siddharth, 31 Dec; kr/130).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
const read = (f) => readFileSync(f, 'utf8'), css = read('src/styles/white-erp.css'), main = read('src/main.tsx')

test('white-erp.css is loaded after every other look', () => {
  const styles = [...main.matchAll(/import '\.\/styles\/([\w-]+\.css)'/g)].map((m) => m[1])
  // only the clearer lines (kr/184) and the moving liquid and loading screens (kr/132) come after it
  assert.deepEqual(styles.slice(-3), ['white-erp.css', 'clear-borders.css', 'flow.css'])
})
test('it is for the screen only, so prints and PDFs stay as they were', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, ''), at = bare.indexOf('@media screen')
  assert.ok(!/html\[data-tenant/.test(bare.slice(0, at)))
  assert.ok(!/@media print/.test(bare))
})
test('each company has its own liquid colours, light and dark have their own surfaces', () => {
  for (const k of ['rks', 'kinetic', 'fedrex']) assert.match(css, new RegExp(`data-tenant='${k}'\\]:not\\(#x\\) \\{ --lq-1:`), k)
  assert.match(css, /html\[data-tenant\]\.dark:not\(#x\) \{[^}]*--surface: #10131A/s)
})
test('the liquid is in the banner of every page, on a booking and in the big coloured cards', () => {
  for (const f of ['components/layout/Layout.tsx', 'components/portalShell/PortalShell.tsx', 'components/rks-booking/BookingTop.tsx', 'components/kinetic/KlBookingTop.tsx', 'components/finance/section/StaffFinance.tsx', 'components/finance/section/BankFeed.tsx', 'components/mylists/MyLists.tsx']) assert.match(read('src/' + f), /<LiquidBack \/>/, f)
})
test('every master page puts its title in the banner', () => {
  const left = readdirSync('src/pages/master').filter((f) => f.endsWith('.tsx')).filter((f) => { const s = read('src/pages/master/' + f); return /<h1/.test(s) && !/<HeroTitle|<PageHeader|<InHero/.test(s) })
  assert.deepEqual(left, [])
})
test('no white words on the white banner: every stage and note has its own colour rule', () => {
  for (const c of ['bkj-big', 'bkj-name', 'bkj-sub', 'bkj-stage', 'bkj-row-label', 'rkc-route-note', 'rkc-sub-ok', 'fxc-big', 'fxc-sub', 'fxc-road-num', 'text-text-muted', 'text-success']) assert.ok(css.includes('.' + c), c)
})
test('Geist comes from our own files and is named among the licences', () => {
  assert.ok(!/https?:/.test(css)); assert.match(css, /geist-latin-wght-normal\.woff2/)
  assert.match(read('public/third-party-licenses.txt').slice(0, 900), /Geist/)
})
