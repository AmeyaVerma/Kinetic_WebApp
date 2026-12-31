import { reducedMotion } from '../components/ui/motion.ts'

/**
 * The flow (siddharth, 30 Dec: an animation for the ShippingDesk start-up, then to the company chooser, then to a company, and between companies,
 * with "similar elements and gradient liquidity"; kr/132). One sheet of the same liquid that lives in the cards (lib/liquid.ts), over the whole page:
 *   start-up      a drop opens into ShippingDesk's colours, the mark shows, and the liquid runs into the sign-in card
 *   signed in     the card's liquid spills over the page, then parts into one pool per company card, each in its own colours
 *   a company     the picked card (or the company switcher) pours that company's colours over the page, and once the company has drawn they run into
 *                 the banner at the top of its page. The colours of the company being left run ahead at the edge.
 * The sheet always covers with a liquid edge, never a circle or a fixed shape. It is only drawn on: it never takes a click and nothing waits for it
 * except the reload into a company, which waits until the page is covered. Reduce motion, or no WebGL2: every call answers "not drawn"
 * and the screens fall back to their plain fades.
 */
export type FlowInk = 'desk' | 'rks' | 'kinetic' | 'fedrex'
export type Pool = { rect: { left: number; top: number; width: number; height: number }; ink: FlowInk; r?: number }

/** base, deep, warm, light: the companies' --lq colours (white-auth.css) on a dark base, so white logos read on them. */
export const FLOW_INKS: Record<FlowInk, [number, number, number][]> = {
  desk: [[9, 34, 92], [37, 99, 235], [20, 176, 160], [138, 176, 255]],
  rks: [[6, 26, 88], [10, 72, 200], [205, 46, 38], [118, 160, 255]],
  kinetic: [[4, 54, 58], [13, 122, 114], [40, 196, 180], [150, 232, 226]],
  fedrex: [[112, 20, 16], [212, 54, 34], [240, 146, 14], [255, 200, 116]],
}
/** No graphics card: the computer works out every point itself, so the liquid gets a small sheet here and a still picture in the cards (lib/liquid.ts). */
export function drawnByHand(gl: WebGL2RenderingContext): boolean {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)))
}
/** The liquid stands at this moment when a company's page reloads; index.html paints the same picture (scripts/flow-still.mjs). */
export const FLOW_REST = 40

