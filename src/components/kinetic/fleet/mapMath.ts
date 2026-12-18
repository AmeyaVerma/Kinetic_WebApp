/** Web Mercator tile maths for the Fleet map (no network; used by SlippyMap and the offline tests). */
export interface LatLng { lat: number; lng: number }
export const TILE = 256
export const MIN_Z = 2
export const MAX_Z = 13

/** Web Mercator, as a fraction of the world (0 to 1). */
export function lngToU(lng: number): number { return (lng + 180) / 360 }
export function latToV(lat: number): number {
  const c = Math.max(-85.05, Math.min(85.05, lat)) * (Math.PI / 180)
  return (1 - Math.log(Math.tan(Math.PI / 4 + c / 2)) / Math.PI) / 2
}

/** The largest zoom (and centre) at which all points fit inside width x height with `pad` pixels to spare. */
export function fitView(points: LatLng[], width: number, height: number, pad = 48, maxZoom = 9): { zoom: number; u: number; v: number } {
  if (!points.length || width <= 0 || height <= 0) return { zoom: 4, u: lngToU(66), v: latToV(22) }
  const us = points.map((p) => lngToU(p.lng)); const vs = points.map((p) => latToV(p.lat))
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs)
  let zoom = MIN_Z
  for (let z = Math.min(MAX_Z, maxZoom); z >= MIN_Z; z--) {
    const s = TILE * 2 ** z
    if ((u1 - u0) * s <= Math.max(40, width - pad * 2) && (v1 - v0) * s <= Math.max(40, height - pad * 2)) { zoom = z; break }
  }
  return { zoom, u: (u0 + u1) / 2, v: (v0 + v1) / 2 }
}

