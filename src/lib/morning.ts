/**
 * The morning summary of RKS (M1, SQL 3440 and 3441) and of Kinetic (3629). The database makes it Monday to Saturday just before 8:00 AM, since 4015 one for each person who gets it, with that person's
 * departments; the old warning triangle's list is part of it. Everybody reads only their own: for anyone else every read comes back empty and Refresh is refused by the database.
 */
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { supabase } from './supabaseClient'
import { istDay } from './dates'
import { useAuthStore } from '../store/useAuthStore'
import { useCompanyKind } from './company'

export const MORNING_PATH = '/morning'

export interface MorningReport { id: string; for_day: string; made_at: string; checked_at: string | null; opened_at: string | null; status: 'done' | 'failed'; health: string | null }
export interface MorningRow {
  id: string; state: 'open' | 'fixed' | 'fine'; rule: string; dept: string; who: string; sort: number; item_key: string
  ref: string | null; what: string; note: string | null; tag: string | null; tone: 'red' | 'amber' | 'blue' | 'green' | 'grey' | null; is_today: boolean; link: string | null
  first_seen: string; done_at: string | null; done_before: boolean
}
export interface MorningFine { id: string; item_key: string; title: string; ref: string | null; what: string; said_at: string }

/** The departments in the order a phone shows them, with the column each takes on a computer. */
export const DEPTS = [
  { name: 'Containers', who: 'Dhananjay', col: 0 }, { name: 'Documents and delivery orders', who: 'Chitra', col: 1 }, { name: 'Sailing and arriving', who: 'Dhananjay', col: 0 },
  { name: 'Accounts', who: 'Sudarshan', col: 1 }, { name: 'Rates and approvals', who: 'You', col: 0 },
] as const

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The departments of the signed-in person's summary, [] when there is none, null while it is being asked. */
export function useMorningDepts(): string[] | null {
  const me = useAuthStore((s) => s.session?.user.id ?? null), company = useAuthStore((s) => s.activeCompanyId)
  const preview = useAuthStore((s) => !!s.previewAs || !!s.viewAsRole)
  const kind = useCompanyKind(), has = kind === 'rks' || kind === 'kinetic'
  const [got, setGot] = useState<{ key: string; depts: string[] } | null>(null)
  const key = `${me}:${company}`
  useEffect(() => {
    if (!me || !has) return
    let live = true
    let again: number | undefined
    // a read that failed (no signal) is asked again, and is never taken for a no
    const ask = () => void supabase.rpc('rks_morning_mine').then(({ data, error }) => {
      if (!live) return
      if (error) again = window.setTimeout(ask, 5000)
      else setGot({ key, depts: (data as string[] | null) ?? [] })
    })
    ask()
    return () => { live = false; window.clearTimeout(again) }
  }, [me, has, key])
  if (preview || !has || !me) return NONE
  return got?.key === key ? got.depts : null
}
const NONE: string[] = []

/** The list is checked again by itself when it is opened and the last check is half an hour old. */
export const isOld = (rep: Pick<MorningReport, 'made_at' | 'checked_at' | 'status'>, now = Date.now()) => rep.status === 'done' && now - Date.parse(rep.checked_at ?? rep.made_at) > 1800000

/** "25 Dec" */
export const shortDay = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`
export const weekday = (iso: string) => DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]
/** "7:58 AM", in India */
export function clock(at: string): string {
  const [h, m] = new Date(at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':')
  return `${Number(h) % 12 || 12}:${m} ${Number(h) < 12 ? 'AM' : 'PM'}`
}
const things = (n: number) => `${n} thing${n === 1 ? '' : 's'}`

/** The line under the button: "25 Dec, 7:58 AM · 30 things, 3 for today". An older one says its weekday first. */
export function stateLine(rep: Pick<MorningReport, 'for_day' | 'made_at' | 'checked_at' | 'status'> | null, n: number, forToday: number, today = istDay(new Date())): string {
  if (!rep) return 'The first one comes at 8:00 AM'
  const when = `${rep.for_day === today ? '' : `${weekday(rep.for_day)}, `}${shortDay(rep.for_day)}`
  if (rep.status === 'failed') return `${when} · could not be made. Open it to try again`
  return `${when}, ${clock(rep.checked_at ?? rep.made_at)} · ${n === 0 ? 'nothing urgent' : `${things(n)}${forToday ? `, ${forToday} for today` : ''}`}`
}

/** "2nd day" from the second day a line stands there; empty on the first. */
export function dayText(firstSeen: string, forDay: string): string {
  const n = Math.round((Date.parse(forDay) - Date.parse(firstSeen)) / 86400000) + 1
  if (!(n > 1)) return ''
  const end = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${end} day`
}