const VERT = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`
const FRAG = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 size; uniform float px, t, reach, amp, band, lead, split, fade, bend, turn; uniform int pools;
uniform vec4 box[3]; uniform float rad[3]; uniform vec3 ink[4], old[4], part[12];
float s(vec2 p){                                      // soft waves, no grid of random numbers: nothing in it can tear, on any graphics card (kr/134)
  p *= 1.32; p += .42 * sin(p.yx * vec2(1.7, 1.3) + vec2(.6, 2.9));
  return .5 + .135 * (sin(dot(p, vec2(2.05, .85)) + .4) + sin(dot(p, vec2(-1.15, 2.25)) + 2.1) + sin(dot(p, vec2(1.55, -2.05)) + 4.4)) + .075 * sin(dot(p, vec2(-3.6, -2.7)) + 1.2);
}
float grain(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))) - .5; } // half a colour step: no bands in the soft parts, and too little to see
float card(vec2 p, vec4 b, float r){ vec2 q = abs(p - b.xy) - b.zw + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
void main(){
  vec2 P = vec2(gl_FragCoord.x, size.y * px - gl_FragCoord.y) / px, u = P / size;
  float m = max(size.x, size.y);
  // how far the liquid has run from its pools; near each other the pools run together
  float d = 1e5; vec3 pull = vec3(0.); float k = min(reach * .5, 90.) + .01;
  for (int i = 0; i < 3; i++) { if (i >= pools) break; float e = card(P, box[i], min(rad[i], min(box[i].z, box[i].w))); pull[i] = exp(-max(e, 0.) / (m * .05)); float g = clamp(.5 + .5 * (d - e) / k, 0., 1.); d = mix(d, e, g) - k * g * (1. - g); }
  pull /= max(pull.x + pull.y + pull.z, 1e-6);
  vec2 w = P / (m * .30);
  float run = (s(w + vec2(t * .22, 3.1) + 1.4 * s(w * .8 + 4.)) - .5) * 2.6 + (s(w * 3.1 - vec2(0., t * .3)) - .5) * .55;
  float e = reach - d + run * amp;                    // more than 0: covered
  float edge = clamp(e * px + .5, 0., 1.);
  // the flowing colour: the same field as the cards, stretched over the page whatever its shape
  float sway = (s(u * vec2(3.33, 2.08) + vec2(t * .22, 3.1)) - .5) * 2.6; // by the page's share, not its size: the still picture in index.html then fits a phone too
  vec2 p = vec2(u.x * 1.6, u.y) + (sway * .05 + .10 * bend * exp(-max(e, 0.) / (m * .12))) * vec2(.7, .5);
  vec2 z = p * .95 + 2.7;
  vec2 a = vec2(s(z + vec2(0., t * .10)), s(z + vec2(5.2 - t * .08, 1.3)));
  vec2 b = vec2(s(z + 2.1 * a + vec2(1.7 + t * .09, 9.2)), s(z + 2.1 * a + vec2(8.3, 2.8 - t * .11)));
  float f = s(z + 2.3 * b), l = f * 12. + a.x * 3.;
  float deep = .5 + .5 * sin(l), warm = pow(.5 + .5 * sin(l + 2.3 + b.y * 2.), 2.6) * smoothstep(.25, .75, b.x + (u.x - .5) * .5 + .08), lite = pow(.5 + .5 * sin(l - 1.1), 5.) * .55;
  vec3 c0 = vec3(0.), c1 = c0, c2 = c0, c3 = c0;
  for (int i = 0; i < 3; i++) { c0 += part[i*4] * pull[i]; c1 += part[i*4+1] * pull[i]; c2 += part[i*4+2] * pull[i]; c3 += part[i*4+3] * pull[i]; }
  float was = lead * (1. - smoothstep(band * .35, band, e + (b.x - .5) * band * .6));
  was = max(was, 1. - smoothstep(0., .35, turn * 1.35 - 1. + .5 * clamp(b.x, 0., 1.) + .5 * u.y)); // the colours change where they stand
  c0 = mix(mix(ink[0], c0, split), old[0], was); c1 = mix(mix(ink[1], c1, split), old[1], was); c2 = mix(mix(ink[2], c2, split), old[2], was); c3 = mix(mix(ink[3], c3, split), old[3], was);
  vec3 c = mix(c0, c1, deep * .92); c = mix(c, c2, warm * .9); c = mix(c, c3, lite);
  // its thickness: a soft light along the edge, a thin shine, and a shadow on the page beside it
  float rim = 1. - clamp(e / (m * .035), 0., 1.);
  c += c3 * rim * rim * .30 + pow(rim, 9.) * .34;
  c += grain(gl_FragCoord.xy) / 255.;
  float shade = exp(min(e, 0.) / 22.) * .20 * smoothstep(0., 60., reach);
  float al = mix(shade, 1., edge) * fade;
  o = vec4(clamp(c, 0., 1.) * edge * fade, al);
}`

type Sheet = { cv: HTMLCanvasElement; gl: WebGL2RenderingContext; at: (k: string) => WebGLUniformLocation | null; scale: number; slow: number }
type Move = { from: number; to: number; ms: number; t0: number; ease: (x: number) => number; tick?: (p: number) => void; done: (whole: boolean) => void }

let sheet: Sheet | null = null, raf = 0, move: Move | null = null, last = 0
const st = { t: FLOW_REST, speed: 0, reach: 0, span: 0, ink: 'desk' as FlowInk, old: null as FlowInk | null, pools: [] as Pool[], split: 0, fade: 1, bend: 0, turn: 1, want: 0, out: false }

const inOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2)
const ease3 = (x: number) => { const y = Math.min(1, Math.max(0, x)); return y * y * (3 - 2 * y) }
const pour = (x: number) => { const y = inOut(x); return y * 0.72 + x * x * 0.28 } // starts as a drop, gathers, and lets go softly
/** Reach goes from this to nothing as the liquid runs into its pools: quick at first, slow as it settles. Pure, for tests. */
export const settle = (x: number) => 1 - (1 - x) ** 2.6 * (1 + 1.1 * x)

