import type { SoaLine, SoaSection } from './soa'

/**
 * The Litco columns of each SOA section (Spec v3 Phase 9). One section ROW is one B/L (or container) with many charge columns;
 * the database keeps one LINE per charge, so every charge is cross-checked on its own. Lines of one row share extra.row.
 * Core fields live on the line (bl_no, invoice_no, container_no, container size); the rest sit in line.extra.
 */
export type ColKind = 'text' | 'date' | 'num' | 'size'
export interface InfoCol { key: string; label: string; kind: ColKind; core?: 'bl_no' | 'invoice_no' | 'container_no' | 'container' }
export interface MoneyCol { key: string; label: string; charge: string; side: 'collection' | 'expense' }
export interface SectionSpec { info: InfoCol[]; money: MoneyCol[]; moneyGroups: [string, 'collection' | 'expense'][] }

const bl: InfoCol = { key: 'bl_no', label: 'B/L no.', kind: 'text', core: 'bl_no' }
const inv: InfoCol = { key: 'invoice_no', label: 'Invoice no.', kind: 'text', core: 'invoice_no' }
const cno: InfoCol = { key: 'container_no', label: 'Container no.', kind: 'text', core: 'container_no' }
const size: InfoCol = { key: 'size', label: 'Size', kind: 'size', core: 'container' }
const col = (key: string, label: string, charge: string, side: 'collection' | 'expense'): MoneyCol => ({ key, label, charge, side })

export const SECTION_SPECS: Record<Exclude<SoaSection, 'D'>, SectionSpec> = {
  A: {
    info: [bl, inv, size, cno, { key: 'pol', label: 'POL', kind: 'text' }, { key: 'pod', label: 'POD', kind: 'text' }, { key: 'vessel', label: 'Vessel and voyage', kind: 'text' }, { key: 'exrate', label: 'Ex. rate', kind: 'num' }],
    money: [col('c_freight', 'Freight', 'Freight', 'collection'), col('c_thc', 'THC', 'THC', 'collection'), col('c_bl', 'B/L', 'B/L fee', 'collection'), col('c_other', 'Other', 'Other', 'collection'),
      col('e_slot', 'Slot', 'Slot', 'expense'), col('e_thc', 'THC', 'THC', 'expense'), col('e_comm', 'Commission', 'Commission', 'expense')],
    moneyGroups: [['Collections', 'collection'], ['Disbursements', 'expense']],
  },
  B: {
    info: [bl, inv, { key: 'eta', label: 'ETA', kind: 'date' }, cno, { key: 'vessel', label: 'Vessel and voyage', kind: 'text' }, size, { key: 'discharge', label: 'Discharge date', kind: 'date' }, { key: 'yard_in', label: 'Yard-in date', kind: 'date' },
      { key: 'days_consignee', label: 'Days with consignee', kind: 'num' }, { key: 'free_days', label: 'Free days', kind: 'num' }],
    money: [col('c_freight', 'Freight', 'Freight', 'collection'), col('c_det', 'Detention collected', 'Detention collected', 'collection'), col('c_thc', 'THC', 'THC', 'collection'), col('c_agency', 'Agency fee', 'Agency fee', 'collection'),
      col('c_wash', 'Washing', 'Washing', 'collection'), col('c_cmc', 'CMC', 'CMC', 'collection'), col('c_dg', 'DG', 'DG', 'collection'), col('c_reefer', 'Reefer plug-in', 'Reefer plug-in', 'collection'), col('c_dd', 'Demurrage / detention', 'Demurrage / detention', 'collection'),
      col('e_thc', 'THC', 'THC', 'expense'), col('e_wash', 'Washing', 'Washing', 'expense'), col('e_agency', 'Agency fee', 'Agency fee', 'expense'), col('e_comm', 'Import commission', 'Import commission', 'expense'), col('e_edi', 'EDI', 'EDI', 'expense')],
    moneyGroups: [['Collections', 'collection'], ['Expenses', 'expense']],
  },
  C: {
    info: [{ key: 'vessel1', label: 'First vessel and voyage', kind: 'text' }, { key: 'vessel2', label: 'Second vessel and voyage', kind: 'text' }, { key: 'sailing', label: 'Sailing date', kind: 'date' }, { key: 'pol', label: 'POL', kind: 'text' }, { key: 'pod', label: 'POD', kind: 'text' },
      { key: 'final_pod', label: 'Final POD', kind: 'text' }, { key: 'exrate', label: 'Ex. rate', kind: 'num' }, bl, cno, size],
    money: [col('e_slot', 'Slot', 'Slot', 'expense'), col('e_thc', 'THC', 'THC', 'expense'), col('e_athc', 'Additional THC', 'Additional THC', 'expense'), col('e_ssr', 'SSR', 'SSR', 'expense'), col('e_edi', 'EDI', 'EDI', 'expense'), col('e_comm', 'Agency commission', 'Agency commission', 'expense')],
    moneyGroups: [['Charges', 'expense']],
  },
  E: {
    info: [{ key: 'type', label: 'Type of charge', kind: 'text' }, cno, inv],
    money: [], moneyGroups: [],
  },
}

