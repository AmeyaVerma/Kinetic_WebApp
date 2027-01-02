import { resolvePlace } from '../components/kinetic/fleet/fleetPlaces.ts'
import type { Lane } from './reportFigures.ts'
/**
 * The trade lane map (January change 36): a sketch, not to scale. Ports stand at their own latitude and longitude on a plain grid, and are pushed apart where their names
 * would cover each other. A port that is on neither list is named under the map, never guessed.
 */
const MORE: Record<string, [lat: number, lon: number]> = {
  antalya: [36.84, 30.61], iskenderun: [36.69, 36.19], izmir: [38.44, 27.14], aliaga: [38.83, 26.94], gemlik: [40.43, 29.12], samsun: [41.3, 36.34], istanbul: [41.0, 28.7], ambarli: [40.97, 28.69], gebze: [40.78, 29.53], evyap: [40.77, 29.7], tekirdag: [40.97, 27.51], trabzon: [41.0, 39.74],
  laspezia: [44.1, 9.83], venice: [45.44, 12.25], venezia: [45.44, 12.25], ravenna: [44.49, 12.28], livorno: [43.56, 10.3], naples: [40.84, 14.27], salerno: [40.67, 14.75], trieste: [45.64, 13.75], ancona: [43.62, 13.5], gioiatauro: [38.45, 15.9], koper: [45.55, 13.73],
  sines: [37.95, -8.87], riachos: [39.44, -8.51], lisbon: [38.71, -9.14], lisboa: [38.71, -9.14], leixoes: [41.18, -8.7], barcelona: [41.35, 2.16], bilbao: [43.34, -3.03], marseille: [43.33, 5.34], fossurmer: [43.41, 4.87], lehavre: [49.48, 0.11], thessaloniki: [40.63, 22.93], constanta: [44.1, 28.66], odessa: [46.5, 30.75], gdansk: [54.38, 18.67], bremerhaven: [53.56, 8.55], southampton: [50.9, -1.43], londongateway: [51.5, 0.48],
  casablanca: [33.6, -7.62], tangier: [35.88, -5.5], algiers: [36.77, 3.07], rades: [36.8, 10.27], alexandria: [31.19, 29.87], damietta: [31.47, 31.76], beirut: [33.9, 35.52], haifa: [32.82, 35.0], ashdod: [31.83, 34.64], latakia: [35.52, 35.77], aqaba: [29.52, 35.0], icdembakasi: [-1.32, 36.9], nairobi: [-1.29, 36.82], lagos: [6.43, 3.39], apapa: [6.44, 3.37], tema: [5.64, 0.01], abidjan: [5.29, -4.01], dakar: [14.68, -17.43], capetown: [-33.91, 18.43], maputo: [-25.97, 32.57], beira: [-19.82, 34.83],
  newyork: [40.68, -74.05], newark: [40.69, -74.15], houston: [29.73, -95.01], minneapolis: [44.98, -93.27], savannah: [32.08, -81.09], charleston: [32.78, -79.93], norfolk: [36.93, -76.33], baltimore: [39.27, -76.58], miami: [25.78, -80.17], losangeles: [33.74, -118.27], longbeach: [33.75, -118.2], oakland: [37.8, -122.3], montreal: [45.5, -73.55], toronto: [43.64, -79.38], vancouver: [49.29, -123.1], santos: [-23.96, -46.31], buenosaires: [-34.6, -58.37], callao: [-12.05, -77.14], veracruz: [19.2, -96.13], manzanillo: [19.05, -104.31],
  xiamen: [24.45, 118.07], shenzhen: [22.5, 113.9], shekou: [22.48, 113.9], yantian: [22.57, 114.27], guangzhou: [22.8, 113.6], nansha: [22.65, 113.68], hongkong: [22.33, 114.12], qingdao: [36.07, 120.32], tianjin: [38.98, 117.78], xingang: [38.98, 117.78], dalian: [38.93, 121.65], kaohsiung: [22.6, 120.28], haiphong: [20.86, 106.69], hochiminh: [10.77, 106.72], laemchabang: [13.08, 100.88], bangkok: [13.7, 100.58], jakarta: [-6.1, 106.88], manila: [14.6, 120.96], tokyo: [35.6, 139.78], yokohama: [35.44, 139.66], kobe: [34.68, 135.2], sydney: [-33.97, 151.2], melbourne: [-37.83, 144.92],
  khoralfakkan: [25.35, 56.36], portklang: [3.0, 101.39], yangon: [16.77, 96.17],
}
export function whereIs(name: string): { lat: number; lon: number } | null {
  const k = name.toLowerCase().normalize('NFD').replace(/\([^)]*\)/g, '').replace(/[^a-z]/g, ''), m = MORE[k]; if (m) return { lat: m[0], lon: m[1] }
  const p = resolvePlace(name); return p ? { lat: p.lat, lon: p.lng } : null
}
/** Rough coastlines, [latitude, longitude]: only to tell where one is. */
export const LAND: [number, number][][] = [
  [[36.2, -5.6], [37, -9], [43.3, -9.2], [43.5, -1.6], [48.4, -4.7], [49.6, -1.5], [51, 2], [53.4, 6], [57.5, 8], [56, 12], [54.3, 11], [54.5, 19], [57.5, 22], [60, 30], [68, 34], [68, 60], [50, 60], [45, 50], [47, 39], [45.3, 36.5], [46.3, 31], [43.5, 28.6], [41.2, 29], [41, 40], [37, 46], [30.4, 48.5], [24, 52], [26, 56.3], [22.5, 59.8], [17, 55], [12.7, 44], [16.5, 42.5], [21.5, 39], [28, 34.6], [31.3, 34.2], [36.2, 36], [36.8, 34.6], [36.2, 32.5], [36.8, 30.6], [36.6, 28], [38.5, 26.4], [40.2, 26.2], [40.8, 24], [39, 23], [36.5, 22.7], [39.5, 20], [42.5, 18.4], [45.5, 13.6], [43.6, 13.6], [41.8, 16], [40, 18.4], [38, 15.7], [41, 13.8], [44.3, 9], [43.2, 5.3], [42.3, 3.2], [39, 0], [36.7, -2.2]],
  [[35.8, -5.9], [37.2, 10], [32.8, 13], [30.3, 19.5], [32.5, 22.5], [31, 30], [31.2, 32.4], [28, 33.3], [22, 36.8], [15.5, 39.7], [11.6, 43.2], [11.9, 51.2], [4, 48], [-4, 39.6], [-15, 40.7], [-26, 32.8], [-34, 26], [-34.5, 19], [-22.5, 14.4], [-9, 13], [4, 9.5], [6.3, 3], [4.5, -7.5], [14.7, -17.4], [28, -13]],
  [[30, 49], [27.2, 56.5], [25.2, 61.5], [25, 66.6], [23.7, 68.2], [22.4, 69], [20.8, 70.9], [22.2, 72.5], [19, 72.8], [15, 73.8], [8.1, 77.5], [13, 80.3], [16, 81.5], [19.8, 86], [21.8, 89], [22.5, 91.8], [16, 94.3], [16.5, 97.5], [8, 98.3], [1.4, 103.6], [13, 100.5], [8.7, 104.8], [12, 109.3], [18, 106.3], [21.5, 108.5], [22.3, 114], [30, 122], [37, 122.5], [40, 120], [39.5, 125], [34.5, 126.5], [35.3, 129.3], [43, 132], [55, 137], [60, 160], [70, 170], [72, 110], [70, 60], [50, 60], [37, 54], [37, 50]],
  [[16, -94.5], [20, -105.5], [31, -114], [34, -120.5], [48.3, -124.6], [60, -147], [70, -160], [69, -95], [60, -94], [52, -80], [62, -74], [52, -56], [45, -62], [41, -71], [35.3, -75.6], [30.5, -81.3], [25.2, -80.5], [30, -85], [29.5, -95], [21.5, -97.5], [18.5, -93], [21.5, -87.5], [9, -79.5]],
  [[8.5, -77.5], [12, -72], [10.5, -62], [4, -51.5], [-5.3, -35.5], [-23, -42], [-35, -57.5], [-52, -69], [-45, -74.5], [-18, -70.5], [-5, -81], [2, -79]],
  [[-12, 131], [-11, 142.5], [-20, 148.5], [-28, 153.5], [-38, 149], [-38, 140.5], [-32, 133], [-35, 117.5], [-22, 113.7], [-15, 124]],
]
export interface Dot { key: string; name: string; teu: number; side: 'pol' | 'pod'; x: number; y: number; r: number; /** where its name stands */ tx: number; ty: number; anchor: 'start' | 'middle' | 'end' }
export interface Arc { lane: Lane; d: string; w: number }
export interface Sketch { w: number; h: number; land: string[]; dots: Dot[]; arcs: Arc[]; /** ports that are on no list, or not typed */ off: string[] }
const box = (d: { tx: number; ty: number; anchor: Dot['anchor'] }, len: number) => { const w = len * 7.4 + 4, x = d.anchor === 'start' ? d.tx : d.anchor === 'end' ? d.tx - w : d.tx - w / 2; return [x, d.ty - 12, x + w, d.ty + 4] as const }
const hit = (a: readonly number[], b: readonly number[]) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
export const dotWords = (d: Pick<Dot, 'name' | 'teu'>) => `${d.name} ${Math.round(d.teu * 100) / 100}`