export const flowPossible = () => typeof document !== 'undefined' && !reducedMotion()
/** The page is under the sheet now (moving or standing), and it is not on its way out. */
export const flowUp = () => !!sheet && !st.out
/** All of the page is covered and the sheet stands still: what is under it need not be drawn (lib/liquid.ts). */
export const flowCovers = () => !!sheet && !move && st.fade === 1

function make(): Sheet | null {
  if (sheet) return sheet
  const cv = document.createElement('canvas')
  cv.className = 'sd-flow'; cv.setAttribute('aria-hidden', 'true')
  const gl = cv.getContext('webgl2', { premultipliedAlpha: true, alpha: true, antialias: false, depth: false, preserveDrawingBuffer: true })
  if (!gl) return null
  const prog = gl.createProgram()
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const sh = gl.createShader(type); if (!sh) return null
    gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(prog, sh)
  }
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const a = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
  // back to this page from the browser's memory: it opens as it was, without the sheet that led away from it
  window.addEventListener('pageshow', (e) => { if (e.persisted) flowEnd() }, { once: true })
  // the graphics card was taken away: the page must never stay behind a dead sheet
  cv.addEventListener('webglcontextlost', () => { if (sheet?.cv === cv) flowEnd() })
  const where = new Map<string, WebGLUniformLocation | null>()
  pin(); document.body.appendChild(cv)
  sheet = { cv, gl, at: (k) => { if (!where.has(k)) where.set(k, gl.getUniformLocation(prog, k)); return where.get(k) ?? null }, scale: drawnByHand(gl) ? 640 : 1280, slow: 0 }
  st.t = FLOW_REST; st.speed = 0; st.reach = 0; st.split = 0; st.fade = 1; st.old = null; st.pools = []; st.bend = 0; st.turn = 1; st.want = 0; st.out = false
  return sheet
}

const nums = (k: FlowInk) => FLOW_INKS[k].flat().map((x) => x / 255)
const size = () => ({ w: Math.max(1, window.innerWidth), h: Math.max(1, sheet?.cv.clientHeight || window.innerHeight) })
/** The furthest corner from every pool: once the liquid has run this far, the page is covered. Pure, for tests. */
export function farFrom(pools: Pool[], w: number, h: number): number {
  let far = 0
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h], [w / 2, 0], [w / 2, h]]) {
    let d = Infinity
    for (const { rect: r } of pools) d = Math.min(d, Math.hypot(Math.max(r.left - x, 0, x - r.left - r.width), Math.max(r.top - y, 0, y - r.top - r.height)))
    far = Math.max(far, d)
  }
  return far
}

function paint() {
  if (!sheet) return
  const { cv, gl, at } = sheet, { w, h } = size(), px = Math.min(window.devicePixelRatio || 1, sheet.scale / Math.max(w, h)), cw = Math.max(2, Math.round(w * px)), ch = Math.max(2, Math.round(h * px))
  if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch }
  const m = Math.max(w, h), amp = Math.min(st.reach * 0.55, m * 0.11), band = m * 0.55
  gl.viewport(0, 0, cw, ch); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
  gl.uniform2f(at('size'), w, h); gl.uniform1f(at('px'), px); gl.uniform1f(at('t'), st.t); gl.uniform1f(at('reach'), st.reach); gl.uniform1f(at('amp'), amp)
  gl.uniform1f(at('band'), band); gl.uniform1f(at('lead'), st.old && st.turn >= 1 ? 1 : 0); gl.uniform1f(at('split'), st.split); gl.uniform1f(at('fade'), st.fade)
  gl.uniform1f(at('bend'), st.bend); gl.uniform1f(at('turn'), st.turn)
  const pools = st.pools.slice(0, 3), box = new Float32Array(12), rad = new Float32Array(3), part: number[] = []
  for (let i = 0; i < 3; i++) {
    const p = pools[i]
    if (p) { box.set([p.rect.left + p.rect.width / 2, p.rect.top + p.rect.height / 2, p.rect.width / 2, p.rect.height / 2], i * 4); rad[i] = p.r ?? 22 }
    part.push(...nums(p?.ink ?? st.ink))
  }
  gl.uniform1i(at('pools'), pools.length); gl.uniform4fv(at('box[0]'), box); gl.uniform1fv(at('rad[0]'), rad)
  gl.uniform3fv(at('ink[0]'), nums(st.ink)); gl.uniform3fv(at('old[0]'), nums(st.old ?? st.ink)); gl.uniform3fv(at('part[0]'), part)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
}

