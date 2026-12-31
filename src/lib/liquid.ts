import { reducedMotion } from '../components/ui/motion'
import { drawnByHand, flowCovers } from './flow'

/**
 * The liquid gradient (siddharth, 30 Dec: "liquid gradient cards which move with the cursor"; 31 Dec: "this is too rigid, make it liquify as a
 * gradient everywhere"). Nothing slides as one piece: the colour is a slow flowing field, and the pointer pushes the liquid itself. Each card
 * keeps a small grid (up to 40 x 24) of how far the liquid has been pushed. A push travels, swirls and settles back over about two seconds.
 *
 * One WebGL canvas for the whole page draws every card and copies it onto the card's own canvas, so a page with many cards still holds one
 * graphics context. It must never make a page slow (siddharth, 31 Dec; kr/134): cards out of view and hidden tabs cost nothing, it waits while
 * the page scrolls, it comes to rest when nobody has touched the page for half a minute, and a computer that falls behind gets a smaller
 * picture, then one that only moves with the pointer. Without a graphics card it is a still picture. Under "Reduce motion" it is one still picture; without WebGL2 the card shows the still gradient of white-auth.css.
 */
const VERT = `#version 300 es
in vec2 a; out vec2 uv; void main(){ uv = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }`
const SMOOTH = `
// a small grid read as one smooth surface: straight from the texture its squares would show as creases
vec4 smoothly(sampler2D g, vec2 x){
  vec2 n = vec2(textureSize(g, 0)), i = floor(x - .5), f = x - .5 - i, q = f * f, k = q * f;
  vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * q + 3. * k) / 6., w3 = k / 6., w2 = 1. - w0 - w1 - w3, l = w0 + w1, m = w2 + w3;
  vec2 u = (i - .5 + w1 / l) / n, v = (i + 1.5 + w3 / m) / n;
  return (texture(g, u) * l.x + texture(g, vec2(v.x, u.y)) * m.x) * l.y + (texture(g, vec2(u.x, v.y)) * l.x + texture(g, v) * m.x) * m.y;
}
`
/** First the flow, on a sheet of at most 240 x 240 points: where each bend runs. It is the costly part, and it changes slowly from point to point. */
const FLOW = `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D push; uniform vec2 sheet; uniform float t, asp, wide, seed;
float s(vec2 p){                                      // soft waves, no grid of random numbers: nothing in it can tear, on any graphics card (kr/134)
  p *= 1.32; p += .42 * sin(p.yx * vec2(1.7, 1.3) + vec2(.6, 2.9));
  return .5 + .135 * (sin(dot(p, vec2(2.05, .85)) + .4) + sin(dot(p, vec2(-1.15, 2.25)) + 2.1) + sin(dot(p, vec2(1.55, -2.05)) + 4.4)) + .075 * sin(dot(p, vec2(-3.6, -2.7)) + 1.2);
}
${SMOOTH}
void main(){
  vec2 q = (gl_FragCoord.xy - 2.) / (sheet - 4.);     // two points more on every side, so the edges are as smooth as the middle
  vec2 d = smoothly(push, clamp(q, 0., 1.) * vec2(textureSize(push, 0))).xy; // where this drop came from, in card heights
  vec2 p = vec2(q.x * asp, q.y) + d;
  vec2 e = q + vec2(d.x / asp, d.y) * .3;             // the same place on the card; its cover gives way less, so a card never goes blank
  vec2 z = p * mix(1.05, .44, wide) * min(1., sqrt(5. / asp)) + seed; // a long thin banner gets longer bends, not more of them
  vec2 a = vec2(s(z + vec2(0., t * .10)), s(z + vec2(5.2 - t * .08, 1.3)));
  vec2 b = vec2(s(z + 2.1 * a + vec2(1.7 + t * .09, 9.2)), s(z + 2.1 * a + vec2(8.3, 2.8 - t * .11)));
  float f = s(z + 2.3 * b);
  // where the colour lives: the far side of a wide banner; the top and right of a card. Its edge is liquid too.
  float w = (b.x - .5) * .75 + (a.y - .5) * .35;
  float cover = mix(smoothstep(.12, .95, e.x * .62 + (1. - e.y) * .62 + w), smoothstep(.34, .84, e.x + w * .55), wide);
  o = vec4((f - .5) * 15. + (a.x - .5) * 3., b.y, cover, a.y);
}`
/** Then the colours, at the card's full sharpness. */
const FRAG = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D flow; uniform vec2 sheet; uniform vec3 c1, c2, c3; uniform float wide, dark;
float grain(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))) - .5; } // half a colour step: no bands in the soft parts, and too little to see
${SMOOTH}
void main(){
  vec4 g = smoothly(flow, vec2(uv.x, 1. - uv.y) * (sheet - 4.) + 2.);
  // the three colours are layers of one liquid: every card always shows all of them, and a clear part, in long bends that run into each other
  float l = g.x + 9., cover = clamp(g.z, 0., 1.);
  vec3 v = .5 + .5 * sin(vec3(l, l + 2.3 + g.y * 2., l - 2.2));
  float deep = v.x * v.x * (.87 + .13 * v.x) * mix(.70, .86, wide);
  float warm = v.y * v.y * .74;
  float glint = v.z * v.z * v.z * .92;
  float wash = smoothstep(.16, .62, g.w + .14) * .56;
  vec3 c = c3; float k = wash;
  c = mix(c, c2, warm / max(warm + wash * .45, .001)); k = max(k, warm);
  c = mix(c, c1, deep / max(deep + warm * .5 + wash * .3, .001)); k = max(k, deep);
  k *= 1. - glint; k *= cover;
  c = mix(c, c * 1.08 + .03, 1. - dark);
  k += grain(gl_FragCoord.xy) / 255. * step(.002, k);
  k = clamp(k, 0., 1.); o = vec4(clamp(c, 0., 1.) * k, k);
}`

type Card = {
  cv: HTMLCanvasElement; box: HTMLElement; ctx: CanvasRenderingContext2D; seen: boolean; fresh: boolean; w: number; h: number; asp: number
  gw: number; gh: number; d: Float32Array; v: Float32Array; tmp: Float32Array; energy: number; px: number; py: number; seed: number; col: number[][]; dark: boolean
}
type Pass = { use: () => (k: string) => WebGLUniformLocation | null }
type Engine = { gl: WebGL2RenderingContext; cv: HTMLCanvasElement; flow: Pass; colour: Pass; grid: WebGLTexture; sheet: WebGLTexture; fbo: WebGLFramebuffer }
const SHEET = 240

const cards = new Set<Card>()
let engine: Engine | null | undefined
let soft = false // no graphics card: the computer would have to work out every point itself
let raf = 0, last = 0, seenAt = 0, clock = 0, slow = 0, seeds = 0
let touched = 0, scrolled = -1e4, began = 0, at_: { x: number; y: number } | null = null
/** How many points a picture may have, per level: full, for a slower computer, and for one that is slower still (that one moves with the pointer only). */
const POINTS = [240_000, 150_000, 90_000], REST = 30_000
let level = 0
const remember = (n: number) => { level = n; try { sessionStorage.setItem('lq-level', String(n)) } catch { /* private window */ } }
/** Its own drift needs 30 pictures a second; a push gets every one the screen can show. */
const DRIFT = 1000 / 33
/** 1 while the page is in use, down to 0 over the last three seconds before it rests. Pure, for tests. */
export const paceAt = (idle: number) => Math.max(0, Math.min(1, (REST - idle) / 3000))
/** The size a card is drawn at: point for point, up to the level's limit. The bends are smooth, so more points would cost time and show nothing. Pure, for tests. */
export function drawnSize(w: number, h: number, ratio: number, lv: number): [number, number] {
  const k = Math.min(ratio < 1 ? ratio : 1, Math.sqrt(POINTS[lv] / (w * h)), 2048 / Math.max(w, h))
  return [Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))]
}

function start(): Engine | null {
  if (engine !== undefined) return engine
  engine = null
  const cv = document.createElement('canvas')
  const gl = cv.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, depth: false, powerPreference: 'low-power' })
  if (!gl) return null
  try { level = Math.min(2, Math.max(0, Number(sessionStorage.getItem('lq-level')) || 0)) } catch { /* private window */ }
  soft = drawnByHand(gl)
  const pass = (frag: string): Pass | null => {
    const prog = gl.createProgram()
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]] as const) {
      const sh = gl.createShader(type); if (!sh) return null
      gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(prog, sh)
    }
    gl.bindAttribLocation(prog, 0, 'a'); gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
    const where = new Map<string, WebGLUniformLocation | null>(), at = (k: string) => { if (!where.has(k)) where.set(k, gl.getUniformLocation(prog, k)); return where.get(k) ?? null }
    return { use: () => { gl.useProgram(prog); return at } }
  }
  const tex = () => {
    const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x)
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v)
    return x
  }
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return null
  const flow = pass(FLOW), colour = pass(FRAG), sheet = tex()
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, SHEET, SHEET)
  const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sheet, 0)
  if (!flow || !colour || gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null
  const grid = tex()
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  // the graphics card was taken away (sleep, driver update): the cards keep their last picture, a new engine starts with the next page
  cv.addEventListener('webglcontextlost', () => { engine = null })
  engine = { gl, cv, flow, colour, grid, sheet, fbo }
  return engine
}

function measure(c: Card) {
  const w = c.box.clientWidth, h = c.box.clientHeight
  if (!w || !h) return
  ;[c.w, c.h] = drawnSize(w, h, window.devicePixelRatio || 1, soft ? 1 : level); c.asp = w / h
  if (c.cv.width !== c.w || c.cv.height !== c.h) { c.cv.width = c.w; c.cv.height = c.h }
  const gw = c.asp >= 1 ? 40 : Math.max(12, Math.round(24 * c.asp)), gh = c.asp >= 1 ? Math.max(10, Math.min(24, Math.round(40 / c.asp))) : 24
  if (gw !== c.gw || gh !== c.gh) { c.gw = gw; c.gh = gh; c.d = new Float32Array(gw * gh * 2); c.v = new Float32Array(gw * gh * 2); c.tmp = new Float32Array(gw * gh * 2) }
  const css = getComputedStyle(c.box), rgb = (n: string) => css.getPropertyValue(n).split(',').map((x) => Number(x) / 255)
  c.col = [rgb('--lq-1'), rgb('--lq-2'), rgb('--lq-3')].map((x) => (x.length === 3 && x.every(Number.isFinite) ? x : [0.3, 0.4, 0.9]))
  c.dark = document.documentElement.classList.contains('dark'); c.fresh = true
}

/** f read between the grid's points; the edge repeats outside. */
function read(f: Float32Array, gw: number, gh: number, x: number, y: number, ch: number) {
  const cx = Math.max(0, Math.min(gw - 1.001, x)), cy = Math.max(0, Math.min(gh - 1.001, y)), i = cx | 0, j = cy | 0, u = cx - i, v = cy - j, o = (j * gw + i) * 2 + ch
  return (f[o] * (1 - u) + f[o + 2] * u) * (1 - v) + (f[o + gw * 2] * (1 - u) + f[o + gw * 2 + 2] * u) * v
}

/** One step of the liquid: the push travels with its own speed, spreads, slows down, and the liquid finds its way back. */
export function stepLiquid(c: Pick<Card, 'gw' | 'gh' | 'asp' | 'd' | 'v' | 'tmp' | 'energy'>, dt: number) {
  const { gw, gh } = c, sx = (gw - 1) / c.asp, sy = gh - 1, slowDown = Math.exp(-1.5 * dt), back = Math.exp(-1.05 * dt)
  const carry = (f: Float32Array, isPush: boolean) => {
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const o = (j * gw + i) * 2, x = i - c.v[o] * dt * sx, y = j - c.v[o + 1] * dt * sy
      c.tmp[o] = read(f, gw, gh, x, y, 0) * (isPush ? back : slowDown) - (isPush ? c.v[o] * dt : 0)
      c.tmp[o + 1] = read(f, gw, gh, x, y, 1) * (isPush ? back : slowDown) - (isPush ? c.v[o + 1] * dt : 0)
    }
    // stretched too far, the colours would pull out into one flat tone
    if (isPush) for (let o = 0; o < c.tmp.length; o += 2) { const m = Math.hypot(c.tmp[o], c.tmp[o + 1]); if (m > 0.2) { const k = (0.2 + 0.3 * Math.tanh((m - 0.2) / 0.3)) / m; c.tmp[o] *= k; c.tmp[o + 1] *= k } }
    f.set(c.tmp)
  }
  carry(c.d, true); carry(c.v, false)
  let e = 0
  // neighbours pull on each other, so a push widens into a swirl and never tears
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) for (let ch = 0; ch < 2; ch++) {
    const o = (j * gw + i) * 2 + ch, l = i ? o - 2 : o, r = i < gw - 1 ? o + 2 : o, u = j ? o - gw * 2 : o, b = j < gh - 1 ? o + gw * 2 : o
    c.tmp[o] = c.v[o] * 0.84 + (c.v[l] + c.v[r] + c.v[u] + c.v[b]) * 0.04
    e = Math.max(e, Math.abs(c.d[o]), Math.abs(c.v[o]))
  }
  c.v.set(c.tmp); c.energy = e
}

/** The pointer moved by (dx, dy) card heights at (x, y) (0 to 1 across the card): the liquid there is dragged along, and curls at both sides. */
export function pushLiquid(c: Pick<Card, 'gw' | 'gh' | 'asp' | 'v' | 'energy'>, x: number, y: number, dx: number, dy: number) {
  const reach = c.asp >= 1 ? 0.34 : 0.24, m = Math.hypot(dx, dy), k = m > 0.25 ? 0.25 / m : 1
  for (let j = 0; j < c.gh; j++) for (let i = 0; i < c.gw; i++) {
    const rx = (i / (c.gw - 1) - x) * c.asp, ry = j / (c.gh - 1) - y, g = Math.exp(-(rx * rx + ry * ry) / (2 * reach * reach)) * 4.6 * k, o = (j * c.gw + i) * 2
    const side = (rx * dy - ry * dx) / reach // which side of the stroke this drop is on
    c.v[o] = Math.max(-2.2, Math.min(2.2, c.v[o] + (dx + ry * side * 1.6) * g)); c.v[o + 1] = Math.max(-2.2, Math.min(2.2, c.v[o + 1] + (dy - rx * side * 1.6) * g))
  }
  c.energy = 1
}

function paint(e: Engine, c: Card) {
  const { gl, cv } = e, k = Math.min(1 / 6, SHEET / Math.max(c.w, c.h)), sw = Math.min(SHEET, Math.max(24, Math.round(c.w * k))), sh = Math.min(SHEET, Math.max(24, Math.round(c.h * k)))
  const wide = Math.max(0, Math.min(1, (c.asp - 1.5) / 1.5))
  if (cv.width < c.w || cv.height < c.h) { cv.width = Math.max(cv.width, c.w); cv.height = Math.max(cv.height, c.h) }
  let at = e.flow.use()
  gl.bindFramebuffer(gl.FRAMEBUFFER, e.fbo); gl.viewport(0, 0, sw, sh)
  gl.bindTexture(gl.TEXTURE_2D, e.grid); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, c.gw, c.gh, 0, gl.RG, gl.FLOAT, c.d)
  gl.uniform2f(at('sheet'), sw, sh); gl.uniform1f(at('t'), clock); gl.uniform1f(at('asp'), c.asp); gl.uniform1f(at('wide'), wide); gl.uniform1f(at('seed'), c.seed)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  at = e.colour.use()
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, c.w, c.h); gl.bindTexture(gl.TEXTURE_2D, e.sheet)
  gl.uniform2f(at('sheet'), sw, sh); gl.uniform3fv(at('c1'), c.col[0]); gl.uniform3fv(at('c2'), c.col[1]); gl.uniform3fv(at('c3'), c.col[2]); gl.uniform1f(at('wide'), wide); gl.uniform1f(at('dark'), c.dark ? 1 : 0)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  c.ctx.clearRect(0, 0, c.w, c.h); c.ctx.drawImage(cv, 0, cv.height - c.h, c.w, c.h, 0, 0, c.w, c.h)
  if (c.fresh) { c.fresh = false; c.cv.parentElement?.classList.add('is-live') }
}

function frame(now: number) {
  raf = 0
  const e = engine, still = reducedMotion() || soft
  if (!e) return
  const all = Array.from(cards), fresh = all.some((c) => c.fresh && c.seen && c.w)
  // the computer falls behind (the time between two pictures, so a slow graphics card counts too): a smaller picture from now on
  const gap = now - seenAt; seenAt = now
  if (!still && level < 2 && now - began > 2500 && gap < 400) {
    slow = Math.max(0, slow + (gap > 40 ? 1 : -0.2))
    if (slow > 14) { slow = 0; began = now; remember(level + 1); for (const c of all) measure(c) }
  }
  const pushing = !still && push()
  if (!fresh && !pushing && now - last < DRIFT - 4) { again(); return }
  if (!still && !fresh && flowCovers()) { again(); return } // under the sheet between two screens (lib/flow.ts)
  const pace = still ? 0 : paceAt(now - touched), waits = now - scrolled < 160 // the page scrolls: all the computer's time is for that
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now
  if (!waits) clock += dt * pace
  let more = waits
  for (const c of all) {
    if (!c.seen || !c.w) continue
    const pushed = !still && c.energy > 0.002, drifts = pace > 0 && level < 2
    if (pushed && !waits) stepLiquid(c, dt)
    if (c.fresh || (!waits && (drifts || pushed))) paint(e, c)
    if (drifts || pushed) more = true
  }
  if (more && !still) again()
}
const again = () => { if (!raf) raf = requestAnimationFrame(frame) }
const wake = () => { if (!raf && engine) { seenAt = performance.now(); again() } }

/** The pointer's way since the last picture, handed to the cards it is over. Answers whether any liquid is on the move. */
function push(): boolean {
  const p = at_; at_ = null
  let moving = false
  for (const c of cards) {
    if (!c.seen || !c.w) continue
    if (p) {
      const r = c.box.getBoundingClientRect(), x = (p.x - r.left) / r.width, y = (p.y - r.top) / r.height, near = 0.35 * r.height
      const inside = p.x > r.left - near && p.x < r.right + near && p.y > r.top - near && p.y < r.bottom + near
      if (inside && Number.isFinite(c.px)) { const dx = (x - c.px) * c.asp, dy = y - c.py; if (Math.hypot(dx, dy) > 0.002) pushLiquid(c, x, y, dx, dy) }
      c.px = inside ? x : NaN; c.py = y
    }
    if (c.energy > 0.002) moving = true
  }
  return moving
}
function onMove(ev: PointerEvent) { touched = performance.now(); if (soft || reducedMotion()) return; at_ = { x: ev.clientX, y: ev.clientY }; wake() }
const onKey = () => { touched = performance.now(); if (!soft) wake() }
const onScroll = () => { scrolled = touched = performance.now(); if (!soft) wake() }

let sight: IntersectionObserver | null = null, size: ResizeObserver | null = null, look: MutationObserver | null = null
/** Puts the liquid on a canvas that fills `box`. Returns what takes it off again. */
export function liquidOn(cv: HTMLCanvasElement, box: HTMLElement): () => void {
  const ctx = cv.getContext('2d')
  if (!ctx || !start()) return () => {}
  if (!cards.size) {
    touched = began = performance.now()
    window.addEventListener('pointermove', onMove, { passive: true }); window.addEventListener('keydown', onKey, { passive: true }); window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    sight = new IntersectionObserver((es) => { for (const x of es) for (const c of cards) if (c.box === x.target) { c.seen = x.isIntersecting; if (c.seen) c.fresh = true } wake() })
    size = new ResizeObserver((es) => { for (const x of es) for (const c of cards) if (c.box === x.target) measure(c); wake() })
    look = new MutationObserver(() => { for (const c of cards) measure(c); wake() })
    look.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-tenant'] })
  }
  const c: Card = { cv, box, ctx, seen: true, fresh: true, w: 0, h: 0, asp: 1, gw: 0, gh: 0, d: new Float32Array(0), v: new Float32Array(0), tmp: new Float32Array(0), energy: 0, px: NaN, py: NaN, seed: box.closest('.sd-auth-card') ? 0 : (seeds++ % 5) * 3.7, col: [], dark: false }
  cards.add(c); measure(c); sight?.observe(box); size?.observe(box); wake()
  return () => {
    cards.delete(c); sight?.unobserve(box); size?.unobserve(box)
    if (!cards.size) { window.removeEventListener('pointermove', onMove); window.removeEventListener('keydown', onKey); window.removeEventListener('scroll', onScroll, { capture: true }); sight?.disconnect(); size?.disconnect(); look?.disconnect(); cancelAnimationFrame(raf); raf = 0 }
  }
}
