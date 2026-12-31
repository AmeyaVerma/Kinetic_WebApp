import { perTeu, TEU_NOTE, teuOf } from './charges.ts'

/**
 * Changes 7-9 (Siddharth 21 Dec): every customer has its own tariff (per CFS, with versions). Invoices take their rates from the tariff
 * of the CUSTOMER on the job order, never the billing party's (Sandesh, 27 Dec): a charge picked on an invoice comes with its tariff rate (still editable), and "Add tariff" puts the tariff's charges on at once.
 */
export interface TTariff { id: string; customer_id: string | null; customer_name: string; partner_code: string; version: number; start_date: string; status: string; storage_rate: number | null; free_days: number | null; source?: string | null; storage_from?: 'after_free' | 'day_one'; standard_for?: string | null; edited_at?: string | null; edited_by_name?: string | null }
/** The mark on a tariff whose saving stopped half way. Tariffs are never deleted (a database rule), so it stays in the table; no list shows it and no invoice reads it. */
export const NOT_SAVED = 'Not saved'
export const isSaved = (t: { source?: string | null }) => t.source !== NOT_SAVED
export interface TTLine { tariff_id: string; cargo_type: string; delivery: string; jo_type: string; size: string; item_name: string; rate: number | null; free_days?: number | null }
export interface TTAddon { tariff_id: string; code: string; label: string; size: string | null; unit?: string | null; rate: number | null; multiplier: number | null }

const sz = (s: string | null | undefined) => { const n = (s ?? '').match(/^\d+/)?.[0]; return n === '45' ? '40' : n ?? '' }

/** One customer's tariff for this CFS on the invoice date: the newest version that has started; else the active one. */
export function customerTariff(all: TTariff[], customerId: string | null | undefined, partner: string, date: string, customerName?: string | null): TTariff | null {
  const mine = all.filter((t) => isSaved(t) && !t.standard_for && t.partner_code === partner && ((customerId && t.customer_id === customerId) || (!t.customer_id && customerName && t.customer_name === customerName)))
  const started = mine.filter((t) => t.start_date <= date).sort((a, b) => b.start_date.localeCompare(a.start_date) || b.version - a.version)
  return started[0] ?? mine.find((t) => t.status === 'active') ?? null
}

/** The tariff an invoice reads: that of the customer on the job order. The tariff saved on the job order counts only while it is that customer's. Null: no rates, whoever is billed. */
export function jobTariff(all: TTariff[], jo: { customer_id: string | null; customer_name: string | null; tariff_id?: string | null } | null | undefined, partner: string, date: string): TTariff | null {
  if (!jo || (!jo.customer_id && !jo.customer_name)) return null
  const kept = all.find((t) => t.id === jo.tariff_id && isSaved(t) && !t.standard_for && t.partner_code === partner && (jo.customer_id && t.customer_id ? t.customer_id === jo.customer_id : t.customer_name.trim().toLowerCase() === (jo.customer_name ?? '').trim().toLowerCase()))
  return customerTariff(all, jo.customer_id, partner, date, jo.customer_name) ?? kept ?? null
}

/** Whether a tariff has a storage rate of its own: day slabs, one rate per day, or the charge "storage per day" with a rate. */
export const hasStorage = (t: Pick<TTariff, 'id' | 'storage_rate'>, slabs: { tariff_id: string }[], addons: Pick<TTAddon, 'tariff_id' | 'code' | 'rate'>[]) =>
  t.storage_rate != null || slabs.some((s) => s.tariff_id === t.id) || addons.some((a) => a.tariff_id === t.id && a.code === 'storage_per_day' && a.rate != null)
