/**
 * Small touches that answer back (siddharth, 31 Dec: "for 133, put all animations"), RKS, Kinetic and Fedrex. Each one plays only for something the person has
 * just done, lies over the page without taking a click, and is not there at all with "Reduce motion". The page's own content is never replaced: what moves is a
 * drawing laid over it, so React keeps every node it made. The numbers are those of the preview. Styles: styles/touches.css.
 */
import { motionOn } from './motionKit'
import { containerNoProblem } from './containerNo'
import { fieldTakesContainerNo, isFillWord, isSealField, isNeeded, normaliseNo, totalsDiffer } from './touchRules'

const SPRING = 'cubic-bezier(.3, 1.5, .5, 1)', OUT = 'cubic-bezier(.2, .8, .25, 1)', IO = 'cubic-bezier(.6, 0, .3, 1)'
type Frames = PropertyIndexedKeyframes | Keyframe[]
const an = (e: Element | null | undefined, k: Frames, ms: number, o: KeyframeAnimationOptions = {}): Promise<unknown> =>
  e && e.animate ? e.animate(k, { duration: ms, easing: OUT, fill: 'both', ...o }).finished.catch(() => undefined) : Promise.resolve()
/** The same, but the element is left exactly as it was: for things that belong to the page. */
const nudge = (e: Element | null | undefined, k: Frames, ms: number, o: KeyframeAnimationOptions = {}) => an(e, k, ms, { ...o, fill: 'none' })
const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms))
const ring = (a = .55, to = 10): PropertyIndexedKeyframes => ({ boxShadow: [`0 0 0 0 rgba(var(--lq-3), ${a})`, `0 0 0 ${to}px rgba(var(--lq-3), 0)`] })
const shown = (e: Element | null | undefined): e is HTMLElement => { if (!e || !e.isConnected) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight }

/** A drawing over the page. It goes by itself, whatever happens to the page under it. */
function over(cls: string, html: string, at: { left: number; top: number; width?: number; height?: number }, life = 2600): HTMLElement {
  const d = document.createElement('div')
  d.className = `tch ${cls}`
  d.setAttribute('aria-hidden', 'true')
  d.style.left = `${at.left}px`; d.style.top = `${at.top}px`
  if (at.width !== undefined) d.style.width = `${at.width}px`
  if (at.height !== undefined) d.style.height = `${at.height}px`
  d.innerHTML = html
  document.body.appendChild(d)
  window.setTimeout(() => d.remove(), life)
  return d
}
const boxOf = (e: Element) => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height } }

let ids = 0
const WAVE = `M0 14${Array.from({ length: 16 }, (_, i) => ` q12.5 ${i % 2 ? 14 : -14} 25 0`).join('')} V200 H0 Z`
/** The company's liquid, to be poured into a box. */
const pourHtml = () => { const id = `tch-g${ids += 1}`; return `<span class="tch-pour"><span><svg viewBox="0 0 400 200" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:rgb(var(--lq-3))"/><stop offset=".5" style="stop-color:rgb(var(--lq-1))"/><stop offset="1" style="stop-color:rgb(var(--lq-2))"/></linearGradient></defs><path d="${WAVE}" fill="url(#${id})"/></svg></span></span>` }
function rise(host: Element, from: number, to: number, ms: number, o: KeyframeAnimationOptions = {}) {
  const d = host.querySelector('.tch-pour > span')
  void an(d?.firstElementChild, { transform: ['translateX(0)', 'translateX(-50%)'] }, 1800, { iterations: 3, easing: 'linear' })
  return an(d, { transform: [`translateY(${from}%)`, `translateY(${to}%)`] }, ms, { easing: IO, ...o })
}
const TICK = (z: number) => `<svg class="tch-tick" width="${z}" height="${z}" viewBox="0 0 16 16"><path d="M3.4 8.6l3.1 3.1 6.1-6.9"/></svg>`
const draw = (host: Element, ms = 230) => an(host.querySelector('.tch-tick path'), { strokeDashoffset: [20, 0] }, ms, { easing: 'ease-out' })

