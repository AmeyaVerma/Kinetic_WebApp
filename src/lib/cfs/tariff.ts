/**
 * Changes 7-9 (Siddharth 21 Dec): every customer has its own tariff (per CFS, with versions). Invoices take their rates from the billing
 * party's tariff: a charge picked on an invoice comes with its tariff rate (still editable), and "Add tariff" puts the tariff's charges on at once.
 */
export interface TTariff { id: string; customer_id: string | null; customer_name: string; partner_code: string; version: number; start_date: string; status: string; storage_rate: number | null; free_days: number | null; source?: string | null }
/** The mark on a tariff whose saving stopped half way. Tariffs are never deleted (a database rule), so it stays in the table; no list shows it and no invoice reads it. */
export const NOT_SAVED = 'Not saved'
export const isSaved = (t: { source?: string | null }) => t.source !== NOT_SAVED
export interface TTLine { tariff_id: string; cargo_type: string; delivery: string; jo_type: string; size: string; item_name: string; rate: number | null }
export interface TTAddon { tariff_id: string; code: string; label: string; size: string | null; unit?: string | null; rate: number | null; multiplier: number | null }

const sz = (s: string | null | undefined) => { const n = (s ?? '').match(/^\d+/)?.[0]; return n === '45' ? '40' : n ?? '' }

/** The billing party's tariff for this CFS on the invoice date: the newest version that has started; else the active one. */
export function customerTariff(all: TTariff[], customerId: string | null | undefined, partner: string, date: string, customerName?: string | null): TTariff | null {
  const mine = all.filter((t) => isSaved(t) && t.partner_code === partner && ((customerId && t.customer_id === customerId) || (!t.customer_id && customerName && t.customer_name === customerName)))
  const started = mine.filter((t) => t.start_date <= date).sort((a, b) => b.start_date.localeCompare(a.start_date) || b.version - a.version)
  return started[0] ?? mine.find((t) => t.status === 'active') ?? null
}

/** Rate of one charge on a tariff. Handling follows the delivery type and container size; other charges come from the tariff's add-ons. Null when the tariff has no price. */
export function tariffRate(tid: string | null | undefined, code: string, ctx: { lines: TTLine[]; addons: TTAddon[]; size?: string | null; delivery?: 'loaded' | 'destuff' | null; joType?: string | null; storageRate?: number | null }): number | null {
  if (!tid) return null
  if (code === 'handling') {
    const want = ctx.delivery === 'destuff' ? 'Dock destuff' : 'Factory destuff'
    const cand = ctx.lines.filter((l) => l.tariff_id === tid && (!ctx.size || sz(l.size) === sz(ctx.size)))
    const score = (l: TTLine) => (l.delivery === want ? 4 : 0) + (l.jo_type === ctx.joType ? 1 : 0) + (l.rate != null ? 0.5 : 0)
    return [...cand].sort((a, b) => score(b) - score(a))[0]?.rate ?? null
  }
  if (code === 'storage_per_day' && ctx.storageRate != null) return ctx.storageRate
  const ad = ctx.addons.filter((a) => a.tariff_id === tid && a.code === code)
  const a = ad.find((x) => ctx.size && x.size && sz(x.size) === sz(ctx.size)) ?? ad.find((x) => !x.size) ?? ad[0]
  return a?.rate != null ? a.rate * (a.multiplier ?? 1) : null
}

export interface TariffCharge { key: string; code: string; label: string; rate: number | null; qty: number; size: string | null }
/** Everything on a tariff as invoice lines: handling per container size (quantity = containers of that size), each add-on once per container (storage per day: 1). */
export function tariffCharges(tid: string, ctx: { lines: TTLine[]; addons: TTAddon[]; boxes: { size: string | null }[]; delivery?: 'loaded' | 'destuff' | null; joType?: string | null; names: (code: string) => string }): TariffCharge[] {
  const bySize = new Map<string, number>()
  ctx.boxes.forEach((b) => bySize.set(sz(b.size), (bySize.get(sz(b.size)) ?? 0) + 1))
  if (!bySize.size) [...new Set(ctx.lines.filter((l) => l.tariff_id === tid).map((l) => sz(l.size)))].forEach((s) => bySize.set(s, 1))
  const out: TariffCharge[] = []
  for (const [s, n] of bySize) out.push({ key: `handling|${s}`, code: 'handling', label: `${ctx.names('handling')}${bySize.size > 1 ? ` (${s} ft)` : ''}`, rate: tariffRate(tid, 'handling', { ...ctx, size: s }), qty: n, size: s })
  const codes = [...new Set(ctx.addons.filter((a) => a.tariff_id === tid && !a.multiplier && a.code !== 'size45_pct').map((a) => a.code))]
  for (const code of codes) {
    const sized = ctx.addons.some((a) => a.tariff_id === tid && a.code === code && a.size)
    if (sized) for (const [s, n] of bySize) out.push({ key: `${code}|${s}`, code, label: `${ctx.names(code)}${bySize.size > 1 ? ` (${s} ft)` : ''}`, rate: tariffRate(tid, code, { ...ctx, size: s }), qty: code === 'storage_per_day' ? 1 : n, size: s })
    else out.push({ key: code, code, label: ctx.names(code), rate: tariffRate(tid, code, ctx), qty: code === 'storage_per_day' ? 1 : Math.max(1, ctx.boxes.length), size: null })
  }
  return out
}
