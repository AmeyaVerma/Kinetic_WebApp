import type { EditorLine, TaxType } from './invoiceCalc'
import { isOceanLine } from './freightSell.ts'

/**
 * What the person making an invoice is told beside the field, while typing (package 063). Pure rules, no database. Nothing here stops a save or a send: the lines point out,
 * and they follow the same rules as the approvers' list (SQL invoice_check), so both say the same.
 */
export interface Hint { text: string; warn: boolean }
export interface BankRate { rate: number; on: string }

const DAY = 86400000
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const short = (iso: string) => new Date(day(iso)).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })
const long = (iso: string) => new Date(day(iso)).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
const plain = (n: number) => String(Math.round(n * 100) / 100)
/** the same words as the database: ocean, sea or air freight */
export const isMainFreight = (name: string | null | undefined): boolean => /\b(ocean|sea|air) ?freight\b/i.test(name ?? '')
export const OLD_DAYS = 30

export function dateHint(date: string, today: string, original?: { date: string; no: string } | null): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
  if (date > today) return `This date is in the future. Today is ${long(today)}.`
  if (original?.date && date < original.date) return `This is before ${original.no || 'the invoice it is against'}, dated ${long(original.date)}.`
  const n = Math.round((day(today) - day(date)) / DAY)
  return n > OLD_DAYS ? `This date is ${n} days ago.` : ''
}

/** The rate is typed on each invoice, normally a little over the bank rate, so it is never filled in: the bank rate stands under the box. */
export function rateHint(ex: number, bank: BankRate | null | undefined, date: string): Hint | null {
  if (!bank || !(bank.rate > 0)) return null
  const say = `bank rate ${plain(bank.rate)} of ${short(bank.on)}`
  // a bank rate more than a week older than the invoice has moved: only a clearly wrong figure is marked
  const slack = Math.round((day(date) - day(bank.on)) / DAY) > 7 ? 0.1 : 0
  if (ex > 0 && ex < bank.rate * (1 - slack) - 0.005) return { text: `Below the ${say}`, warn: true }
  if (ex > bank.rate * (1.05 + slack)) return { text: ex > bank.rate * 1.5 ? `Far above the ${say}` : `${plain((ex / bank.rate - 1) * 100)}% above the ${say}`, warn: true }
  return { text: say.replace(/^b/, 'B'), warn: false }
}

/** What a line may carry (siddharth, 30 Dec: GST is 18% in total, IGST or CGST and SGST together); the database says the same (_gst_ok, SQL 4054). `also`: the rates of the invoice a note is against. */
export function gstChoices(name: string, sez: boolean, also: number[] = []): number[] {
  const out = [18]
  if (isOceanLine(name)) out.push(5)
  if (sez || /reimburs|customs? duty|\b(HMF|MPF)\b/i.test(name)) out.push(0)
  return [...new Set([...out, ...also])]
}

export function gstHint(l: Pick<EditorLine, 'name' | 'gstRate'>, taxType: TaxType, sez: boolean): string {
  if (sez || taxType === 'ZERO_RATED_LUT' || !l.name.trim()) return ''
  return gstChoices(l.name, sez).includes(l.gstRate) ? '' : `GST is 18%, not ${plain(l.gstRate)}%`
}

export const zeroRate = (l: Pick<EditorLine, 'name' | 'rate'>): boolean => !!l.name.trim() && !(l.rate > 0)

const byWeight = (uom: string | null | undefined) => /kg|cbm|day|mt/i.test(uom ?? '')
/** The ocean freight counts other boxes than the booking has. Several freight lines (one for each size) are added up. */
export function boxesHint(lines: Pick<EditorLine, 'name' | 'qty' | 'uom'>[], boxes: number | null): string {
  if (!boxes) return ''
  const f = lines.filter((l) => isMainFreight(l.name) && !byWeight(l.uom))
  if (!f.length || f.reduce((a, l) => a + (Number(l.qty) || 0), 0) === boxes) return ''
  return `Booking has ${boxes} container${boxes === 1 ? '' : 's'}`
}
/** The quantity a new line starts with: the first ocean freight line takes the containers of the booking. */
export const startQty = (l: Pick<EditorLine, 'name' | 'qty' | 'uom'>, lines: Pick<EditorLine, 'name'>[], boxes: number | null): number =>
  boxes && isMainFreight(l.name) && !byWeight(l.uom) && !lines.some((x) => isMainFreight(x.name)) ? boxes : l.qty

export function stillNeeded(o: { party: boolean; lines: number; tax: boolean; exMissing: boolean; usdLine: boolean; reason: boolean }): string[] {
  return [!o.party && 'customer', !o.lines && 'at least one item', o.party && !o.tax && 'state or GSTIN of the customer', !!o.lines && o.usdLine && 'one line in USD', !!o.lines && o.exMissing && 'exchange rate', o.reason && 'reason for the note'].filter(Boolean) as string[]
}