/* ── 1. Save gathers into a drop, fills with the colour and becomes a tick ── */
export function dropSaved(btn: HTMLElement | null | undefined) {
  if (!btn || !motionOn() || !btn.isConnected || btn.dataset.mSaved) return
  const r = btn.getBoundingClientRect(), css = getComputedStyle(btn)
  if (!r.width || !r.height) return
  const wide = r.width >= 84, z = Math.round(Math.min(r.height, 46)), still = css.position === 'static'
  const see = (c: string) => c && c !== 'transparent' && !/, 0\)$/.test(c)
  const c = document.createElement('span')
  c.className = 'tch-drop'
  c.setAttribute('aria-hidden', 'true')
  c.innerHTML = `<span class="tch-blob" style="height:${r.height}px;background:${see(css.backgroundColor) ? css.backgroundColor : 'rgb(var(--lq-1))'}">${pourHtml()}${TICK(Math.round(z * .5))}<b>Saved</b></span>`
  if (still) btn.style.position = 'relative'
  btn.dataset.mSaved = 'drop'
  btn.appendChild(c)
  const blob = c.firstElementChild as HTMLElement, W = `${r.width}px`, D = `${z}px`, H = `${r.height}px`, flat = css.borderRadius || '10px'
  const end = () => { c.remove(); if (still) btn.style.position = ''; delete btn.dataset.mSaved }
  const last = window.setTimeout(end, 2200)
  // a page that writes the button's words anew takes the drawing away: the button is itself again at once
  const gone = new MutationObserver(() => { if (!btn.contains(c)) { gone.disconnect(); window.clearTimeout(last); end() } })
  gone.observe(btn, { childList: true })
  void (async () => {
    await an(blob, { width: [W, D], height: [H, D], borderRadius: [flat, '99px'] }, 220, { easing: IO })
    void rise(blob, 110, -8, 280)
    await an(blob, { transform: ['scale(1, 1)', 'scale(.86, 1.16)', 'scale(1.12, .9)', 'scale(1)'] }, 320)
    await draw(blob)
    await wait(180)
    if (wide) { void an(blob.querySelector('.tch-tick'), { opacity: [1, 0] }, 100); void an(blob.querySelector('b'), { opacity: [0, 1] }, 160, { delay: 90 }) }
    await an(blob, { width: [D, W], height: [D, H], borderRadius: ['99px', flat] }, 280, { easing: SPRING })
    await wait(wide ? 260 : 60)
    await an(c, { opacity: [1, 0] }, 140)
    gone.disconnect(); window.clearTimeout(last); end()
  })()
}

/* ── 2. A step just ticked: a small bounce and one ring ── */
export function tickBounce(el: Element | null | undefined) {
  if (!shown(el) || !motionOn()) return
  void nudge(el, { transform: ['scale(.8)', 'scale(1.24)', 'scale(1)'] }, 420, { easing: SPRING })
  void nudge(el, ring(.5, 12), 520)
}

/** The step's own line is drawn anew after the save, so its tick is looked for a little later. */
export function bounceStep(id: string, ms = 260) {
  if (!motionOn()) return
  let tries = 6
  const go = () => {
    const li = document.getElementById(id), t = li?.querySelector('.bk-step-done, [data-tick-done]')
    if (t) { tickBounce(t); return }
    if ((tries -= 1) > 0) window.setTimeout(go, 220)
  }
  window.setTimeout(go, ms)
}

/* ── 3. A container number that is right gets a wash of green, a wrong one shakes ── */
export function judgeNo(box: HTMLInputElement) {
  if (!shown(box) || !motionOn()) return
  if (containerNoProblem(normaliseNo(box.value)) !== null) {
    void nudge(box, { transform: [0, -6, 5, -4, 3, 0].map((x) => `translateX(${x}px)`) }, 340, { easing: 'ease-out' })
    void nudge(box, { boxShadow: ['0 0 0 0 rgba(220, 38, 38, .5)', '0 0 0 7px rgba(220, 38, 38, 0)'] }, 560)
    return
  }
  const o = over('tch-wash', '<i></i>', boxOf(box), 760)
  o.style.borderRadius = getComputedStyle(box).borderRadius
  void an(o.firstElementChild, { transform: ['translateX(-101%)', 'translateX(101%)'] }, 620)
  void nudge(box, { boxShadow: ['0 0 0 0 rgba(16, 185, 129, .5)', '0 0 0 9px rgba(16, 185, 129, 0)'] }, 620)
}

