// kr/027: run by GitHub after every push to main (.github/workflows/after-release.yml). It waits until the website serves this release, opens the key screens, and when they fail
// twice it puts the website back to the last release that passed this check, then mails the owners. It never touches the database: an undo there is always asked first.
//
//   SHA=<commit> node scripts/after-release.mjs           (settings by hand: docs/GOING_BACK.md)
//   SHA=<commit> node scripts/after-release.mjs --look     only looks and says; puts nothing back, mails nothing
//
// Without VERCEL_TOKEN it can look but not put back; without the mail settings GitHub's own "failed" mail to the person who pushed is the only one. Both are said in the output.
import { createRequire } from 'node:module'
import { appendFileSync } from 'node:fs'
import path from 'node:path'

const env = process.env
const SITE = (env.SITE_URL || 'https://www.shippingdesk.in').replace(/\/$/, '')
const VERCEL = env.VERCEL_API || 'https://api.vercel.com', GITHUB = env.GITHUB_API_URL || 'https://api.github.com', MAIL = env.MAIL_API || 'https://api.resend.com'
const SHA = env.SHA || env.GITHUB_SHA || '', LOOK = process.argv.includes('--look')
const WAIT = Number(env.WAIT_MINUTES || 15) * 60_000, POLL = Number(env.POLL_MS || 10_000), AGAIN = Number(env.AGAIN_MS || 45_000)
const SCREENS = ['/', '/portal', '/privacy']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const say = (t) => { console.log(t); if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${t}\n\n`) }
const get = (url, o = {}) => fetch(url, { ...o, signal: AbortSignal.timeout(20_000) })

const team = env.VERCEL_TEAM_ID ? `&teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}` : ''
const canVercel = !!(env.VERCEL_TOKEN && env.VERCEL_PROJECT_ID)
async function vercel(url, method = 'GET') {
  const r = await get(`${VERCEL}${url}${url.includes('?') ? '' : '?'}${team}`, { method, headers: { Authorization: `Bearer ${env.VERCEL_TOKEN}`, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) })
  if (!r.ok) throw new Error(`Vercel answered ${r.status}`)
  return r.json().catch(() => ({}))
}
const deployments = async () => (await vercel(`/v6/deployments?projectId=${encodeURIComponent(env.VERCEL_PROJECT_ID)}&target=production&limit=30`)).deployments ?? []
const shaOf = (d) => d.meta?.githubCommitSha ?? ''
const served = async () => { try { return String((await (await get(`${SITE}/version.json?t=${Date.now()}`, { cache: 'no-store' })).json()).build ?? '') } catch { return '' } }
const isServed = (build, sha) => sha.length >= 12 && build.startsWith(sha.slice(0, 12))

/** 'served' | 'not built' | 'late'. A newer push to main cancels this run and has its own. */
async function waitForRelease() {
  const end = Date.now() + WAIT
  let promoted = false
  while (Date.now() < end) {
    if (isServed(await served(), SHA)) return 'served'
    if (canVercel) {
      const list = await deployments().catch(() => []), mine = list.find((d) => shaOf(d) === SHA)
      if (mine && ['ERROR', 'CANCELED'].includes(mine.state ?? mine.readyState)) return 'not built'
      // after the website was put back once, Vercel no longer switches by itself: the next release is switched on here
      if (mine && (mine.state ?? mine.readyState) === 'READY' && !promoted && !LOOK && Date.now() - (mine.ready ?? 0) > Math.min(120_000, WAIT / 3)) {
        promoted = true; say('The release is built but not served (the website was put back before). Switching it on.')
        await vercel(`/v10/projects/${encodeURIComponent(env.VERCEL_PROJECT_ID)}/promote/${mine.uid}`, 'POST').catch((e) => say(`Could not switch it on: ${e.message}`))
      }
    }
    await sleep(POLL)
  }
  return 'late'
}

/** Opens the key screens as a visitor, and asks for every file of the release. Returns what is wrong. */
async function look() {
  const bad = []
  let files = []
  try { const j = await (await get(`${SITE}/build-files.json?t=${Date.now()}`)).json(); files = (Array.isArray(j) ? j : j.files ?? Object.keys(j)).filter((f) => typeof f === 'string' && /\.(js|css)$/.test(f)) } catch { bad.push('The list of files does not open.') }
  const missing = []
  for (let i = 0; i < files.length; i += 20) await Promise.all(files.slice(i, i + 20).map(async (f) => {
    const r = await get(`${SITE}/${f.replace(/^\//, '').replace(/^(?!assets\/)/, 'assets/')}`, { method: 'HEAD' }).catch(() => null)
    if (!r?.ok || /text\/html/.test(r.headers.get('content-type') ?? '')) missing.push(f)
  }))
  if (missing.length) bad.push(`${missing.length} of ${files.length} files are missing, such as ${missing[0]}.`)
  const { chromium } = createRequire(env.PW_DIR ? path.join(env.PW_DIR, 'x.js') : import.meta.url)(env.PW_NAME || 'playwright-core')
  const b = await chromium.launch(env.PW_CHANNEL ? { channel: env.PW_CHANNEL } : {})
  try {
    for (const s of SCREENS) {
      const p = await b.newPage({ viewport: { width: 1280, height: 800 } }), faults = []
      p.on('pageerror', (e) => faults.push(e.message.slice(0, 160)))
      p.on('response', (r) => { if (r.url().startsWith(SITE) && r.status() >= 400) faults.push(`${r.status()} ${r.url().slice(SITE.length, SITE.length + 100)}`) })
      try {
        const r = await p.goto(SITE + s, { waitUntil: 'load', timeout: 30_000 })
        if (!r?.ok()) faults.push(`answered ${r?.status()}`)
        await p.waitForFunction(() => document.body.innerText.trim().length > 40, null, { timeout: 20_000 }).catch(() => faults.push('stays empty'))
        await p.waitForTimeout(1500)
        if (/something went wrong|failed to load/i.test(await p.locator('body').innerText())) faults.push('shows an error')
        if (s === '/' && !(await p.locator('input').count())) faults.push('has no sign-in box')
      } catch (e) { faults.push(e.message.split('\n')[0].slice(0, 160)) }
      if (faults.length) bad.push(`Screen ${s}: ${faults.slice(0, 3).join('; ')}`)
      await p.close()
    }
  } finally { await b.close() }
  return bad
}