function frame(now: number) {
  raf = 0
  if (!sheet) return
  const gone = now - last; last = now
  // a slow computer: a smaller picture, the same length
  if (gone > 34 && gone < 400) { if (++sheet.slow === 5) sheet.scale = 720; else if (sheet.slow === 14) sheet.scale = 420 }
  const dt = Math.min(0.05, Math.max(0, gone / 1000))
  st.speed += (st.want - st.speed) * (1 - Math.exp(-dt / 0.3)) // it gathers speed and slows down, it never jerks
  st.t += dt * st.speed
  if (st.turn < 1) { st.turn = Math.min(1, st.turn + dt / 0.9); if (st.turn >= 1) st.old = null }
  const m = move
  if (m) {
    const p = Math.min(1, Math.max(0, (now - m.t0) / m.ms))
    st.reach = m.from + (m.to - m.from) * m.ease(p); m.tick?.(p)
    if (p >= 1) { move = null; paint(); m.done(true) }
  }
  if (!sheet) return
  paint()
  if (move || st.want > 0) raf = requestAnimationFrame(frame)
}
const run = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame) } }
function go(m: Omit<Move, 't0' | 'done'>): Promise<boolean> {
  move?.done(false)
  return new Promise((done) => { move = { ...m, t0: performance.now(), done }; run() })
}
const cover = () => { const { w, h } = size(), m = Math.max(w, h); return farFrom(st.pools, w, h) + m * 0.11 * 1.9 + (st.old ? m * 0.55 * 1.35 : 0) + m * 0.04 }

/** The sheet stands over the whole page at once, as index.html painted it before the scripts ran. False: not drawn (reduce motion, no WebGL2). */
export function flowStand(ink: FlowInk): boolean {
  if (!flowPossible()) return false
  if (sheet) return true
  if (!make()) return false
  const { w, h } = size()
  st.ink = ink; st.pools = [{ rect: { left: w / 2, top: h / 2, width: 0, height: 0 }, ink, r: 0 }]; st.reach = cover()
  under(ink); paint(); st.want = 0.6; run()
  return true
}

/** Pours over the page from a place on it. `from`: the company being left, whose colours run ahead at the edge. `rest`: come to a stop at FLOW_REST
 *  because the page is about to reload. `half`: called once when it is more than half way. Resolves true once the page is covered. */
export async function flowFill(ink: FlowInk, rect: Pool['rect'] | null, o: { ms?: number; from?: FlowInk; rest?: boolean; r?: number; half?: () => void } = {}): Promise<boolean> {
  if (!flowPossible()) return false
  if (sheet) letGo(320) // a picture still running off fades out while the new one pours
  if (!make()) return false
  const { w, h } = size(), ms = o.ms ?? 1000
  st.ink = ink; st.old = o.from && o.from !== ink ? o.from : null; st.split = 0; st.fade = 0; st.bend = 1
  st.pools = [{ rect: rect ?? { left: w / 2, top: h / 2, width: 0, height: 0 }, ink, r: o.r ?? 22 }]; st.reach = 0
  if (o.rest) st.t = FLOW_REST - (ms / 1000) * 0.75
  const t0 = st.t
  st.speed = st.want = o.rest ? 0 : 1
  // it slows down into the still picture the next page opens with
  const whole = await go({ from: 0, to: cover(), ms: st.old ? ms * 1.25 : ms, ease: pour, tick: (p) => { st.fade = Math.min(1, (p * ms) / 260); st.bend = 1 - ease3((p - 0.6) / 0.4); if (o.rest) st.t = t0 + (FLOW_REST - t0) * (1 - (1 - p) ** 2); if (p > 0.5 && o.half) { o.half(); o.half = undefined } } })
  if (whole) st.old = null
  // the page was to reload but stayed (the person said no to leaving, or the line is down): give it back
  if (whole && o.rest) { const s = sheet; setTimeout(() => { if (s && sheet === s && !move) void flowDrain(heroPool(), 700) }, 12000) }
  return whole
}
/** Answers when the page is covered (or the sheet is gone). */
export async function flowCovered(): Promise<void> { for (let i = 0; i < 150 && sheet && move; i++) await new Promise((r) => setTimeout(r, 20)) }