/* ── 4. A paper sinks into the place it was dropped, and each field it filled lights up ── */
const PAPER = (t: string) => `<svg width="38" height="47" viewBox="0 0 44 54"><path d="M3 2h27l11 11v39H3z" fill="#fff" stroke="rgb(var(--lq-1))" stroke-width="2"/><path d="M30 2v11h11" fill="none" stroke="rgb(var(--lq-1))" stroke-width="2"/><text x="22" y="37" text-anchor="middle" font-size="12" font-weight="700" fill="rgb(var(--lq-2))">${t}</text></svg>`
export function sinkPaper(host: Element | null | undefined, name = '') {
  if (!shown(host) || !motionOn()) return
  const r = host.getBoundingClientRect(), ext = (/\.([a-z0-9]{2,4})$/i.exec(name)?.[1] ?? 'pdf').toUpperCase().replace(/[^A-Z0-9]/g, '')
  const pool = over('tch-pool', pourHtml(), boxOf(host), 1500)
  pool.style.borderRadius = getComputedStyle(host).borderRadius
  const p = over('tch-paper', PAPER(ext), { left: r.left + r.width / 2 - 19, top: r.top + Math.min(r.height / 2, 70) - 24 }, 1500)
  void (async () => {
    await an(p, { transform: ['translateY(-64px) rotate(-9deg)', 'translateY(0) rotate(3deg)'], opacity: [0, 1] }, 280, { easing: 'cubic-bezier(.5, 0, .9, .6)' })
    void rise(pool, 115, 30, 400, { easing: SPRING })
    await an(p, { transform: ['translateY(0) rotate(3deg)', 'translateY(12px) rotate(-2deg)', 'translateY(5px) rotate(0)'] }, 320)
    void an(p, { opacity: [1, 0], transform: ['translateY(5px)', 'translateY(34px)'] }, 260)
    await wait(140)
    void an(pool, { opacity: [1, 0] }, 320)
  })()
}
type Box = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
const FIELDS = 'input:not([type=file], [type=checkbox], [type=radio], [type=hidden], [type=password], [type=search]), select, textarea'
const fieldsOf = (root: ParentNode): Box[] => [...root.querySelectorAll<Box>(FIELDS)]
let watching = 0
/** Until the person does something else: the fields a reader fills, in their order. Only the look is touched, never a value. */
export function watchFill(from: Element | null | undefined, forMs = 45_000) {
  if (!motionOn()) return
  const me = watching += 1, page = window.location.pathname
  const root = from?.closest('[role=dialog]') ?? document.querySelector('main') ?? document.body
  const was = new Map<Box, string>(fieldsOf(root).map((f) => [f, f.value])), typed = new Set<EventTarget>()
  const onType = (e: Event) => { if (e.isTrusted && e.target) typed.add(e.target) }
  root.addEventListener('input', onType, true)
  const t0 = Date.now(), stop = () => { window.clearInterval(t); root.removeEventListener('input', onType, true) }
  const t = window.setInterval(() => {
    if (me !== watching || Date.now() - t0 > forMs || page !== window.location.pathname || !root.isConnected || !motionOn()) { stop(); return }
    const now = fieldsOf(root), hit = now.filter((f) => was.has(f) && !typed.has(f) && f !== document.activeElement && f.value.trim() && f.value !== was.get(f))
    for (const f of now) was.set(f, f.value)
    if (hit.length) { stop(); fieldsFilled(hit) }
  }, 250)
}
export function fieldsFilled(list: Element[]) {
  if (!motionOn()) return
  list.filter(shown).slice(0, 16).forEach((f, i) => {
    void nudge(f, { boxShadow: ['0 0 0 0 rgba(var(--lq-3), .6)', '0 0 0 7px rgba(var(--lq-3), 0)'] }, 600, { delay: i * 110 })
    const o = over('tch-lit', '', boxOf(f), 700 + i * 110)
    o.style.borderRadius = getComputedStyle(f).borderRadius
    void an(o, { opacity: [0, .34, 0] }, 620, { delay: i * 110 })
  })
}

