import type { BlBox } from './pdf/klBlEdits.ts'

/**
 * What a House BL is warned about before it goes out: the same containers on another BL of the booking, a shipped on board date that the containers' own dates
 * speak against, and a number the booking does not know. Pure, no database. These are warnings with a question: a hard stop is the owner's to decide.
 */
export interface OtherBl { no: string; status: string; boxes: BlBox[] }
const clean = (s: string | null | undefined) => (s ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
const kg = (s: string | null | undefined): number | null => { const n = parseFloat((s ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) && n > 0 ? n : null }
const out = (s: string) => s === 'Issued' || s === 'Released'

/** Per other live BL, the containers that are on this one as well. A container shared by weight (each BL carries its part, together no more than the container) is not one of them. */
export function sharedBoxes(mine: BlBox[], others: OtherBl[], booked: BlBox[]): { no: string; status: string; out: boolean; boxes: string[] }[] {
  const whole = new Map(booked.map((b) => [clean(b.no), kg(b.gross)]))
  const carried = (no: string) => { let sum = 0; for (const l of [{ boxes: mine }, ...others]) for (const b of l.boxes) if (clean(b.no) === no) { const g = kg(b.gross); if (g === null) return null; sum += g } return sum }
  const partOnly = (no: string) => { const all = whole.get(no) ?? null, sum = carried(no); return all !== null && sum !== null && sum <= all * 1.005 }
  const here = [...new Set(mine.map((b) => clean(b.no)).filter(Boolean))].filter((no) => !partOnly(no))
  return others.filter((o) => o.status !== 'Cancelled')
    .map((o) => { const theirs = new Set(o.boxes.map((b) => clean(b.no))); return { no: o.no, status: o.status, out: out(o.status), boxes: here.filter((n) => theirs.has(n)) } })
    .filter((o) => o.boxes.length).sort((a, b) => Number(b.out) - Number(a.out))
}
/** "GLDU2315538 and 2 more" */
export const boxNames = (nos: string[]): string => (nos.length <= 3 ? nos.join(', ') : `${nos.slice(0, 2).join(', ')} and ${nos.length - 2} more`)
export const sharedText = (s: ReturnType<typeof sharedBoxes>): string => s.map((o) => `${boxNames(o.boxes)} ${o.boxes.length === 1 ? 'is' : 'are'} also on ${o.no} (${o.out ? o.status : 'draft'}).`).join(' ')

/** The days a container moved, as typed on the booking (kl_mnr_boxes). */
export interface BoxDays { no: string | null; d: Record<string, string> }
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

/**
 * What the dates on the booking say about the shipped on board date, and the date that would agree. Null: nothing speaks against it.
 * A later date than the ETD is normal (the ship was late), so only an earlier one is said.
 */
export function sobNote(sob: string, nos: string[], days: BoxDays[], etd: string | null | undefined): { text: string; use: string | null } | null {
  const want = new Set(nos.map(clean)), on = days.filter((x) => x.no && want.has(clean(x.no)))
  const all = (k: string) => on.map((x) => x.d[k]?.slice(0, 10)).filter((v): v is string => !!v).sort()
  const gate = all('gate_in').at(-1) ?? null, sailed = [...new Set(all('vessel_sailed'))], last = sailed.at(-1) ?? null
  const use = last && last !== sob ? last : null
  if (!sob) return last ? { text: `The containers sailed on ${dmy(last)}`, use } : null
  if (gate && sob < gate) return { text: `Before the last container was gated in, ${dmy(gate)}`, use: last && last >= gate ? use : null }
  if (last) return sailed.includes(sob) ? null : { text: `The containers sailed on ${dmy(last)}`, use }
  const due = etd?.slice(0, 10)
  return due && sob < due ? { text: `Before the sailing date on the booking, ${dmy(due)}`, use: null } : null
}

/** The House BL numbers on the booking that no BL in the ERP carries yet: one of them is offered before a new number is taken. */
export function unusedHbl(hblNo: string | null | undefined, made: (string | null)[]): string[] {
  const have = new Set(made.map(clean))
  return [...new Set((hblNo ?? '').split(/[,;/\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean))].filter((x) => /^KL[A-Z]{6}\d{6}$/.test(x) && !have.has(x))
}
/** The number the booking shows when none of its House BLs carries it: the DO and the invoices print that one. */
export function numberApart(hblNo: string | null | undefined, made: (string | null)[]): string | null {
  const on = (hblNo ?? '').trim()
  if (!on || !made.some(Boolean)) return null
  const have = new Set(made.map(clean))
  return on.split(/[,;/\s]+/).some((x) => have.has(clean(x))) ? null : on
}
