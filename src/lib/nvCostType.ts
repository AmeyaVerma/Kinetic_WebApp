import type { LineInvoice } from './lineInvoice'

/** What a line or vendor invoice on a Kinetic NVOCC booking is for (SQL 3660). The database keeps it in sales_purchase_docs.kind and the profit rule reads it. */
export const NV_COST_TYPES = ['slot', 'terminal', 'haulage', 'depot', 'repair', 'other'] as const
export type NvCostType = (typeof NV_COST_TYPES)[number]
export const NV_COST_WORD: Record<NvCostType, string> = { slot: 'Slot', terminal: 'Terminal', haulage: 'Haulage', depot: 'Depot', repair: 'Repair', other: 'Other' }
export const isNvCostType = (v: string | null | undefined): v is NvCostType => (NV_COST_TYPES as readonly string[]).includes(v ?? '')

const RULES: [NvCostType, RegExp][] = [
  ['repair', /\b(REPAIRS?|M ?(&|AND) ?R|WASHING|CLEANING|DAMAGES?)\b/],
  ['depot', /\b(LIFT[- ]?(ON|OFF)|LOLO|DEPOT|EMPTY (STORAGE|HANDLING|YARD)|OFFLOADING)\b/],
  ['haulage', /\b(HAULAGE|HAULIER|TRANSPORT(ATION)?|TRUCKING|TRAILER|CARTAGE|INLAND|RAIL)\b/],
  ['slot', /\b(SLOTS?|SEA ?FREIGHT|OCEAN FREIGHT|BASIC FREIGHT|FEEDER)\b/],
  ['terminal', /\b(TERMINAL|THC|WHARFAGE|STEVEDOR\w*|PORT (CHARGES?|DUES))\b/],
]
/** The type of an invoice from its charges, else from its sender's name. Null when nothing says it, or the charges say different things: then a person chooses. */
export function costTypeOf(read: Pick<LineInvoice, 'charges' | 'vendor' | 'kind'> | null | undefined): NvCostType | null {
  if (!read) return null
  const one = (t: string) => RULES.find(([, re]) => re.test(t.toUpperCase()))?.[0] ?? null
  const found = new Set(read.charges.map((c) => one(c.name)).filter((x) => x !== null))
  if (found.size === 1) return [...found][0]
  if (found.size > 1) return found.has('slot') ? 'slot' : null // the operator's own bill carries its terminal charges with the slot
  return read.kind === 'freight' ? 'slot' : one(read.vendor ?? '')
}