/* ── 5. The colour runs on to the next stage ── */
export function flowStage(from: Element | null | undefined, to: Element | null | undefined) {
  if (!shown(to) || !motionOn()) return
  const land = () => { void nudge(to, { transform: ['scale(1)', 'scale(1.35)', 'scale(1)'] }, 420, { easing: SPRING }); void nudge(to, ring(.6, 12), 520) }
  if (!shown(from)) { land(); return }
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect()
  const x = a.left + a.width / 2, y = a.top + a.height / 2, dx = b.left + b.width / 2 - x, dy = b.top + b.height / 2 - y
  if (Math.abs(dy) > 60) { land(); return } // the stages stand under each other: only the new one answers
  const o = over('tch-run', '', { left: x, top: y - 4, width: Math.max(8, dx), height: 8 }, 1300)
  void an(o, { clipPath: ['inset(0 100% 0 0 round 9px)', 'inset(0 0 0 0 round 9px)'] }, 560, { easing: IO }).then(() => { land(); void an(o, { opacity: [1, 0] }, 320) })
}
/** A word that changed turns over. */
export function flipWord(el: Element | null | undefined, delay = 0) {
  if (!shown(el) || !motionOn()) return
  void nudge(el, { transform: ['perspective(300px) rotateX(-90deg)', 'perspective(300px) rotateX(0)'] }, 320, { easing: SPRING, delay })
}

/* ── 6. A finished booking: a ripple crosses it and its line sails off ── */
export function ripple(el: Element | null | undefined) {
  if (!shown(el) || !motionOn()) return
  const o = over('tch-ripple', '<i></i>', boxOf(el), 800)
  o.style.borderRadius = getComputedStyle(el).borderRadius
  const w = el.getBoundingClientRect().width
  void an(o.firstElementChild, { transform: ['scale(0)', `scale(${Math.ceil(w / 9)})`], opacity: [.55, 0] }, 720)
}
/** The rows leave one after another; resolves when they are gone from sight. The list itself is redrawn by its own page. */
export async function sailOff(rows: Element[]) {
  if (!motionOn()) return
  const go = rows.filter(shown).slice(0, 8)
  if (!go.length) return
  await Promise.all(go.map(async (r, i) => {
    await wait(i * 70)
    ripple(r)
    await wait(200)
    const a = r.animate({ transform: ['none', 'translateX(-8px)', 'translateX(60%)'], opacity: [1, 1, 0] }, { duration: 340, easing: IO, fill: 'forwards' })
    await a.finished.catch(() => undefined)
    window.setTimeout(() => a.cancel(), 1500) // a row that stays after all (it could not be closed) comes back
  }))
}
export function countUp(el: Element | null | undefined) {
  if (shown(el) && motionOn()) void nudge(el, { transform: ['scale(1)', 'scale(1.5)', 'scale(1)'] }, 420, { easing: SPRING })
}

/* ── 7. A mismatch that was put right: the red melts and drips off ── */
export function melt(el: Element | null | undefined) {
  if (!shown(el) || !motionOn()) return
  const r = el.getBoundingClientRect(), w = Math.min(r.width, 160), n = Math.max(3, Math.min(7, Math.round(w / 20)))
  const o = over('tch-melt', `<i></i>${Array.from({ length: n }, (_, i) => `<b style="left:${Math.round(((i + .5) / n) * 100)}%"></b>`).join('')}`, { left: r.right - w - 6, top: r.bottom - 5, width: w }, 1200)
  void an(o.firstElementChild, { transform: ['scale(1)', 'scale(.9, 1.8)', 'scale(0, .3)'], opacity: [1, 1, 0] }, 480)
  o.querySelectorAll('b').forEach((d, i) => void an(d, { opacity: [0, 1, 1, 0], transform: ['translateY(0) scale(.6)', 'translateY(3px) scale(1, 1.3)', 'translateY(22px)', 'translateY(36px) scale(.5)'] }, 620, { delay: i * 55, easing: 'ease-in' }))
  void nudge(el, { backgroundColor: ['rgba(16, 185, 129, .28)', 'rgba(16, 185, 129, 0)'] }, 900, { delay: 260 })
}