/** A rising scale through all the points: 45% true distance, 55% their order, so that ports standing together get room. Outside them it runs on evenly. */
export function bend(all: number[], lo: number, hi: number, least: number): (v: number) => number {
  const l = [...new Set(all.map((v) => Math.round(v * 100) / 100))].sort((a, b) => a - b), a = l[0], z = l[l.length - 1], wide = z - a
  if (wide < least) { const k = (hi - lo) / least / 2, m = (lo + hi) / 2, c = (a + z) / 2; return (v) => m + (v - c) * k }
  const at = l.map((v, i) => lo + (hi - lo) * (0.45 * ((v - a) / wide) + 0.55 * (i / (l.length - 1)))), k = (hi - lo) / wide
  return (v) => { if (v <= a) return lo + (v - a) * k; if (v >= z) return hi + (v - z) * k; let i = 1; while (l[i] < v) i++; return at[i - 1] + ((v - l[i - 1]) / (l[i] - l[i - 1])) * (at[i] - at[i - 1]) }
}

export function sketchOf(lanes: Lane[], W = 1040): Sketch {
  const at = new Map<string, { key: string; name: string; lat: number; lon: number; out: number; in: number }>(), off = new Set<string>(), ok: Lane[] = []
  for (const l of lanes) {
    const a = l.from && whereIs(l.from.name), b = l.to && whereIs(l.to.name)
    for (const [e, p] of [[l.from, a], [l.to, b]] as const) if (!p) off.add(e?.name ?? 'Ports not set')
    if (!a || !b) continue
    for (const [e, p, k] of [[l.from!, a, 'out'], [l.to!, b, 'in']] as const) { const o = at.get(e.key) ?? { key: e.key, name: e.name, ...p, out: 0, in: 0 }; o[k] += l.teu; at.set(e.key, o) }
    if (l.from!.key !== l.to!.key) ok.push(l)
  }
  const pts = [...at.values()]
  if (!pts.length) return { w: W, h: 0, land: [], dots: [], arcs: [], off: [...off] }
  // crowded parts are drawn wider than empty sea: each way the grid is a mix of the true distance and of the ports' order, and the coasts are bent with it
  const pad = 96, H = pts.length > 14 ? 600 : pts.length > 6 ? 500 : 400, X = bend(pts.map((p) => p.lon), pad, W - pad - 50, 12), Yn = bend(pts.map((p) => -p.lat), 60, H - 70, 8), Y = (lat: number) => Yn(-lat)
  const big = Math.max(...pts.map((p) => Math.max(p.out, p.in)), 1)
  const dots: Dot[] = pts.map((p) => ({ key: p.key, name: p.name, teu: p.out + p.in, side: p.out >= p.in ? 'pol' as const : 'pod' as const, x: X(p.lon), y: Y(p.lat), r: 4.5 + 8 * Math.sqrt(Math.max(p.out, p.in) / big), tx: 0, ty: 0, anchor: 'start' as const })).sort((a, b) => b.teu - a.teu || a.key.localeCompare(b.key))
  // pushed apart until no two ports stand closer than their names need
  for (let n = 0; n < 160; n++) { let moved = false
    for (let i = 0; i < dots.length; i++) for (let j = i + 1; j < dots.length; j++) { const a = dots[i], b = dots[j], need = a.r + b.r + 16; let dx = b.x - a.x, dy = b.y - a.y; const far = Math.hypot(dx, dy); if (far >= need) continue
      if (far < 0.01) { dx = 0.3; dy = 1 } const f = (need - far) / 2 / (Math.hypot(dx, dy) || 1); a.x -= dx * f; a.y -= dy * f; b.x += dx * f; b.y += dy * f; moved = true }
    for (const d of dots) { d.x = Math.min(W - 40, Math.max(40, d.x)); d.y = Math.min(H - 34, Math.max(34, d.y)) }
    if (!moved) break }
  const taken: (readonly number[])[] = dots.map((d) => [d.x - d.r, d.y - d.r, d.x + d.r, d.y + d.r])
  for (const d of dots) { const len = dotWords(d).length, g = d.r + 6, east = d.x > W / 2
    const all: [number, number, Dot['anchor']][] = [[d.x + g, d.y + 4, 'start'], [d.x - g, d.y + 4, 'end'], [d.x, d.y - g - 2, 'middle'], [d.x, d.y + g + 10, 'middle']], order = d.side === 'pod' && east ? all : [all[2], all[1], all[3], all[0]]
    let best = order[0], low = Infinity
    for (const c of order) { const b = box({ tx: c[0], ty: c[1], anchor: c[2] }, len), out = Math.max(0, 4 - b[0]) + Math.max(0, b[2] - W + 4), s = taken.reduce((n, t) => n + hit(b, t), 0) + out * 60; if (s < low - 0.5) { low = s; best = c } }
    d.tx = best[0]; d.ty = best[1]; d.anchor = best[2]; taken.push(box(d, len)) }
  const by = new Map(dots.map((d) => [d.key, d])), most = Math.max(...ok.map((l) => l.teu), 1)
  const arcs = ok.map((l) => { const a = by.get(l.from!.key)!, b = by.get(l.to!.key)!, far = Math.hypot(b.x - a.x, b.y - a.y), cx = (a.x + b.x) / 2, cy = Math.min(H - 6, Math.max(a.y, b.y) + Math.min(90, far * 0.16)); return { lane: l, d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`, w: 1.5 + 8 * (l.teu / most) } }).sort((a, b) => b.w - a.w)
  return { w: W, h: H, land: LAND.map((l) => `M${l.map(([la, lo]) => `${X(lo).toFixed(0)} ${Y(la).toFixed(0)}`).join('L')}Z`), dots, arcs, off: [...off] }
}