/** The last release that passed this check, other than this one. */
async function lastGood() {
  const r = await get(`${GITHUB}/repos/${env.GITHUB_REPOSITORY}/actions/workflows/after-release.yml/runs?branch=main&status=success&per_page=30`, { headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json' } })
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`)
  const good = ((await r.json()).workflow_runs ?? []).map((x) => x.head_sha).filter((s) => s !== SHA)
  const ready = (await deployments()).filter((d) => (d.state ?? d.readyState) === 'READY')
  for (const s of good) { const d = ready.find((x) => shaOf(x) === s); if (d) return d }
  return null
}

async function mail(subject, text) {
  if (LOOK) return
  const to = (env.ALERT_MAIL_TO ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  if (!to.length || !env.ALERT_MAIL_FROM || !env.RESEND_API_KEY) { say('No mail went out: the mail settings are not there (docs/GOING_BACK.md).'); return }
  const r = await get(`${MAIL}/emails`, { method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: env.ALERT_MAIL_FROM, to, subject, text }) }).catch(() => null)
  say(r?.ok ? 'The owners were mailed.' : 'The mail service did not take the mail.')
}

if (!/^[0-9a-f]{40}$/.test(SHA)) { console.error('SHA must be the full commit.'); process.exit(2) }
const how = await waitForRelease(), short = SHA.slice(0, 8)
if (how !== 'served') {
  const text = how === 'not built' ? `Release ${short} did not build. The website still shows the release before it.` : `Release ${short} is not on the website after ${Math.round(WAIT / 60_000)} minutes. The website still shows an older release.`
  say(text); await mail(`ShippingDesk: release ${short} is not live`, text); process.exit(1)
}
let bad = await look()
if (bad.length) { say(`Something is wrong, looking once more: ${bad.join(' ')}`); await sleep(AGAIN); bad = await look() }
if (!bad.length) { say(`Release ${short} is live and the key screens open.`); process.exit(0) }

say(`Release ${short} fails:\n${bad.map((x) => `- ${x}`).join('\n')}`)
let end = 'The website was NOT put back: '
if (LOOK) end += 'this run only looks.'
else if (!canVercel) end += 'the Vercel settings are not there (docs/GOING_BACK.md). Put it back by hand: Vercel, Deployments, the one before, Instant Rollback.'
else try {
  const to = await lastGood()
  if (!to) end += 'no earlier release has passed this check yet. Put it back by hand: Vercel, Deployments, the one before, Instant Rollback.'
  else {
    await vercel(`/v1/projects/${encodeURIComponent(env.VERCEL_PROJECT_ID)}/rollback/${to.uid}`, 'POST')
    let back = false
    for (let i = 0; i < 18 && !back; i++) { await sleep(POLL); back = isServed(await served(), shaOf(to)) }
    end = back ? `The website is back on release ${shaOf(to).slice(0, 8)}.` : `The website was told to go back to ${shaOf(to).slice(0, 8)}, but it does not show it yet. Look at it now.`
  }
} catch (e) { end += `${e.message}. Put it back by hand: Vercel, Deployments, the one before, Instant Rollback.` }
const text = `${end}\n\nWhat failed in release ${short}:\n${bad.map((x) => `- ${x}`).join('\n')}\n\nThe database was not changed. If this release had database files, they are still in place; undoing them is a separate step that is always asked first.`
say(end); await mail(`ShippingDesk: release ${short} failed${/is back on/.test(end) ? ', the website went back' : ''}`, text)
process.exit(1)
