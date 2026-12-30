/**
 * Sense checks on what is typed for one container (28 Dec 2026). Two strengths: a "problem" cannot be true for any container and is not saved;
 * a "doubt" can be true but usually is a slip (a zero too many, one seal on two containers), so it is only a line beside the field.
 */
/** Above every loaded container there is; flat racks and heavy-duty containers go up to about 55,000 kg. */
export const MOST_KG = 60_000
/** Below the lightest empty container, so no verified gross mass can be this low. */
export const LEAST_VGM_KG = 1_500
/** What nearly all containers may weigh with their cargo; the container's own plate comes first when it is known. */
const USUAL: Record<number, number> = { 20: 30_480, 40: 32_500, 45: 32_500 }

export const kgText = (n: number): string => `${n.toLocaleString('en-IN')} kg`
/** The number typed: commas, spaces and "kg" are fine. null: blank; NaN: not a number. */
export const typedNumber = (v: unknown): number | null => {
  const t = String(v ?? '').replace(/[,\s]/g, '').replace(/(kgs?|pkgs?|ctns?|packages?)\.?$/i, '')
  return t === '' ? null : /^[+-]?\d*\.?\d+$|^[+-]?\d+\.$/.test(t) ? Number(t) : NaN
}

export function weightProblem(v: unknown, what = 'The weight', least = 0): string | null {
  const n = typedNumber(v)
  if (n === null) return null
  if (Number.isNaN(n)) return `${what} is a number in kg.`
  if (n <= 0) return `${what} must be above 0 kg.`
  if (n > MOST_KG) return `${what} of ${kgText(n)} is more than any container can weigh. Check for a zero too many.`
  if (n < least) return `${what} of ${kgText(n)} is less than an empty container weighs. It is the container and its cargo together.`
  return null
}
export const vgmProblem = (v: unknown): string | null => weightProblem(v, 'A VGM', LEAST_VGM_KG)
export function packagesProblem(v: unknown): string | null {
  const n = typedNumber(v)
  if (n === null) return null
  if (Number.isNaN(n)) return 'Packages is a number, for example 1,515.'
  if (n < 0) return 'Packages cannot be below 0.'
  if (!Number.isInteger(n)) return 'Packages is a whole number.'
  return n > 999_999 ? `${n.toLocaleString('en-IN')} packages in one container cannot be right.` : null
}

/** 20, 40 or 45 of "20GP", "40' HC", "45G1" and the like; null when it cannot be read. */
export const feetOf = (type: unknown): number | null => { const n = Number(/^\s*(20|40|45|22|42)/.exec(String(type ?? ''))?.[1]); return n === 22 ? 20 : n === 42 ? 40 : n || null }
export interface BoxWeights { type?: unknown; gross?: unknown; vgm?: unknown; /** the plate of this container, when it is in our fleet */ plate?: number | null }
/** Weights that can be true but are usually a slip. */
export function weightDoubts(b: BoxWeights): string[] {
  const g = typedNumber(b.gross), v = typedNumber(b.vgm), ft = feetOf(b.type), out: string[] = []
  const most = b.plate && b.plate > 10_000 ? b.plate : ft ? USUAL[ft] : Math.max(...Object.values(USUAL))
  const of = b.plate && b.plate > 10_000 ? `the ${kgText(most)} on this container's plate` : `${kgText(most)}, the usual most for a ${ft ? `${ft} ft ` : ''}container`
  if (g && g > most) out.push(`Gross ${kgText(g)} is above ${of}. Check it.`)
  if (v && v > most) out.push(`VGM ${kgText(v)} is above ${of}. Check it.`)
  if (g && v && v < g) out.push(`VGM ${kgText(v)} is below the gross weight ${kgText(g)}. The VGM is the cargo and the container together.`)
  else if (g && v && v - g > 6_000) out.push(`VGM ${kgText(v)} is ${kgText(v - g)} above the gross weight ${kgText(g)}, more than an empty container weighs. Check it.`)
  return out
}

const sealKey = (s: unknown) => String(s ?? '').toUpperCase().replace(/[\s-]/g, '')
export interface SealBox { id: string; /** how the container is called in the line */ name: string; seal?: unknown; custom?: unknown }
/** A seal belongs to one container. Which other container of the booking has it already, or null. */
export function sealElsewhere(boxes: SealBox[], id: string, kind: 'seal' | 'custom', typed: unknown): string | null {
  const s = sealKey(typed); if (!s) return null
  const o = boxes.find((b) => b.id !== id && sealKey(b[kind]) === s)
  return o ? `${kind === 'seal' ? 'Seal' : 'Custom seal'} ${String(typed).trim()} is already on ${o.name}. A seal belongs to one container.` : null
}

/** More containers than this on one new booking is asked about. */
export const MANY = 50
/** The weight of a whole booking spread over its containers, for the forms that ask one figure for all. */
export function averageDoubt(totalKg: unknown, containers: unknown, type?: unknown): string | null {
  const t = typedNumber(totalKg), n = typedNumber(containers)
  if (!t || !n || Number.isNaN(t) || Number.isNaN(n) || n < 1) return null
  const per = t / n, most = USUAL[feetOf(type) ?? 40]
  return per > most ? `That is about ${kgText(Math.round(per))} in each of ${n} container${n === 1 ? '' : 's'}, above the usual ${kgText(most)}. Check the weight.` : null
}