/** Most urgent first: the database's order, then the older line, then the number. */
export const byUrgency = (a: MorningRow, b: MorningRow) => a.sort - b.sort || a.first_seen.localeCompare(b.first_seen) || (a.ref ?? '').localeCompare(b.ref ?? '')

/** What a Refresh found. A line also leaves when its date moved, so it says "done or changed". */
export function refreshText(before: Set<string>, live: Set<string>): string {
  const gone = [...before].filter((k) => !live.has(k)).length, fresh = [...live].filter((k) => !before.has(k)).length
  return gone + fresh === 0 ? 'Checked again. Nothing has changed.' : `Checked again. ${[gone ? `${gone} done or changed` : '', fresh ? `${fresh} new` : ''].filter(Boolean).join(', ')}.`
}

/** Why the page does not show today's yet. Empty when it does. */
export function notToday(forDay: string, now = new Date()): string {
  const today = istDay(now)
  if (forDay >= today) return ''
  const hour = Number(now.toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).slice(0, 2))
  const next = weekday(today) === 'Sunday' ? 'There is none on a Sunday.' : hour < 8 ? 'Today\'s comes at 8:00 AM.' : 'Today\'s was not made.'
  return `This is the summary of ${weekday(forDay)}, ${shortDay(forDay)}. ${next} Press Refresh to check now.`
}

const REPORT = 'id, for_day, made_at, checked_at, opened_at, status, health'
const ROW = 'id, state, rule, dept, who, sort, item_key, ref, what, note, tag, tone, is_today, link, first_seen, done_at, done_before'
/** Facts the weekly check states too share its key, so the "This is fine" list is read by these names. */
export const MINE = /^(mk?_|kl_(free_days|ask|no_invoice|detention|soa):|free_days:|arrival_dates:|bank_not_tied:|tax_invoice_due:|proforma_not_sent:|sales_invoice:)/

interface MorningState { report: MorningReport | null; rows: MorningRow[]; status: 'idle' | 'ready' | 'error'; load: () => Promise<void>; opened: () => void }
/** One copy for the to-do button and the page, so both change together. */
export const useMorning = create<MorningState>((set, get) => ({
  report: null, rows: [], status: 'idle',
  load: async () => {
    const r = await supabase.from('rks_check_reports').select(REPORT).eq('kind', 'morning').order('for_day', { ascending: false }).limit(1).maybeSingle()
    if (r.error) { set({ status: 'error' }); return }
    const report = r.data as MorningReport | null
    if (!report) { set({ report: null, rows: [], status: 'ready' }); return }
    const w = await supabase.from('rks_check_rows').select(ROW).eq('report_id', report.id).order('sort').limit(1000)
    if (w.error) { set({ status: 'error' }); return }
    set({ report, rows: ((w.data as MorningRow[] | null) ?? []).sort(byUrgency), status: 'ready' })
  },
  opened: () => {
    const rep = get().report
    if (!rep || rep.opened_at) return
    set({ report: { ...rep, opened_at: new Date().toISOString() } })
    supabase.rpc('rks_morning_opened', { p_report: rep.id }).then(() => undefined, () => undefined) // it is sent only once it is waited for
  },
}))

let shownFor: string | null = null
/** Reads the summary, and again whenever the person comes back to the app: a phone keeps yesterday's page open overnight. */
export function useMorningFresh(on: boolean): void {
  const load = useMorning((s) => s.load)
  const company = useAuthStore((s) => s.activeCompanyId)
  useEffect(() => {
    if (!on) return
    if (shownFor !== company) { shownFor = company; useMorning.setState({ report: null, rows: [], status: 'idle' }) } // never one company's summary under the other's name
    void load()
    const again = () => { if (document.visibilityState === 'visible') void load() }
    const t = window.setInterval(again, 300000)
    document.addEventListener('visibilitychange', again)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', again) }
  }, [on, load, company])
}

export async function listMorningFine(): Promise<MorningFine[]> {
  const { data, error } = await supabase.from('rks_check_fine').select('id, item_key, title, ref, what, said_at').is('undone_at', null).order('said_at', { ascending: false }).limit(500)
  if (error) throw new Error(error.message)
  return ((data as MorningFine[] | null) ?? []).filter((f) => MINE.test(f.item_key))
}
