/**
 * The weekly check of RKS (W1, SQL 3420 and 3421) and of Kinetic (3626). Every Friday night the database keeps one report per company for one reader. The tables answer nobody else,
 * so nothing here checks who is asking: for everyone but the reader every read comes back empty.
 */
import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { useAdminNow } from '../components/layout/routeAccess'
import { COMPANY_SHORT, companyKindFrom, useCompanyKind, type CompanyKind } from './company'

export const WEEKLY_PATH = '/weekly-check'

export interface CheckReport { id: string; for_day: string; made_at: string; status: 'done' | 'failed'; is_first: boolean; to_correct: number; missing: number; health: string | null }
export interface CheckRow {
  id: string; state: 'open' | 'fixed' | 'fine'; rule: string; grp: 'correct' | 'missing'; dept: string; who: string; title: string; fix: string; sort: number
  item_key: string; mark: string; ref: string | null; what: string; link: string | null; first_seen: string
}
export interface FineRow { id: string; title: string; ref: string | null; what: string; said_at: string }

/** Rows of one check, in the order of the report. */
export interface CheckGroup { rule: string; title: string; who: string; fix: string; dept: string; rows: CheckRow[] }

export function groupRows(rows: CheckRow[]): CheckGroup[] {
  const m = new Map<string, CheckGroup & { sort: number }>()
  for (const r of rows) {
    const g = m.get(r.rule) ?? { rule: r.rule, title: r.title, who: r.who, fix: r.fix, dept: r.dept, sort: r.sort, rows: [] }
    g.rows.push(r)
    m.set(r.rule, g)
  }
  const out = [...m.values()].sort((a, b) => a.sort - b.sort)
  for (const g of out) g.rows.sort((a, b) => (a.ref ?? '').localeCompare(b.ref ?? '') || a.what.localeCompare(b.what))
  return out
}

const DAY = 86400000
/** Weeks a row has been on the list. 0 = it is on the list for the first time. */
export const weeksOpen = (firstSeen: string, forDay: string) => Math.max(0, Math.round((Date.parse(forDay) - Date.parse(firstSeen)) / DAY / 7))
/** "New" or "2 weeks". Empty on the very first report, where everything would be new. */
export function ageText(r: Pick<CheckRow, 'first_seen'>, rep: Pick<CheckReport, 'for_day' | 'is_first'>): string {
  if (rep.is_first) return ''
  const w = weeksOpen(r.first_seen, rep.for_day)
  return w === 0 ? 'New' : `${w} week${w === 1 ? '' : 's'}`
}

/** "RKSF2627000008, 009, 010": only the last three figures are repeated when the rest is the same. */
export function shortRefs(refs: string[]): string {
  let head = ''
  return refs.map((r) => {
    const h = /^[A-Z]+\d{7,}$/.test(r) ? r.slice(0, -3) : ''
    if (h && h === head) return r.slice(-3)
    head = h
    return r
  }).join(', ')
}

/** Lines for the PDF: rows that say the same thing share one line. */
export interface CheckLine { refs: string; what: string; age: string }
export function linesOf(g: CheckGroup, rep: Pick<CheckReport, 'for_day' | 'is_first'>): CheckLine[] {
  const m = new Map<string, { refs: string[]; what: string; age: string }>()
  for (const r of g.rows) {
    const age = ageText(r, rep)
    const k = `${r.what}|${age}`
    const l = m.get(k) ?? { refs: [], what: r.what, age }
    if (r.ref && !l.refs.includes(r.ref)) l.refs.push(r.ref)
    m.set(k, l)
  }
  return [...m.values()].map((l) => ({ refs: shortRefs(l.refs), what: l.what, age: l.age }))
}

/** The four figures. Counted from the rows, so they follow "This is fine" at once. `fresh` is null on the first report. */
export function countsOf(rows: CheckRow[], rep: Pick<CheckReport, 'for_day' | 'is_first'>): { correct: number; missing: number; fresh: number | null; fixed: number } {
  const open = rows.filter((r) => r.state === 'open')
  return {
    correct: open.filter((r) => r.grp === 'correct').length, missing: open.filter((r) => r.grp === 'missing').length,
    fresh: rep.is_first ? null : open.filter((r) => ageText(r, rep) === 'New').length, fixed: rows.filter((r) => r.state === 'fixed').length,
  }
}

const REPORT_COLS = 'id, for_day, made_at, status, is_first, to_correct, missing, health'
const ROW_COLS = 'id, state, rule, grp, dept, who, title, fix, sort, item_key, mark, ref, what, link, first_seen'

export async function listReports(): Promise<CheckReport[]> {
  const { data, error } = await supabase.from('rks_check_reports').select(REPORT_COLS).eq('kind', 'weekly').order('for_day', { ascending: false }).limit(200)
  if (error) throw new Error(error.message)
  return (data as CheckReport[] | null) ?? []
}
export async function reportRows(id: string): Promise<CheckRow[]> {
  const { data, error } = await supabase.from('rks_check_rows').select(ROW_COLS).eq('report_id', id).order('sort').limit(2000)
  if (error) throw new Error(error.message)
  return (data as CheckRow[] | null) ?? []
}
export async function listFine(): Promise<FineRow[]> {
  const { data, error } = await supabase.from('rks_check_fine').select('id, title, ref, what, said_at').is('undone_at', null).order('said_at', { ascending: false }).limit(500)
  if (error) throw new Error(error.message)
  return (data as FineRow[] | null) ?? []
}