/* ── 8. The missing field calls: a drop leaps from the button to the box ── */
export function leapTo(field: Element | null | undefined, btn: Element | null | undefined) {
  if (!shown(field) || !motionOn()) return
  const f = field.getBoundingClientRect(), pulse = () => void nudge(field, ring(.6, 9), 560, { iterations: 2 })
  if (!shown(btn)) { pulse(); return }
  const b = btn.getBoundingClientRect(), x = b.left + b.width / 2 - 8, y = b.top + b.height / 2 - 8
  const dx = f.left + Math.min(26, f.width / 2) - 8 - x, dy = f.top + f.height / 2 - 8 - y, top = Math.min(0, dy) - 46
  const o = over('tch-bead', '', { left: x, top: y }, 1000)
  void an(o, { transform: ['translate(0, 0) scale(1)', `translate(${dx * .4}px, ${top}px) scale(.8, 1.25)`, `translate(${dx}px, ${dy}px) scale(1)`], offset: [0, .5, 1] }, 480, { easing: 'ease-in-out' }).then(() => {
    void an(o, { opacity: [1, 0], transform: [`translate(${dx}px, ${dy}px) scale(1)`, `translate(${dx}px, ${dy}px) scale(4)`] }, 260)
    pulse()
  })
}

/** A grey "Next": the first box still needed is brought into view and called. `needed`: the words of "Still needed". */
export function callMissing(btn: HTMLElement, needed: readonly string[]) {
  const form = btn.closest('[role=dialog]')
  if (!form) return
  const all = [...form.querySelectorAll<HTMLElement>('.bk-label')].filter((l) => l.parentElement), bare = (l: Element) => (l.textContent ?? '').replace(/\*.*$/, '').trim()
  const boxOf = (l: HTMLElement) => l.parentElement!.querySelector<HTMLElement>(FIELDS) ?? l.parentElement!.querySelector<HTMLElement>('button')
  const at = all.find((l) => isNeeded(bare(l), needed)) ?? all.find((l) => l.parentElement!.querySelector(':scope > [role=alert]')) ?? all.find((l) => {
    const b = /\*/.test(l.textContent ?? '') ? boxOf(l) : null
    return !!b && (b.matches(FIELDS) ? !(b as HTMLInputElement).value.trim() : b.hasAttribute('aria-pressed') && !l.parentElement!.querySelector('[aria-pressed=true]'))
  }) ?? all.find((l) => /\*/.test(l.textContent ?? '') && boxOf(l)?.matches('button:not([aria-pressed])')) // "Add containers"
  const box = at && boxOf(at)
  if (!box) return
  box.scrollIntoView({ block: 'nearest' })
  leapTo(box, btn)
}

/* ── 10. The amount flies into the total ── */
export function flyToTotal(from: { left: number; top: number }, text: string, total: Element | null | undefined) {
  if (!shown(total) || !motionOn()) return
  const t = total.getBoundingClientRect()
  const o = over('tch-fly', '', from, 1000)
  o.textContent = text
  const dx = t.right - o.getBoundingClientRect().width - from.left, dy = t.top - from.top
  void an(o, { opacity: [0, 1, 1, 0], transform: ['none', 'translate(0, -10px) scale(1.15)', `translate(${dx * .9}px, ${dy * .85}px) scale(1)`, `translate(${dx}px, ${dy}px) scale(.5)`], offset: [0, .2, .85, 1] }, 560, { easing: 'ease-in-out' })
    .then(() => nudge(total, { transform: ['scale(1)', 'scale(1.12)', 'scale(1)'] }, 360, { easing: SPRING }))
}