/** The sheet's colours turn into another company's where it stands (signed in on a company's own address, or with one company only). */
export function flowTurn(ink: FlowInk) { if (sheet && !st.out && st.ink !== ink) { st.old = st.ink; st.ink = ink; st.turn = 0; run() } }

/** The liquid runs into these places and gives way to what is there. With none it runs off the top of the page. */
export async function flowDrain(pools: Pool[], ms = 1150): Promise<void> {
  if (!sheet) return
  if (st.out) { while (sheet && st.out) await new Promise((r) => setTimeout(r, 40)); return } // it is on its way already: never back to a full page (siddharth's film, 31 Dec)
  if (move) { letGo(Math.min(ms, 450)); return } // the page is only half covered: it fades where it is
  const { w } = size(), away = !pools.length
  st.pools = away ? [{ rect: { left: -40, top: -260, width: w + 80, height: 10 }, ink: st.ink, r: 0 }] : pools.slice(0, 3)
  if (st.turn >= 1) st.old = null
  st.want = 1; st.out = true
  const start = cover()
  const whole = await go({ from: start, to: 0, ms, ease: settle, tick: (p) => { st.bend = ease3(p / 0.35); st.split = ease3(p / 0.6); st.fade = 1 - ease3((p - 0.55) / 0.45) } })
  if (whole) flowEnd()
}

/** The picture on screen now stands still and fades out, whatever it was doing. A new sheet may start under it at once. */
function letGo(ms: number) {
  const s = sheet
  if (!s) return
  const cv = s.cv, m = move
  sheet = null; move = null; cancelAnimationFrame(raf); raf = 0; m?.done(false); still?.remove(); still = null
  cv.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in-out', fill: 'forwards' })
  setTimeout(() => { cv.remove(); s.gl.getExtension('WEBGL_lose_context')?.loseContext() }, ms + 30)
}

/** The first picture after a reload: index.html's still one stays under the live one while that fades in, so the change cannot be seen. */
let still: HTMLElement | null = null
function under(ink: FlowInk) {
  if (!sheet || ink === 'desk') return
  const el = document.createElement('div'), cv = sheet.cv
  el.className = 'sd-flow sd-flow-still'; el.setAttribute('aria-hidden', 'true'); el.style.background = `var(--still-${ink})`
  document.body.insertBefore(el, cv); still = el
  cv.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 520, easing: 'ease-in-out' })
  setTimeout(() => { el.remove(); if (still === el) still = null }, 560)
}

export function flowEnd() {
  const s = sheet; sheet = null; still?.remove(); still = null
  cancelAnimationFrame(raf); raf = 0
  const m = move; move = null; m?.done(false)
  if (!s) return
  s.cv.remove(); s.gl.getExtension('WEBGL_lose_context')?.loseContext()
}

/* Who needs the sheet next. A screen that goes away hands it on; if no screen takes it, the liquid runs off, so nobody is ever left behind it. */
/* Touch screens: the sheet and the opening screen are part of the page (styles/flow.css), so they follow it if it scrolls under them. */
function pin() { document.documentElement.style.setProperty('--sd-y', `${Math.max(0, window.scrollY)}px`) }
if (typeof window !== 'undefined' && typeof document !== 'undefined') window.addEventListener('scroll', () => { if (sheet || document.querySelector('.sd-veil')) pin() }, { passive: true })

let keeper: object | null = null, let_go: ReturnType<typeof setTimeout> | undefined
export function flowKeep(): () => void {
  const me = {}; keeper = me; clearTimeout(let_go)
  return () => { if (keeper !== me) return; keeper = null; clearTimeout(let_go); let_go = setTimeout(() => { if (!keeper && sheet) void flowDrain(heroPool(), 800) }, 700) }
}
/** The banner of the page that is open, if it has one. */
export function heroPool(): Pool[] {
  const el = document.querySelector('.we-hero'), r = el?.getBoundingClientRect(), kind = document.documentElement.getAttribute('data-tenant')
  return r && r.height > 20 && r.bottom > 0 ? [{ rect: r, ink: kind === 'rks' || kind === 'kinetic' || kind === 'fedrex' ? kind : st.ink }] : []
}
