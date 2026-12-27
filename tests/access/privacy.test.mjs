// A11: whose privacy page an address shows, and what its words may not say.   node tests/access/privacy.test.mjs
import assert from 'node:assert/strict'
import { build } from 'rolldown'
const load = async (file) => import('data:text/javascript;base64,' + Buffer.from((await build({ input: file, write: false, output: { format: 'esm' } })).output[0].code).toString('base64'))
const { privacyKinds, privacyLink } = await load('src/lib/privacyPage.ts')
const { KINETIC_PRIVACY } = await load('src/content/privacy/kinetic.ts')
const { RKS_PRIVACY } = await load('src/content/privacy/rks.ts')

assert.deepEqual(privacyKinds('rks.shippingdesk.in', ''), ['rks'])
assert.deepEqual(privacyKinds('kinetic.shippingdesk.in', '?company=rks'), ['kinetic'], 'a company address shows its own page only')
assert.equal(privacyKinds('fedrex.shippingdesk.in', '?company=rks'), null, 'Fedrex has no page')
assert.deepEqual(privacyKinds('www.shippingdesk.in', '?company=kinetic'), ['kinetic'])
assert.deepEqual(privacyKinds('www.shippingdesk.in', '?company=fedrex'), ['rks', 'kinetic'])
assert.equal(privacyLink('fedrex'), null)
assert.equal(privacyLink('kinetic'), '/privacy?company=kinetic')
assert.equal(privacyLink(null), '/privacy')
for (const [name, other, t] of [['Kinetic', 'RKS', KINETIC_PRIVACY], ['RKS', 'Kinetic', RKS_PRIVACY]]) {
  const all = JSON.stringify(t)
  assert.ok(t.intro.includes(name) && !all.includes(other), `${name}: names the other company`)
  assert.ok(!/aadhaar|breach/i.test(all), `${name}: a point the owner declined`)
  assert.ok(/One cookie keeps you signed in/.test(all) && /Correct or delete my data/.test(all) && /30 days/.test(all), `${name}: the cookie line or how to raise a request is missing`)
  // once it is no longer a draft, date and contact must be there
  if (!t.draft) assert.ok(t.date && t.contact.name && t.contact.email && !/to be filled/.test(all), `${name}: released with empty places`)
}
console.log('privacy page: all right')