/* ── 11. Containers land on the pile as they are counted ── */
export function stackBoxes(anchor: Element | null | undefined, was: number, n: number) {
  if (!shown(anchor) || !motionOn() || n <= was || n > 200) return
  const r = anchor.getBoundingClientRect(), all = Math.min(n, 12), old = Math.min(was, all - 1), cols = Math.min(6, all), up = Math.ceil(all / 6)
  const w = cols * 34 + 14, h = up * 17 + 18
  const o = over('tch-pile', `${Array.from({ length: all }, (_, i) => `<svg width="31" height="15" viewBox="0 0 31 15" style="left:${8 + (i % 6) * 34}px;bottom:${7 + Math.floor(i / 6) * 17}px"><rect width="31" height="15" rx="1.5" fill="rgb(var(--lq-${(i % 3) + 1}))"/><path d="M5 3v9M10 3v9M15 3v9M20 3v9M25 3v9" stroke="#fff" stroke-opacity=".4"/></svg>`).join('')}<i></i>${n > 12 ? `<b>+${n - 12}</b>` : ''}`,
    { left: Math.max(8, Math.min(r.width > 420 ? r.right - w - 36 : r.left, window.innerWidth - w - 40)), top: r.top - h - 8 > 60 && (r.width > 420 || r.bottom + h + 16 > window.innerHeight) ? r.top - h - 8 : r.bottom + 8, width: w + (n > 12 ? 28 : 0), height: h }, 2000)
  void an(o, { opacity: [0, 1] }, 120)
  o.querySelectorAll('svg').forEach((b, i) => { if (i >= old) void an(b, { opacity: [1, 1, 1, 1], transform: ['translateY(-64px)', 'translateY(0)', 'translateY(-4px)', 'translateY(0)'], offset: [0, .6, .8, 1] }, 340, { easing: 'ease-in', delay: Math.min((i - old) * 70, 560) }) })
  window.setTimeout(() => void an(o, { opacity: [1, 0], transform: ['none', 'translateY(6px)'] }, 260), 1550)
}

/* ── 12. One date, the whole vessel: a wave runs down the bookings ── */
export async function waveRows(rows: Element[]) {
  if (!motionOn()) return
  const go = rows.filter(shown).slice(0, 10)
  go.forEach((r, i) => {
    void nudge(r, { backgroundColor: ['rgba(var(--lq-3), .45)', 'rgba(var(--lq-3), 0)'], transform: ['translateX(0)', 'translateX(6px)', 'translateX(0)'] }, 460, { delay: i * 80 })
    flipWord(r.querySelector('[data-flip]'), i * 80)
  })
  if (go.length) await wait(Math.min(1000, 520 + go.length * 80))
}

/* ── 13. The last tick fills the card ── */
export function fillCard(card: Element | null | undefined, words: string) {
  if (!shown(card) || !motionOn()) return
  const r = card.getBoundingClientRect(), h = Math.min(r.height, 260)
  const o = over('tch-card', `${pourHtml()}<b></b>`, { left: r.left, top: r.top, width: r.width, height: h }, 2400)
  o.style.borderRadius = getComputedStyle(card).borderRadius
  const b = o.lastElementChild as HTMLElement
  b.textContent = words
  void (async () => {
    await rise(o, 115, -12, 560)
    await an(b, { opacity: [0, 1], transform: ['scale(.85)', 'scale(1)'] }, 320, { easing: SPRING })
    await wait(650)
    await an(o, { opacity: [1, 0] }, 340)
  })()
}

/* ── 16. The seal snaps shut ── */
export function snapSeal(box: Element | null | undefined) {
  if (!shown(box) || !motionOn()) return
  const r = box.getBoundingClientRect(), w = 92, inside = r.width > 210
  const o = over('tch-seal', '<svg width="92" height="30" viewBox="40 14 200 56"><g class="bt"><rect x="60" y="33" width="92" height="12" rx="3" fill="#7A8496"/><rect x="44" y="24" width="20" height="30" rx="5" fill="rgb(var(--lq-1))"/></g><g class="cp"><rect x="176" y="19" width="50" height="40" rx="8" fill="rgb(var(--lq-2))"/><rect x="172" y="31" width="8" height="16" fill="#0C0F16"/></g><g class="sp" stroke="rgb(var(--lq-3))" stroke-width="4" stroke-linecap="round" opacity="0"><path d="M168 20l-7-6M168 58l-7 6"/></g></svg>',
    { left: Math.max(4, Math.min(inside ? r.right - w - 6 : r.left + r.width / 2 - w / 2, window.innerWidth - w - 8)), top: inside ? r.top + r.height / 2 - 15 : r.bottom + 4 }, 1500)
  void (async () => {
    const bolt = o.querySelector('.bt')
    void an(o, { opacity: [0, 1] }, 90)
    await an(bolt, { transform: ['none', 'translateX(-10px)'] }, 160)
    await an(bolt, { transform: ['translateX(-10px)', 'translateX(66px)'] }, 130, { easing: 'ease-in' })
    void an(o.querySelector('.cp'), { transform: ['none', 'translateX(9px)', 'translateX(-3px)', 'none'] }, 260)
    void an(o.querySelector('.sp'), { opacity: [1, 0] }, 420)
    void nudge(box, ring(.6, 9), 520)
    await wait(620)
    void an(o, { opacity: [1, 0] }, 220)
  })()
}