/** The storage table for a kind of job order (Siddharth, 28 Dec 2026): the newest version that has started; else the running one. */
export function standardStorage(all: TTariff[], joType: string | null | undefined, partner: string, date: string): TTariff | null {
  const m = all.filter((t) => isSaved(t) && !!joType && t.standard_for === joType && t.partner_code === partner)
  return m.filter((t) => t.start_date <= date).sort((a, b) => b.start_date.localeCompare(a.start_date) || b.version - a.version)[0] ?? m.find((t) => t.status === 'active') ?? null
}
/** Free days of one box on its customer's tariff: those of the handling line it is charged by (7 for dock destuff, 10 for the rest), else the tariff's. The database fills them the same way at CFS IN (_cfs_free_days). */
function lineFree(own: TTariff, joType: string | null | undefined, lines: { tariff_id: string; jo_type: string; delivery?: string; size?: string; cargo_type?: string; free_days?: number | null }[], box?: { size: string | null; delivery: 'loaded' | 'destuff' | null }): number | null {
  if (!box) return own.free_days ?? null
  const want = box.delivery === 'destuff' ? 'Dock destuff' : 'Factory destuff'
  const l = lines.filter((x) => x.tariff_id === own.id && (x.jo_type === joType || x.jo_type === 'Any') && x.delivery === want && (!sz(box.size) || sz(x.size) === sz(box.size)))
    .sort((a, b) => Number(b.jo_type === joType) - Number(a.jo_type === joType) || Number(b.cargo_type === 'General') - Number(a.cargo_type === 'General'))[0]
  return l?.free_days ?? own.free_days ?? null
}
/** Where storage comes from: the customer's own rate; without one, the table for the kind of job order. Free days then: the table's, or the customer's if their tariff covers that kind and gives more (the database fills them the same way at CFS IN). */
export function storageFor(own: TTariff | null, joType: string | null | undefined, partner: string, date: string, ctx: { tariffs: TTariff[]; slabs: { tariff_id: string }[]; addons: TTAddon[]; lines: { tariff_id: string; jo_type: string; delivery?: string; size?: string; cargo_type?: string; free_days?: number | null }[] }, box?: { size: string | null; delivery: 'loaded' | 'destuff' | null }): { tariff: TTariff | null; free: number | null; standard: boolean } {
  const r = storageOf(own, joType, partner, date, ctx, box)
  return joType === 'Enbloc' ? { ...r, free: 0 } : r // En-Block has no free days, whatever the tariff says (Siddharth, 31 Dec 2026)
}
function storageOf(...[own, joType, partner, date, ctx, box]: Parameters<typeof storageFor>): ReturnType<typeof storageFor> {
  const std = own && hasStorage(own, ctx.slabs, ctx.addons) ? null : standardStorage(ctx.tariffs, joType, partner, date)
  const free = own ? lineFree(own, joType, ctx.lines, box) : null
  if (!std) return { tariff: own, free, standard: false }
  const covers = !!own && ctx.lines.some((l) => l.tariff_id === own.id && (l.jo_type === joType || l.jo_type === 'Any'))
  return { tariff: std, free: Math.max(std.free_days ?? 0, covers ? free ?? 0 : 0), standard: true }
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
  // a size without its own rate has no rate: the other size's is never taken for it
  const a = ad.find((x) => ctx.size && x.size && sz(x.size) === sz(ctx.size)) ?? ad.find((x) => !x.size) ?? (ctx.size ? undefined : ad[0])
  return a?.rate != null ? a.rate * (a.multiplier ?? 1) : null
}

export interface TariffCharge { key: string; code: string; label: string; rate: number | null; qty: number; size: string | null; note?: string }
/** Everything on a tariff as invoice lines: handling per container size (quantity = containers of that size), each add-on once per container (storage per day: 1). */
export function tariffCharges(tid: string, ctx: { lines: TTLine[]; addons: TTAddon[]; boxes: { size: string | null }[]; delivery?: 'loaded' | 'destuff' | null; joType?: string | null; names: (code: string) => string }): TariffCharge[] {
  const bySize = new Map<string, number>()
  ctx.boxes.forEach((b) => bySize.set(sz(b.size), (bySize.get(sz(b.size)) ?? 0) + 1))
  if (!bySize.size) [...new Set(ctx.lines.filter((l) => l.tariff_id === tid).map((l) => sz(l.size)))].forEach((s) => bySize.set(s, 1))
  const out: TariffCharge[] = []; const two = (code: string, s: string | null | undefined) => code !== 'storage_per_day' && perTeu(ctx.addons, tid, code, s) && teuOf(s) === 2
  for (const [s, n] of bySize) out.push({ key: `handling|${s}`, code: 'handling', label: `${ctx.names('handling')}${bySize.size > 1 ? ` (${s}')` : ''}`, rate: tariffRate(tid, 'handling', { ...ctx, size: s }), qty: n, size: s })
  const codes = [...new Set(ctx.addons.filter((a) => a.tariff_id === tid && !a.multiplier && a.code !== 'size45_pct').map((a) => a.code))]
  for (const code of codes) {
    const sized = ctx.addons.some((a) => a.tariff_id === tid && a.code === code && a.size)
    if (sized || (bySize.size > 1 && code !== 'storage_per_day')) for (const [s, n] of bySize) out.push({ key: `${code}|${s}`, code, label: `${ctx.names(code)}${bySize.size > 1 ? ` (${s}')` : ''}`, rate: tariffRate(tid, code, { ...ctx, size: s }), qty: code === 'storage_per_day' ? 1 : two(code, s) ? n * 2 : n, size: s, note: two(code, s) ? TEU_NOTE : '' })
    else out.push({ key: code, code, label: ctx.names(code), rate: tariffRate(tid, code, ctx), qty: code === 'storage_per_day' ? 1 : Math.max(1, ctx.boxes.length) * (two(code, ctx.boxes[0]?.size) ? 2 : 1), size: null, note: two(code, ctx.boxes[0]?.size) ? TEU_NOTE : '' })
  }
  return out
}