/** Lines of one section grouped into rows (lines sharing extra.row, else each line on its own). */
export interface SectionRow { key: string; lines: SoaLine[]; info: Record<string, string>; money: Record<string, number>; other: { collection: number; expense: number }; total: number; net: number; worst: string }
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const RANK: Record<string, number> = { 'Not matched': 5, 'No agreed rate': 4, 'Above agreed': 3, 'Below agreed': 2, Matching: 1 }
export const checkLabel = (status: string, accepted = false) => (accepted && status !== 'Matching' ? 'ACCEPTED' : status === 'Matching' ? 'OK' : status === 'Above agreed' ? 'OVER' : status === 'Below agreed' ? 'UNDER' : status === 'No agreed rate' ? 'NO RATE' : 'NOT MATCHED')

export function sectionRows(section: Exclude<SoaSection, 'D'>, lines: SoaLine[]): SectionRow[] {
  const spec = SECTION_SPECS[section]
  const by = new Map<string, SoaLine[]>()
  for (const l of lines.filter((x) => x.section === section)) {
    const k = String(l.extra?.row ?? l.id)
    by.set(k, [...(by.get(k) ?? []), l])
  }
  return [...by.entries()].map(([key, ls]) => {
    const info: Record<string, string> = {}
    for (const c of spec.info) {
      info[c.key] = c.core
        ? (ls.map((l) => (c.core === 'container' ? (l.container ? `${l.container}'` : '') : String(l[c.core as 'bl_no' | 'invoice_no' | 'container_no'] ?? ''))).find(Boolean) ?? '')
        : String(ls.map((l) => l.extra?.[c.key]).find((x) => x !== undefined && x !== '') ?? '')
    }
    if (section === 'E') info.type = info.type || ls[0]?.charge || ''
    const money: Record<string, number> = {}
    const other = { collection: 0, expense: 0 }
    for (const l of ls) {
      const m = spec.money.find((c) => c.charge.toLowerCase() === l.charge.toLowerCase() && c.side === l.kind)
      if (m) money[m.key] = r2((money[m.key] ?? 0) + l.billed_usd); else other[l.kind] = r2(other[l.kind] + l.billed_usd)
    }
    const coll = r2(ls.filter((l) => l.kind === 'collection').reduce((n, l) => n + l.billed_usd, 0))
    const exp = r2(ls.filter((l) => l.kind === 'expense').reduce((n, l) => n + l.billed_usd, 0))
    const live = ls.filter((l) => !l.accepted || l.status === 'Not matched')
    const worst = (live.length ? live : ls).reduce((w, l) => (RANK[l.status] > RANK[w] ? l.status : w), 'Matching')
    return { key, lines: ls, info, money, other, total: r2(coll + exp), net: r2(coll - exp), worst }
  })
}