/* ── 17. A copy lifts off the page ── */
export function liftCopy(el: Element | null | undefined, text: string) {
  if (!shown(el) || !motionOn()) return
  const r = el.getBoundingClientRect(), own = (el.textContent ?? '').trim() === text.trim() && text.length < 60
  if (own) {
    const css = getComputedStyle(el), o = over('tch-copy', '', { left: r.left, top: r.top }, 900)
    o.textContent = text.trim()
    o.style.font = css.font; o.style.letterSpacing = css.letterSpacing
    void an(o, { opacity: [0, 1, 1, 0], transform: ['none', 'translate(4px, -15px) scale(1.05)', 'translate(40px, -6px) scale(.8)', 'translate(90px, 26px) scale(.3)'] }, 560, { easing: 'ease-in-out' })
  } else {
    const o = over('tch-sheet', '<i></i><i></i>', { left: r.left + r.width / 2 - 9, top: r.top + r.height / 2 - 11 }, 800)
    void an(o, { opacity: [0, 1, 0], transform: ['none', 'translate(3px, -22px) scale(1.15)', 'translate(16px, -34px) scale(.5)'] }, 560)
  }
}

/* ── 18. Undo runs it backwards: the row slides back into its place ── */
const ROWS = 'main tbody > tr, main li, main [data-row], [role=dialog] tbody > tr, [role=dialog] li'
/** Call before the undo; the answer is called once it went through. */
export function beforeUndo(): () => void {
  if (!motionOn()) return () => undefined
  const was = new Set(document.querySelectorAll(ROWS)), words = new Set([...was].map((r) => r.textContent ?? ''))
  return () => {
    const seen = new MutationObserver(() => {
      const back = [...document.querySelectorAll(ROWS)].filter((r) => !was.has(r) && !words.has(r.textContent ?? '') && (r.textContent ?? '').trim())
      if (!back.length) return
      seen.disconnect()
      if (back.length > 3) return // the whole list was drawn anew: which one came back cannot be told
      for (const r of back) {
        void nudge(r, { transform: ['translateX(-60%)', 'none'], opacity: [0, 1] }, 380, { easing: IO })
        void nudge(r, { backgroundColor: ['rgba(var(--lq-3), .45)', 'rgba(var(--lq-3), 0)'] }, 700, { delay: 360 })
      }
    })
    seen.observe(document.body, { childList: true, subtree: true })
    window.setTimeout(() => seen.disconnect(), 4000)
  }
}

