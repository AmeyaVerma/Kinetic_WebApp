import { useCallback, useEffect, useState } from 'react'
import { useAuthStore } from '../store/useAuthStore'
import { supabase } from './supabaseClient'

/** kr/109: everything still open in Zoho, or here and not in Zoho (SQL 4060). Each person gets only the parts their Finance rights allow. */
export type ZohoPart = 'inv_open' | 'bill_open' | 'inv_missing' | 'bill_missing' | 'bank'
export interface NotClosed {
  part: ZohoPart; doc_id: string; number: string; doc_kind: string; party: string; doc_date: string | null; due_date: string | null; days_open: number
  currency: string; total: number; open_amount: number; open_inr: number; ref: string | null; freight: boolean; note: string; can_mark: boolean
}
export const PARTS: { key: ZohoPart; label: string }[] = [
  { key: 'inv_open', label: 'Invoices open in Zoho' }, { key: 'bill_open', label: 'Bills open in Zoho' }, { key: 'inv_missing', label: 'Invoices not in Zoho' },
  { key: 'bill_missing', label: 'Bills not in Zoho' }, { key: 'bank', label: 'Bank lines not matched' },
]
/** What each part asks for, above its list. */
export const PART_HELP: Record<ZohoPart | 'all', string> = {
  all: 'Oldest first. A line leaves by itself once it is settled in Zoho.',
  inv_open: 'Enter the customer payment in Zoho where it is paid here; the others are still to be collected.',
  bill_open: 'Enter the payment to the vendor in Zoho, and link the bill to its booking where that is missing.',
  inv_missing: 'Issued here, but not booked in Zoho.',
  bill_missing: 'No purchase bill in Zoho yet.',
  bank: 'Money in or out that nobody has matched to an invoice, bill or expense.',
}
const n = (v: unknown) => Number(v ?? 0) || 0
const toRow = (r: Record<string, unknown>): NotClosed => ({ ...(r as unknown as NotClosed), days_open: n(r.days_open), total: n(r.total), open_amount: n(r.open_amount), open_inr: n(r.open_inr) })

export interface PartSum { key: ZohoPart; label: string; count: number; inr: number }
/** Count and rupees per part, only parts with something in them. A credit note takes away from the sum. A booking without a bill has no amount. */
export const partSums = (rows: NotClosed[]): PartSum[] => PARTS.map((p) => { const x = rows.filter((r) => r.part === p.key); return { ...p, count: x.length, inr: x.reduce((s, r) => s + r.open_inr, 0) } }).filter((p) => p.count)
export function pickRows(rows: NotClosed[], part: ZohoPart | 'all', q: string): NotClosed[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter((r) => (part === 'all' || r.part === part) && words.every((w) => `${r.number} ${r.party} ${r.ref ?? ''} ${r.doc_kind} ${r.note} ${r.open_amount}`.toLowerCase().includes(w)))
    .sort((a, b) => b.days_open - a.days_open || a.number.localeCompare(b.number))
}

/** undefined while reading, null when this person may not see it or it could not be read. */
export function useZohoNotClosed(on = true) {
  const company = useAuthStore((s) => s.activeCompanyId)
  const [rows, setRows] = useState<NotClosed[] | null | undefined>(undefined), [turn, setTurn] = useState(0), [error, setError] = useState('')
  useEffect(() => {
    if (!on) return
    let live = true
    void (async () => {
      const out: NotClosed[] = []
      for (let i = 0; i < 20; i++) {
        const { data, error: e } = await supabase.rpc('zoho_not_closed').range(i * 1000, i * 1000 + 999)
        if (!live) return
        if (e) { setRows(null); setError(e.code === '42501' || e.code === 'PGRST202' ? '' : 'The Zoho list could not be read.'); return }
        const page = (data as Record<string, unknown>[] | null) ?? []
        out.push(...page.map(toRow))
        if (page.length < 1000) break
      }
      setRows(out); setError('')
    })()
    return () => { live = false }
  }, [company, turn, on])
  return { rows, error, again: useCallback(() => setTurn((t) => t + 1), []) }
}
export async function markEntered(r: NotClosed, zohoNo: string): Promise<string | null> {
  const { error } = await supabase.rpc('zoho_mark_entered', { p_part: r.part, p_doc: r.doc_id, p_zoho_no: zohoNo })
  return error?.message ?? null
}
