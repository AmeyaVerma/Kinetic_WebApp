import { reducedMotion } from '../components/ui/motion'
import { flowCovers } from './flow'

/**
 * The liquid gradient (siddharth, 30 Dec: "liquid gradient cards which move with the cursor"; 31 Dec: "this is too rigid, make it liquify as a
 * gradient everywhere"). Nothing slides as one piece: the colour is a slow flowing field, and the pointer pushes the liquid itself. Each card
 * keeps a small grid (up to 40 x 24) of how far the liquid has been pushed. A push travels, swirls and settles back over about two seconds.
 *
 * One WebGL canvas for the whole page draws every card at a small size and copies it onto the card's own canvas, so a page with many cards
 * still holds one graphics context. Cards out of view and hidden tabs cost nothing. On a computer that is slow at it, the liquid only moves
 * while the pointer does. Under "Reduce motion" it is one still picture; without WebGL2 the card shows the still gradient of white-auth.css.
 */
const VERT = `#version 300 es
in vec2 a; out vec2 uv; void main(){ uv = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }`
const FRAG = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D push; uniform vec3 c1, c2, c3; uniform float t, asp, wide, seed, dark;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
float s(vec2 p){ return n(p) * .68 + n(mat2(.8, .6, -.6, .8) * p * 1.9 + 7.1) * .32; }
void main(){
  vec2 q = vec2(uv.x, 1. - uv.y);
  vec2 d = texture(push, q).xy;                       // where this drop came from, in card heights
  vec2 p = vec2(q.x * asp, q.y) + d;
  vec2 e = q + vec2(d.x / asp, d.y) * .3;             // the same place on the card; its cover gives way less, so a card never goes blank
  vec2 z = p * mix(1.05, .44, wide) + seed;
  vec2 a = vec2(s(z + vec2(0., t * .10)), s(z + vec2(5.2 - t * .08, 1.3)));
  vec2 b = vec2(s(z + 2.1 * a + vec2(1.7 + t * .09, 9.2)), s(z + 2.1 * a + vec2(8.3, 2.8 - t * .11)));
  float f = s(z + 2.3 * b);
  // where the colour lives: the far side of a wide banner; the top and right of a card. Its edge is liquid too.
  float w = (b.x - .5) * .75 + (a.y - .5) * .35;
  float cover = mix(smoothstep(.12, .95, e.x * .62 + (1. - e.y) * .62 + w), smoothstep(.34, .84, e.x + w * .55), wide);
  // the three colours are layers of one liquid: every card always shows all of them, and a clear part, in long bends that run into each other
  float l = f * 15. + a.x * 3.;
  float deep = pow(.5 + .5 * sin(l), 2.2) * mix(.70, .86, wide);
  float warm = pow(.5 + .5 * sin(l + 2.3 + b.y * 2.), 2.) * .74;
  float glint = pow(.5 + .5 * sin(l - 2.2), 3.) * .92;
  float wash = smoothstep(.16, .62, a.y + .14) * .56;
  vec3 c = c3; float k = wash;
  c = mix(c, c2, warm / max(warm + wash * .45, .001)); k = max(k, warm);
  c = mix(c, c1, deep / max(deep + warm * .5 + wash * .3, .001)); k = max(k, deep);
  k *= 1. - glint; k *= cover;
  c = mix(c, c * 1.08 + .03, 1. - dark);
  k += (h(gl_FragCoord.xy) - .5) / 200.;              // no visible steps in the soft parts
  k = clamp(k, 0., 1.); o = vec4(clamp(c, 0., 1.) * k, k);
}`

type Card = {
  cv: HTMLCanvasElement; box: HTMLElement; ctx: CanvasRenderingContext2D; seen: boolean; fresh: boolean; w: number; h: number; asp: number
  gw: number; gh: number; d: Float32Array; v: Float32Array; tmp: Float32Array; energy: number; px: number; py: number; seed: number; col: number[][]; dark: boolean
}
type Engine = { gl: WebGL2RenderingContext; cv: HTMLCanvasElement; at: (k: string) => WebGLUniformLocation | null }

const cards = new Set<Card>()
let engine: Engine | null | undefined
let raf = 0, last = 0, clock = 0, slow = 0, seeds = 0
const FRAME = 1000 / 33 // the liquid is slow: 30 pictures a second look the same as 60, for half the work

function start(): Engine | null {
  if (engine !== undefined) return engine
  engine = null
  const cv = document.createElement('canvas')
  const gl = cv.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false, depth: false, powerPreference: 'low-power' })
  if (!gl) return null
  const prog = gl.createProgram()
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const sh = gl.createShader(type); if (!sh) return null
    gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(prog, sh)
  }
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null
  gl.useProgram(prog)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const a = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v)
  // the graphics card was taken away (sleep, driver update): the cards keep their last picture, a new engine starts with the next page
  cv.addEventListener('webglcontextlost', () => { engine = null })
  const where = new Map<string, WebGLUniformLocation | null>()
  engine = { gl, cv, at: (k) => { if (!where.has(k)) where.set(k, gl.getUniformLocation(prog, k)); return where.get(k) ?? null } }
  return engine
}

function measure(c: Card) {
  const w = c.box.clientWidth, h = c.box.clientHeight
  if (!w || !h) return
  const k = Math.min(1, 560 / Math.max(w, h)) // soft colour: a small picture stretched looks the same
  c.w = Math.max(2, Math.round(w * k)); c.h = Math.max(2, Math.round(h * k)); c.asp = w / h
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
  const { gl, cv, at } = e
  if (cv.width < c.w || cv.height < c.h) { cv.width = Math.max(cv.width, c.w); cv.height = Math.max(cv.height, c.h) }
  gl.viewport(0, 0, c.w, c.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, c.gw, c.gh, 0, gl.RG, gl.FLOAT, c.d)
  gl.uniform3fv(at('c1'), c.col[0]); gl.uniform3fv(at('c2'), c.col[1]); gl.uniform3fv(at('c3'), c.col[2])
  gl.uniform1f(at('t'), clock); gl.uniform1f(at('asp'), c.asp); gl.uniform1f(at('wide'), Math.max(0, Math.min(1, (c.asp - 1.5) / 1.5))); gl.uniform1f(at('seed'), c.seed); gl.uniform1f(at('dark'), c.dark ? 1 : 0)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  c.ctx.clearRect(0, 0, c.w, c.h); c.ctx.drawImage(cv, 0, cv.height - c.h, c.w, c.h, 0, 0, c.w, c.h)
  if (c.fresh) { c.fresh = false; c.cv.parentElement?.classList.add('is-live') }
}

function frame(now: number) {
  raf = 0
  const e = engine, still = reducedMotion()
  if (!e) return
  const gone = now - last
  if (gone < FRAME - 4 && !Array.from(cards).some((c) => c.fresh)) { raf = requestAnimationFrame(frame); return }
  const dt = Math.min(0.05, Math.max(0, gone / 1000)); last = now
  const calm = slow > 40, began = performance.now(); let drawn = 0, again = false
  if (!still) clock += dt
  if (!still && flowCovers() && !Array.from(cards).some((c) => c.fresh)) { raf = requestAnimationFrame(frame); return } // under the sheet between two screens (lib/flow.ts)
  for (const c of cards) {
    if (!c.seen || !c.w) continue
    const pushed = !still && c.energy > 0.002
    if (pushed) stepLiquid(c, dt)
    if (c.fresh || (!still && (!calm || pushed))) { paint(e, c); drawn++ }
    if (!still && (!calm || pushed)) again = true
  }
  if (drawn) slow = Math.max(0, slow + (performance.now() - began > 14 ? 1 : -0.25))
  if (again) raf = requestAnimationFrame(frame)
}
const wake = () => { if (!raf && engine) raf = requestAnimationFrame(frame) }

function onMove(ev: PointerEvent) {
  if (reducedMotion()) return
  for (const c of cards) {
    if (!c.seen) continue
    const r = c.box.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height, near = 0.35 * r.height
    const inside = ev.clientX > r.left - near && ev.clientX < r.right + near && ev.clientY > r.top - near && ev.clientY < r.bottom + near
    if (inside && Number.isFinite(c.px)) { const dx = (x - c.px) * c.asp, dy = y - c.py; if (Math.hypot(dx, dy) > 0.002) pushLiquid(c, x, y, dx, dy) }
    c.px = inside ? x : NaN; c.py = y
  }
  wake()
}

let sight: IntersectionObserver | null = null, size: ResizeObserver | null = null, look: MutationObserver | null = null
/** Puts the liquid on a canvas that fills `box`. Returns what takes it off again. */
export function liquidOn(cv: HTMLCanvasElement, box: HTMLElement): () => void {
  const ctx = cv.getContext('2d')
  if (!ctx || !start()) return () => {}
  if (!cards.size) {
    window.addEventListener('pointermove', onMove, { passive: true })
    sight = new IntersectionObserver((es) => { for (const x of es) for (const c of cards) if (c.box === x.target) { c.seen = x.isIntersecting; if (c.seen) c.fresh = true } wake() })
    size = new ResizeObserver((es) => { for (const x of es) for (const c of cards) if (c.box === x.target) measure(c); wake() })
    look = new MutationObserver(() => { for (const c of cards) measure(c); wake() })
    look.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-tenant'] })
  }
  const c: Card = { cv, box, ctx, seen: true, fresh: true, w: 0, h: 0, asp: 1, gw: 0, gh: 0, d: new Float32Array(0), v: new Float32Array(0), tmp: new Float32Array(0), energy: 0, px: NaN, py: NaN, seed: (seeds++ % 5) * 3.7, col: [], dark: false }
  cards.add(c); measure(c); sight?.observe(box); size?.observe(box); wake()
  return () => {
    cards.delete(c); sight?.unobserve(box); size?.unobserve(box)
    if (!cards.size) { window.removeEventListener('pointermove', onMove); sight?.disconnect(); size?.disconnect(); look?.disconnect(); cancelAnimationFrame(raf); raf = 0 }
  }
}
