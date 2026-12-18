// Sentry privacy filters (src/lib/sentryScrub.ts): nothing personal or client-identifying may leave in an event, breadcrumb or span. Pure, no network.
import assert from 'node:assert/strict'
import { scrubPath, scrubUrl, scrubText, scrubEvent, scrubBreadcrumb, scrubSpan, scrubDeep } from '../../src/lib/sentryScrub.ts'

// Paths: ids and booking numbers become :id, words and API versions stay
assert.equal(scrubPath('/freight/3f2c9a1e-1111-4222-8333-944445555666/docs?tab=x#y'), '/freight/:id/docs')
assert.equal(scrubPath('/nvocc/RKSF2627000001'), '/nvocc/:id')
assert.equal(scrubPath('/rest/v1/bookings'), '/rest/v1/bookings')
assert.equal(scrubPath('/soa/statement/42/booking/7'), '/soa/statement/:id/booking/:id')

// URLs: query strings (Supabase filters hold searched values) are dropped
assert.equal(scrubUrl('https://abc.supabase.co/rest/v1/parties?name=ilike.%25Chitra%25&email=eq.a%40b.com'), 'https://abc.supabase.co/rest/v1/parties')
assert.equal(scrubUrl('/freight/RKSF2627000001?x=1'), '/freight/:id')

// Free text
const t = scrubText('GET https://abc.supabase.co/rest/v1/parties?email=eq.x@y.com → 400 for chitra@rks.in on /freight/RKSF2627000001, call +91 98765 43210, ref RKS/DOR/2026-27/0001 and CN2627-0001')
assert.ok(!t.includes('chitra@rks.in'), t)
assert.ok(!t.includes('x@y.com'), t)
assert.ok(!t.includes('RKSF2627000001'), t)
assert.ok(!t.includes('98765'), t)
assert.ok(!t.includes('2026-27/0001'), t)
assert.ok(!t.includes('CN2627-0001'), t)
assert.ok(t.includes('/rest/v1/parties') && t.includes('400'), t)
// Ordinary error text and Postgres/PostgREST codes survive
assert.equal(scrubText("Cannot read properties of undefined (reading 'role')"), "Cannot read properties of undefined (reading 'role')")
assert.equal(scrubText('PGRST116 JSON object requested, multiple rows returned'), 'PGRST116 JSON object requested, multiple rows returned')

// Events: request body, headers, cookies, query and user details are stripped; id stays
const ev = scrubEvent({
  message: 'Save failed for siddharth@rks.in',
  request: { url: 'https://app.example.com/freight/RKSF2627000001?q=Acme', data: '{"consignee":"Acme"}', headers: { Authorization: 'Bearer x', Referer: 'https://app.example.com/freight/RKSF2627000001', 'User-Agent': 'Mozilla/5.0 Chrome' }, cookies: { a: 'b' }, query_string: 'q=Acme' },
  user: { id: 'u-1', email: 'chitra@rks.in', username: 'Chitra', ip_address: '1.2.3.4' },
  exception: { values: [{ type: 'Error', value: 'Booking RKSF2627000001 for chitra@rks.in' }] },
  extra: { email: 'a@b.com', consigneeName: 'Acme', note: 'call 9876543210', nested: { phone: '1', ok: 'fine' } },
  tags: { company: 'RKS', 'user.email': 'a@b.com' },
  breadcrumbs: [
    { category: 'console', level: 'log', message: 'booking {...}' },
    { category: 'console', level: 'error', message: 'failed for a@b.com', data: { arguments: [{ name: 'Acme' }] } },
    { category: 'fetch', data: { url: 'https://abc.supabase.co/rest/v1/bookings?id=eq.5', method: 'GET', status_code: 400 } },
    { category: 'navigation', data: { from: '/freight/RKSF2627000001', to: '/freight/abc123' } },
  ],
})
assert.deepEqual(ev.request, { url: 'https://app.example.com/freight/:id', headers: { 'User-Agent': 'Mozilla/5.0 Chrome' } })
assert.deepEqual(ev.user, { id: 'u-1' })
assert.ok(!ev.message.includes('siddharth'))
assert.ok(!ev.exception.values[0].value.includes('RKSF') && !ev.exception.values[0].value.includes('chitra'))
assert.equal(ev.extra.email, undefined)
assert.equal(ev.extra.consigneeName, undefined)
assert.equal(ev.extra.nested.phone, undefined)
assert.equal(ev.extra.nested.ok, 'fine')
assert.ok(!ev.extra.note.includes('9876543210'))
assert.equal(ev.tags.company, 'RKS')
assert.equal(ev.tags['user.email'], undefined)
assert.equal(ev.breadcrumbs.length, 3, 'console.log breadcrumbs are dropped')
assert.equal(ev.breadcrumbs[0].data, undefined, 'console arguments are dropped')
assert.ok(!ev.breadcrumbs[0].message.includes('a@b.com'))
assert.equal(ev.breadcrumbs[1].data.url, 'https://abc.supabase.co/rest/v1/bookings')
assert.equal(ev.breadcrumbs[1].data.status_code, 400)
assert.deepEqual(ev.breadcrumbs[2].data, { from: '/freight/:id', to: '/freight/:id' })
assert.equal(scrubBreadcrumb({ category: 'console', level: 'info', message: 'x' }), null)

// Spans (page loads, Supabase calls): names and attributes scrubbed, personal attributes removed
const sp = scrubSpan({
  name: 'GET https://abc.supabase.co/rest/v1/bookings?ref=eq.RKSF2627000001',
  attributes: { 'http.url': 'https://abc.supabase.co/rest/v1/bookings?ref=eq.RKSF2627000001', 'url.query': '?ref=eq.x', 'user.email': 'a@b.com', 'user.id': 'u-1', 'server.address': 'abc.supabase.co', 'http.response.status_code': 200, 'url.full': { value: 'https://x.y/a/123456?z=1', type: 'string' } },
})
assert.equal(sp.name, 'GET https://abc.supabase.co/rest/v1/bookings')
assert.equal(sp.attributes['http.url'], 'https://abc.supabase.co/rest/v1/bookings')
assert.equal(sp.attributes['url.query'], undefined)
assert.equal(sp.attributes['user.email'], undefined)
assert.equal(sp.attributes['user.id'], 'u-1')
assert.equal(sp.attributes['http.response.status_code'], 200)
assert.equal(sp.attributes['url.full'].value, 'https://x.y/a/:id')
assert.equal(scrubSpan({ name: '/freight/RKSF2627000001', attributes: {} }).name, '/freight/:id')

// Replay custom events
assert.deepEqual(scrubDeep({ description: 'https://abc.supabase.co/rest/v1/x?y=1', data: { email: 'a@b.com', size: 3 } }), { description: 'https://abc.supabase.co/rest/v1/x', data: { size: 3 } })

console.log('sentry scrub: all checks passed')
