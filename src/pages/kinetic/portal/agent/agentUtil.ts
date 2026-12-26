import { useCallback, useEffect, useState } from 'react'
import { applyPortalTab } from '../../../../lib/portalHost'
import { hostCompanyKind } from '../../../../lib/hostCompany'
import { say } from './agentApi'

/** What the agent pages share: the tab title, reading a list, dates and amounts. */
export function useTab(page: string) {
  useEffect(() => { applyPortalTab(hostCompanyKind() ?? 'kinetic', 'agent', page) }, [page])
}

/** Reads one list. `rows` is null while it loads; an error leaves an empty list and says why. `load` must not change between draws. */
export function useList<T>(load: (() => Promise<T[]>) | null): { rows: T[] | null; err: string; reload: () => void } {
  const [rows, setRows] = useState<T[] | null>(null)
  const [err, setErr] = useState('')
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!load) return setRows([])
    let live = true
    load().then((r) => { if (live) { setRows(r); setErr('') } }).catch((e: unknown) => { if (live) { setRows((old) => old ?? []); setErr(say(e, 'Could not load this page.')) } })
    return () => { live = false }
  }, [load, n])
  return { rows, err, reload: useCallback(() => setN((x) => x + 1), []) }
}

/** 17 Dec 2026 */
export function day(iso: string | null | undefined): string {
  if (!iso) return '-'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
/** 17 Dec 2026, 14:30 on the reader's own clock: the time they typed. */
export function dayTime(iso: string | null | undefined): string {
  const d = new Date(iso ?? '')
  return Number.isNaN(d.getTime()) ? '-' : `${day(iso)}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}
/** The reader's own calendar day, YYYY-MM-DD. */
export const localDay = (d = new Date()): string => d.toLocaleDateString('en-CA')
export const amountText = (n: number, currency: string | null): string => `${currency ?? ''} ${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`.trim()

export const bookingPath = (ref: string): string => `/agent/bookings/${encodeURIComponent(ref)}`
/** A form box. */
export const BOX = 'mt-1 block w-full ops-input'