/* ── what the person does, for the whole app ── */
const PRESS = 'button, [role=button], input[type=submit]'
const labelOf = (e: Element): string => {
  const own = e.getAttribute('aria-label') || e.closest('label')?.textContent || (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`)?.textContent) || ''
  // a box in a table without a name of its own goes by its column's heading
  const td = own ? null : e.closest('td'), head = td ? td.getAttribute('data-label') ?? td.closest('table')?.tHead?.rows[0]?.cells[td.cellIndex]?.textContent ?? '' : ''
  return `${own} ${e.getAttribute('placeholder') ?? ''} ${head}`.trim()
}
const totalText = () => [...document.querySelectorAll<HTMLElement>('[data-fly-total]')].filter(shown).map((el) => ({ el, was: el.dataset.flyTotal ?? '' }))

let installed = false
/** Once, at start-up (main.tsx). Everything here only listens. */
export function installTouches() {
  if (installed || typeof document === 'undefined') return
  installed = true
  let pressed: HTMLElement | null = null, pressedAt = 0, bad = new Set<Element>(), picked: HTMLElement | null = null, pickedAt = 0
  const judged = new WeakMap<Element, string>(), sealWas = new WeakMap<Element, string>()

  // 8: what was already red before this press does not call
  const look = (btn: HTMLElement, id: number) => {
    if (id !== pressedAt || !motionOn()) return false
    const now = document.activeElement
    const hit = [...document.querySelectorAll('[aria-invalid=true]')].find((e) => !bad.has(e) && shown(e))
      ?? (now && now !== btn && now.matches(FIELDS) && now.matches('[data-bad-date], [aria-invalid=true]') ? now : null)
    if (hit) { leapTo(hit.matches(FIELDS) ? hit : hit.querySelector(FIELDS) ?? hit, btn); pressedAt = 0; return true }
    return false
  }
  document.addEventListener('click', (e) => {
    if (!motionOn()) return
    const btn = (e.target as Element | null)?.closest?.(PRESS) as HTMLElement | null
    if (!btn) return
    pressed = btn; pressedAt = performance.now(); bad = new Set(document.querySelectorAll('[aria-invalid=true]'))
    const id = pressedAt
    for (const ms of [60, 200, 420, 700]) window.setTimeout(() => { if (btn.isConnected) look(btn, id) }, ms)
    picked = btn; pickedAt = Date.now()
    const label = btn.getAttribute('aria-label') || (btn.textContent ?? '').trim()
    if (isFillWord(label)) watchFill(btn, 6000); else watching += 1 // another press: the watch for a reader's answer ends
    lineChanged(btn, 260)
  }, true)
  document.addEventListener('invalid', (e) => { if (pressedAt && performance.now() - pressedAt < 400) { leapTo(e.target as Element, pressed); pressedAt = 0 } }, true)

  // 10: a line's amount and the total it goes into
  const lineChanged = (from: Element, ms: number) => {
    const before = totalText()
    if (!before.length) return
    const r = from.getBoundingClientRect(), at = { left: r.left, top: r.top }
    window.setTimeout(() => {
      for (const b of before) {
        const d = b.el.isConnected ? totalsDiffer(b.was, b.el.dataset.flyTotal ?? '') : null
        if (d) { flyToTotal(at, d, b.el); return }
      }
    }, ms)
  }

  document.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement | null
    if (!t || t.tagName !== 'INPUT' || !motionOn()) return
    const v = normaliseNo(t.value)
    if (v.length !== 11) { judged.delete(t); return }
    if (judged.get(t) === v || !fieldTakesContainerNo(t.type, `${t.getAttribute('role') ?? ''} ${labelOf(t)}`, v)) return
    judged.set(t, v)
    requestAnimationFrame(() => judgeNo(t))
  }, true)
  document.addEventListener('focusin', (e) => {
    const t = e.target as HTMLInputElement | null
    if (t?.tagName === 'INPUT') { sealWas.set(t, t.value); for (const x of totalText()) x.el.dataset.flyWas = x.was }
  }, true)
  document.addEventListener('focusout', (e) => {
    const t = e.target as HTMLInputElement | null
    if (!t || t.tagName !== 'INPUT' || !motionOn()) return
    const was = sealWas.get(t), v = t.value.trim()
    if (was !== undefined && v && v !== was.trim() && isSealField(labelOf(t))) snapSeal(t)
    if (was !== undefined && v !== was.trim()) {
      const r = t.getBoundingClientRect()
      for (const x of totalText()) { const d = x.el.dataset.flyWas ? totalsDiffer(x.el.dataset.flyWas, x.was) : null; if (d) { flyToTotal({ left: r.left, top: r.top }, d, x.el); break } }
    }
  }, true)

  // 4: a paper chosen or dropped
  document.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement | null
    if (!t || t.type !== 'file' || !t.files?.length) return
    const near = picked && Date.now() - pickedAt < 180_000 && picked.isConnected ? picked : t.closest('label') ?? t.parentElement
    sinkPaper(near?.closest('[data-drop]') ?? near, t.files[0].name); watchFill(near)
  }, true)
  document.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0], t = e.target as Element | null
    if (f && t) { sinkPaper(t.closest('[data-drop], [data-testid*=drop], label, section') ?? t, f.name); watchFill(t) }
  }, true)

  // 17: every Copy in the app goes through the browser's clipboard
  const clip = navigator.clipboard
  if (clip?.writeText) {
    const write = clip.writeText.bind(clip)
    try {
      Object.defineProperty(clip, 'writeText', { configurable: true, value: (text: string) => { const from = picked && Date.now() - pickedAt < 1500 ? picked : null; const p = write(text); void p.then(() => liftCopy(from, text), () => undefined); return p } })
    } catch { /* the browser does not allow it: copying works as before */ }
  }
}