/** Is the signed-in person the one the report is made for? null while it is being asked. */
export function useWeeklyReader(): boolean | null {
  const me = useAuthStore((s) => s.session?.user.id ?? null)
  const preview = useAuthStore((s) => !!s.previewAs || !!s.viewAsRole)
  const kind = useCompanyKind(), has = kind === 'rks' || kind === 'kinetic'
  const [is, setIs] = useState<boolean | null>(null)
  useEffect(() => {
    setIs(null)
    if (!me || !has) { setIs(false); return }
    let live = true
    let again: number | undefined
    // a read that failed (no signal) is asked again, and is never taken for a no
    const ask = () => void supabase.from('rks_check_settings').select('recipient').limit(1).then(({ data, error }) => {
      if (!live) return
      if (error) again = window.setTimeout(ask, 5000)
      else setIs(((data as { recipient: string }[] | null) ?? []).some((r) => r.recipient === me))
    })
    ask()
    return () => { live = false; window.clearTimeout(again) }
  }, [me, kind, has])
  return preview ? false : is
}

const openKind = (): CompanyKind => { const s = useAuthStore.getState(); return companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)) }
const fileName = (day: string) => `${COMPANY_SHORT[openKind()]} weekly check ${day}.pdf`
/** Which company a to-do of the ERP belongs to: Kinetic's says so in its title, RKS's has no name in it. */
export const todoKind = (title: string): CompanyKind => (/^kinetic\b/i.test(title) ? 'kinetic' : 'rks')
async function buildPdf(rep: CheckReport, rows: CheckRow[]): Promise<Blob> {
  const [{ pdf }, { createElement }, { WeeklyCheckDocument }, { loadInvoiceFonts }, { loadCompany }] = await Promise.all([
    import('@react-pdf/renderer'), import('react'), import('./pdf/templates/WeeklyCheckDocument'), import('./pdf/templates/InvoiceDocument'), import('./ffDocs'),
  ])
  const [f, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
  return pdf(createElement(WeeklyCheckDocument, { rep, rows, f, logo: co.logoUrl, ...(openKind() === 'kinetic' ? { short: COMPANY_SHORT.kinetic, author: co.block.legalName } : {}) }) as never).toBlob()
}
export async function downloadWeekly(rep: CheckReport, rows: CheckRow[]): Promise<void> {
  const href = URL.createObjectURL(await buildPdf(rep, rows))
  const a = document.createElement('a')
  a.href = href; a.download = fileName(rep.for_day)
  document.body.appendChild(a); a.click(); a.remove()
  window.setTimeout(() => URL.revokeObjectURL(href), 60000)
}
/** From the to-do item. The tab opens in the tap itself: phone browsers block one opened later. */
export async function openWeeklyPdf(id: string): Promise<void> {
  const tab = window.open('', '_blank')
  try {
    const { data, error } = await supabase.from('rks_check_reports').select(REPORT_COLS).eq('id', id).maybeSingle()
    if (error || !data) throw new Error('The report could not be opened. Please try again.')
    const rep = data as CheckReport
    if (rep.status === 'failed') throw new Error('This week\'s report could not be made.')
    const href = URL.createObjectURL(await buildPdf(rep, await reportRows(id)))
    if (tab) tab.location.href = href; else window.open(href, '_blank')
  } catch (e) { tab?.close(); throw e }
}

/** "To put right": the same rules, asked now, for the Kinetic admins the report is not made for (3626). A corrected value is gone the next time it is opened. */
export interface PutRightRow { rule: string; item_key: string; grp: 'correct' | 'missing'; dept: string; who: string; title: string; fix: string; sort: number; ref: string | null; what: string; link: string | null }
export async function listPutRight(): Promise<CheckRow[]> {
  const { data, error } = await supabase.rpc('to_put_right')
  if (error) throw new Error(error.message)
  // this list has no "This is fine" button, so the words about it are left out
  return ((data as PutRightRow[] | null) ?? []).map((r) => ({ ...r, fix: r.fix.replace(/\s*[^.]*This is fine\.?/, ''), id: r.item_key, state: 'open', mark: '', first_seen: '' }))
}
/** May this person open "To put right"? Admins at Kinetic; the reader has the same lines in the report. The caller hands in what useWeeklyReader said, so that both answers come from one read. */
export function useMayPutRight(reader: boolean | null): boolean {
  const kind = useCompanyKind()
  const admin = useAdminNow(), preview = useAuthStore((s) => !!s.previewAs || !!s.viewAsRole)
  return kind === 'kinetic' && admin && !preview && reader === false
}
