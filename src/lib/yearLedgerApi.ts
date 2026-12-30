import { useCallback, useEffect, useState } from 'react'
import { useAuthStore } from '../store/useAuthStore'
import { supabase } from './supabaseClient'
import { checkZoho, readTheirLedger, rowsFromWords, type CheckRow, type OurDoc, type TheirLedger, type TheirLine } from './yearLedger'

/** kr/110: the year-end ledgers in the database (SQL 4061) and the files behind them. */
export type LedgerState = 'todo' | 'asked' | 'received' | 'closed'
export interface YearRow {
  party_id: string; name: string; gstin: string | null; email: string | null; phone: string | null; invoiced: number; received: number; documents: number; state: LedgerState
  asked_at: string | null; asked_how: string | null; asked_by: string | null; asked_times: number; file_path: string | null; file_name: string | null; received_at: string | null; received_by: string | null
  their_closing: number | null; our_closing: number | null; zoho_closing: number | null; differences: number | null; closed_at: string | null; closed_by: string | null; close_note: string | null; skipped: boolean
}
export interface YearList { fy: string; from: string; to: string; starts: string; open: boolean; today: string; may_use: boolean; admin: boolean; zoho: boolean; rows: YearRow[] }
export interface YearOne { docs: OurDoc[]; opening: { amount: number; date: string | null } | null; saved: { file_path: string | null; file_name: string | null; lines: TheirLine[] | null; their_closing: number | null; our_closing: number | null; zoho_closing: number | null; differences: number | null } | null }

const said = (e: { message?: string } | null) => (e ? (e.message ?? '').replace(/^.*?ERROR:\s*/, '') || 'That did not go through.' : null)
export const askedNow = async (ids: string[], how: string) => said((await supabase.rpc('year_ledger_asked', { p_parties: ids, p_how: how })).error)
export const closeYear = async (id: string, note: string, without: boolean) => said((await supabase.rpc('year_ledger_close', { p_party: id, p_note: note, p_without: without })).error)
export const reopenYear = async (id: string) => said((await supabase.rpc('year_ledger_reopen', { p_party: id })).error)
export async function saveLedger(id: string, x: { path: string; name: string; lines: TheirLine[]; theirs: number; flipped: boolean; ours: number; zoho: number | null; differences: number }) {
  return said((await supabase.rpc('year_ledger_save', { p_party: id, p_path: x.path, p_name: x.name, p_lines: x.lines, p_their: x.theirs, p_flipped: x.flipped, p_ours: x.ours, p_zoho: x.zoho, p_differences: x.differences })).error)
}
export async function readOne(id: string): Promise<YearOne> { const { data, error } = await supabase.rpc('year_ledger_one', { p_party: id }); if (error) throw new Error(said(error) ?? ''); return data as YearOne }

/** The list: undefined while reading, null when it is not for this person (or, for the pop-up, not the time of the year). */
export function useYearList(on: boolean, ifOpen: boolean) {
  const company = useAuthStore((s) => s.activeCompanyId), user = useAuthStore((s) => s.session?.user.id)
  const [list, setList] = useState<YearList | null | undefined>(undefined), [turn, setTurn] = useState(0)
  useEffect(() => { setList(undefined) }, [company, user])
  useEffect(() => {
    if (!on || !company || !user) return
    let gone = false
    void Promise.resolve(supabase.rpc('year_ledger_list', { p_if_open: ifOpen })).then(({ data, error }) => { if (!gone) setList(error ? null : (data as YearList | null)) }, () => { if (!gone) setList(null) })
    return () => { gone = true }
  }, [on, ifOpen, company, user, turn])
  return { list, again: useCallback(() => setTurn((t) => t + 1), []) }
}

/** What stands in their file. Throws in plain words when it cannot be read as a table; the file is kept all the same and the closing balance is typed. */
export async function readLedgerFile(file: File): Promise<TheirLedger> {
  if (/\.pdf$/i.test(file.name) || file.type.includes('pdf')) {
    const { pdfWords } = await import('./blReader')
    const w = await pdfWords(await file.arrayBuffer())
    if (!w.length) throw new Error('This PDF is a scan, so its lines cannot be read.')
    return readTheirLedger(rowsFromWords(w))
  }
  if (/^image\//.test(file.type)) throw new Error('This is a picture, so its lines cannot be read.')
  const { readTable } = await import('./cfs/readTable')
  return readTheirLedger(await readTable(file))
}
export async function uploadLedger(company: string, fy: string, party: string, file: File): Promise<{ path: string } | { error: string }> {
  const ext = (file.name.match(/\.(pdf|jpe?g|png|xlsx|xls|csv)$/i)?.[1] ?? '').toLowerCase()
  if (!ext) return { error: 'Upload Excel, CSV, PDF, JPG or PNG.' }
  const path = `${company}/${fy}/${party}/${Date.now()}.${ext}`
  const { error } = await supabase.storage.from('year-ledgers').upload(path, file)
  return error ? { error: error.message } : { path }
}
export const ledgerFileUrl = async (path: string) => (await supabase.storage.from('year-ledgers').createSignedUrl(path, 300)).data?.signedUrl ?? null

/** The same year in Zoho Books, read live: its closing balance and what is different from here. */
export async function zohoYear(party: string, one: YearOne, from: string, to: string): Promise<{ closing: number; differences: number; rows: CheckRow[] } | { error: string }> {
  const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'ledger', party_id: party } })
  let why = (data as { error?: string } | null)?.error ?? ''
  if (error && !why) { try { why = ((await (error as { context?: Response }).context?.json()) as { error?: string })?.error ?? '' } catch { /* the plain words below */ } }
  if (error || why) return { error: why || 'Zoho could not be read just now.' }
  const c = checkZoho(one.docs, one.opening, (data as { docs?: OurDoc[] }).docs ?? [], from, to)
  return { closing: c.theirs.closing, differences: c.differences, rows: c.rows }
}
