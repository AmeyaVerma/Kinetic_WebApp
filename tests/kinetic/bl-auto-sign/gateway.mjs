// A small stand-in for the live server, for tests on a copy of the database: sign-in tokens, the REST part (PostgREST), files (with the
// database's own storage rules, asked as the caller) and the real sign-document function (Deno). Nothing here talks to the internet.
//   PORT, REST (PostgREST address), FN (the function's address), DB (database), FILES (folder), JWT_SECRET
import http from 'node:http'
import crypto from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { execFileSync } from 'node:child_process'

const { PORT, REST, FN, DB, FILES, JWT_SECRET } = process.env
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url')
export const token = (claims) => { const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400, ...claims })}`; return `${h}.${crypto.createHmac('sha256', JWT_SECRET).update(h).digest('base64url')}` }
const claimsOf = (auth) => {
  const [h, p, s] = String(auth ?? '').replace(/^Bearer /, '').split('.')
  if (!s || crypto.createHmac('sha256', JWT_SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null
  const c = JSON.parse(Buffer.from(p, 'base64url')); return c.exp * 1000 > Date.now() ? c : null
}
const q = (s) => `'${String(s).replaceAll("'", "''")}'`
/** What the storage rules of the database let this caller do. */
const sqlAs = (c, sql) => {
  const role = c?.role === 'service_role' ? 'service_role' : c?.sub ? 'authenticated' : 'anon'
  return execFileSync('psql', ['-h', '/var/run/postgresql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', DB, '-c', `begin; select set_config('request.jwt.claims', ${q(JSON.stringify(c ?? {}))}, true), set_config('role', ${q(role)}, true); ${sql}; commit;`], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim().split('\n').slice(1).join('\n')
}
const file = (bucket, name) => join(FILES, bucket, name)
/** the PDF or picture in a plain or multipart upload */
const bodyOf = (req, raw) => {
  const m = /boundary=(.+)$/.exec(req.headers['content-type'] ?? '')
  if (!m) return raw
  const parts = raw.toString('latin1').split(`--${m[1]}`).filter((p) => p.includes('filename='))
  const p = parts[0] ?? '', at = p.indexOf('\r\n\r\n'); return Buffer.from(p.slice(at + 4, -2), 'latin1')
}
if (PORT) http.createServer((req, res) => {
  const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
  const say = (s, body, type = 'application/json') => { res.writeHead(s, { ...H, 'content-type': type }); res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body)) }
  // the function answers its own preflight and names the headers it takes, as on the live server
  const own = new URL(req.url, 'http://x').pathname.startsWith('/functions/v1/')
  if (req.method === 'OPTIONS' && !own) return say(204, '')
  const chunks = []; req.on('data', (d) => chunks.push(d)); req.on('end', async () => {
    const raw = Buffer.concat(chunks), u = new URL(req.url, 'http://x'), c = claimsOf(req.headers.authorization)
    try {
      if (u.pathname === '/auth/v1/user') return c?.sub ? say(200, { id: c.sub, aud: 'authenticated', role: 'authenticated', email: 'x@example.com', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }) : say(401, { msg: 'invalid JWT' })
      const pass = async (to) => {
        const h = { ...req.headers }; for (const k of ['host', 'connection', 'content-length', 'transfer-encoding', 'apikey', 'origin', 'referer']) delete h[k]
        if (!c) delete h.authorization
        else if (to.startsWith(FN)) h.authorization = req.headers.authorization
        const a = await fetch(to, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw }), t = Buffer.from(await a.arrayBuffer())
        const out = own ? {} : { ...H }; for (const k of ['content-type', 'content-range', ...(own ? Object.keys(H) : [])]) if (a.headers.get(k)) out[k] = a.headers.get(k)
        res.writeHead(a.status, out); res.end(t)
      }
      if (u.pathname.startsWith('/rest/v1/')) return await pass(REST + u.pathname.slice(8) + u.search)
      if (u.pathname.startsWith('/functions/v1/')) return await pass(FN)
      const m = /^\/storage\/v1\/object\/(?:(sign|authenticated|public|info)\/)?([a-z-]+)(?:\/(.+))?$/.exec(u.pathname)
      if (!m) return say(404, { error: 'not_found' })
      const [, how, bucket, enc] = m, name = enc ? decodeURIComponent(enc) : null
      const visible = (n) => sqlAs(c, `select count(*) from storage.objects where bucket_id = ${q(bucket)} and name = ${q(n)}`) === '1'
      if (req.method === 'POST' && !how) {
        try { sqlAs(c, `insert into storage.objects (bucket_id, name) values (${q(bucket)}, ${q(name)})`) } catch (e) { return say(400, { statusCode: '403', error: 'Unauthorized', message: /row-level|permission/.test(String(e.stderr)) ? 'new row violates row-level security policy' : String(e.stderr) }) }
        mkdirSync(dirname(file(bucket, name)), { recursive: true }); writeFileSync(file(bucket, name), bodyOf(req, raw)); return say(200, { Key: `${bucket}/${name}`, Id: 'i' })
      }
      if (req.method === 'POST' && how === 'sign') return visible(name) ? say(200, { signedURL: `/object/sign/${bucket}/${enc}?token=${token({ url: `${bucket}/${name}` })}` }) : say(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
      if (req.method === 'DELETE') {
        const { prefixes } = JSON.parse(raw), gone = prefixes.filter((n) => sqlAs(c, `with d as (delete from storage.objects where bucket_id = ${q(bucket)} and name = ${q(n)} returning 1) select count(*) from d`) === '1')
        for (const n of gone) rmSync(file(bucket, n), { force: true }); return say(200, gone.map((n) => ({ name: n })))
      }
      const t = u.searchParams.get('token'), ok = how === 'sign' ? claimsOf(t)?.url === `${bucket}/${name}` : how === 'public' ? false : visible(name)
      if (!ok || !existsSync(file(bucket, name))) return say(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })
      return say(200, readFileSync(file(bucket, name)), /png$/.test(name) ? 'image/png' : 'application/pdf')
    } catch (e) { say(500, { error: String(e.stderr ?? e.message) }) }
  })
}).listen(Number(PORT))
