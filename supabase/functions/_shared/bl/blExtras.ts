// GENERATED from src/lib/blExtras.ts by scripts/bl-shared.mjs. Do not edit here.
/**
 * 30 Dec: the tare weight and the volume of each container, from the container table of a BL as read ("Cargo Weight (kg)  Tare Weight (kg)  Volume (m³)",
 * "WEIGHT KG  CBM"). Taken from the text already kept with the read, so no BL has to be read again. Pure (it also runs in the server's BL check).
 */
import { CONTAINER_NO, numReadings, weightNum, type BlRead } from './blParse.ts'

export interface BoxExtra { tare_kg: string | null; cbm: string | null }

export function boxExtras(read: Pick<BlRead, '_text'> | null | undefined): Map<string, BoxExtra> {
  const out = new Map<string, BoxExtra>(), lines = String(read?._text ?? '').toUpperCase().split('\n')
  let tare = false, vol = false
  lines.forEach((l, i) => {
    const m = l.match(CONTAINER_NO)
    if (!m) {
      // a heading says which columns the rows under it have; it carries no long number
      if (/\d{5}/.test(l) || !/\b(CONTAINER|CTR|CNTR|WEIGHT|WT|TARE)\b/.test(l)) return
      const head = lines.slice(Math.max(0, i - 2), i + 1).join(' ')
      tare = /\bTARE\b/.test(l); vol = /VOLUME|\bCBM\b|M³|\bM3\b|MEASUREMENT/.test(head)
      return
    }
    const no = `${m[1]}${m[2]}${m[3]}`, had = out.get(no)
    if (!tare && !vol) return
    // the figures of the row: after the number, the seal and the type, without "2 PKGS" and "10 X 20"
    const figs = l.slice((m.index ?? 0) + m[0].length).replace(/\b(20|40|45)\s*('|FT\b|GP\b|DC\b|DV\b|HC\b|HQ\b)\s*[A-Z]*/g, ' ').replace(/\b\d+\s*(PKGS?|PACKAGES?|BLOCKS?|BUNDLES?|PALLETS?|CTNS?|CARTONS?|BAGS?|PCS|PIECES|CRATES?|SLABS?|DRUMS?|ROLLS?|BOXES)\b/g, ' ')
      .split(/\s+/).filter((t) => /^\d[\d.,]*$/.test(t))
    const g = figs.findIndex((t) => (weightNum(t) ?? 0) >= 500)
    if (g < 0) return
    const rest = figs.slice(g + 1)
    const t = tare && rest[0] ? numReadings(rest[0]).find((x) => x >= 1500 && x <= 6500) ?? null : null, okT = t != null
    const v = vol ? Number(String(rest[tare ? 1 : 0] ?? '').replace(',', '.')) : NaN, okV = v > 0.1 && v < 100
    out.set(no, { tare_kg: okT ? String(t) : had?.tare_kg ?? null, cbm: okV ? String(v) : had?.cbm ?? null })
  })
  return out
}
