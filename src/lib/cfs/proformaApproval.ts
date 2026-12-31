import { playMoment } from '../moments'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAccess } from '../access'
import type { ApprovalBase, ApprovalPerson } from '../invoiceApprovalStates'
import type { Change } from '../invoiceChanges'
import { useCfsTenant } from './core'

/**
 * Fedrex invoice approval (Siddharth, 29 Dec 2026: "same as rks in fedrex as well, itll go to capt. khurana and sandesh for approval, either one can approve", SQL 3916).
 * A proforma is sent to both; the first yes or no counts. The block and the record are kept by the database; this file only reads and asks.
 */
export const FX_APPROVALS = '/cfs/invoice-approvals'

export interface SaidLine { name: string | null; sac: string | null; uom: string | null; qty: number; rate: number; gst: number; amount: number }
export interface SaidBox { no: string; [k: string]: string | number | null }
export type Said = { lines: SaidLine[]; boxes: SaidBox[]; total: number } & { [k: string]: unknown }
export interface FxRequest extends ApprovalBase {
  invoice_id: string; cfs: string; total: number; people: ApprovalPerson[]
  may_take_back: boolean; /** customs counts or dates changed after the draft was made */ old_dates: boolean; issued: boolean
  said: Said; before: { said: Said; at: string } | null
}
export type FxStatus = 'Waiting' | 'Approved' | 'Rejected' | 'Changed' | 'Withdrawn' | null
export interface FxStates { approver: boolean; rows: { invoice_id: string; cfs: string | null; status: FxStatus }[] }

const CHANGED = 'fx-proforma-approvals'
const changed = () => window.dispatchEvent(new Event(CHANGED))
const ask = async (fn: string, args: Record<string, unknown>) => { const { data, error } = await supabase.rpc(fn, args); if (!error) changed(); return { data, error: error?.message ?? null } }

export const sendProforma = (id: string, note: string) => ask('cfs_proforma_send', { p_id: id, p_note: note.trim() || null }).then((r) => { if (!r.error) playMoment('sent', 'Sent for approval', 'Proforma'); return r.error })
export const takeBackProforma = (id: string) => ask('cfs_proforma_take_back', { p_approval: id }).then((r) => r.error)
export const decideProforma = (r: FxRequest, ok: boolean, comment: string) => ask('cfs_proforma_decide', { p_approval: r.id, p_ok: ok, p_comment: comment.trim() || null, p_seen: r.seen })
  .then((x) => ({ error: x.error, done: x.data as { result: 'approved' | 'rejected' | 'closed'; message?: string } | null }))

export async function proformaRequests(invoice: string | null = null): Promise<{ rows: FxRequest[]; error: string | null }> {
  const { data, error } = await supabase.rpc('cfs_proforma_approvals', { p_invoice: invoice })
  return { rows: Array.isArray(data) ? (data as FxRequest[]) : [], error: error?.message ?? null }
}

/** The last request of one proforma. `undefined` while it is being read. */
export function useProformaRequest(invoice: string | undefined, stamp: unknown) {
  const [r, setR] = useState<FxRequest | null | undefined>(undefined)
  const load = useCallback(async () => { if (invoice) setR((await proformaRequests(invoice)).rows[0] ?? null) }, [invoice])
  useEffect(() => { void load() }, [load, stamp])
  return r
}

const NONE: FxStates = { approver: false, rows: [] }
/** Where each proforma that is not approved yet stands, and whether the signed-in person decides. For the bell, Home, the menu and the invoice list. */
export function useProformaStates(again: unknown = 0): FxStates {
  const tenant = useCfsTenant(); const a = useAccess(); const see = a.loaded && a.can('cfs.invoices.view')
  const [s, setS] = useState<FxStates>(NONE)
  useEffect(() => {
    if (!tenant || !see) { setS(NONE); return }
    let live = true
    const read = () => { void supabase.rpc('cfs_proforma_states').then(({ data, error }) => { if (live) setS(error || !data ? NONE : (data as FxStates)) }) }
    read(); window.addEventListener(CHANGED, read)
    return () => { live = false; window.removeEventListener(CHANGED, read) }
  }, [tenant, see, again])
  return s
}

/** "Capt. Khurana" for a captain, else the name as it is. */
export const callName = (n: string) => { const w = n.trim().split(/\s+/); return /^capt\.?$/i.test(w[0]) && w.length > 1 ? `Capt. ${w[w.length - 1]}` : n.trim() }
export const waitsFor = (r: Pick<FxRequest, 'people'>) => r.people.map((p) => callName(p.name)).join(' or ') || 'an approver'
export const decider = (r: Pick<FxRequest, 'people'>) => r.people.find((p) => p.decision)
/** Came back to the person who sent it, and not sent again since. */
export const cameBack = (r: FxRequest) => !r.issued && (r.status === 'Rejected' || r.status === 'Changed')
export function standing(r: FxRequest): string {
  if (r.status === 'Waiting') return r.for_me ? 'Waiting for you' : `Waiting for ${waitsFor(r)}`
  if (r.status === 'Changed') return 'Changed after it was sent'
  if (r.status === 'Withdrawn') return 'Taken back'
  return `${r.status} by ${callName(decider(r)?.name ?? 'an approver')}`
}

const text = (v: unknown) => String(v ?? '').trim()
const fig = (v: unknown) => Number(v ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })
const day = (v: unknown) => text(v).replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$3/$2/$1')
const TAX: Record<string, string> = { intra: 'CGST + SGST', inter: 'IGST', none: 'No GST' }
const HEAD: [string, string][] = [['no', 'Proforma number'], ['party', 'Bill to'], ['gstin', 'GSTIN'], ['address', 'Address'], ['pan', 'PAN'], ['date', 'Proforma date'], ['due', 'Due date'], ['delivery', 'Expected delivery date'], ['pos', 'Place of supply'], ['tax', 'GST'], ['rcm', 'Reverse charge'],
  ['pay', 'Payment mode'], ['remarks', 'Remarks'], ['irn', 'IRN'], ['cha', 'CHA'], ['consignee', 'Consignee'], ['bl', 'BL number'], ['igm', 'IGM number'], ['igm_date', 'IGM date'], ['item', 'Item number'], ['boe', 'BOE number'], ['boe_date', 'BOE date'], ['vessel', 'Vessel'], ['line', 'Line'], ['goods', 'Goods']]
const BOX: [string, string][] = [['size', 'size'], ['cargo', 'cargo'], ['scan', 'scan'], ['examine', 'examination'], ['weight', 'weight'], ['in', 'gate in'], ['from', 'storage from'], ['to', 'storage to'], ['days', 'days'], ['storage', 'storage']]

/** What is different from the round before, old and new, in short lines. */
export function proformaChanges(was: Said, now: Said): Change[] {
  const out: Change[] = []
  const put = (what: string, a: unknown, b: unknown) => { const x = text(a), y = text(b); if (x !== y) out.push({ what, was: x || null, now: y || null }) }
  for (const [k, label] of HEAD) put(label, k === 'tax' ? TAX[text(was[k])] : day(was[k]), k === 'tax' ? TAX[text(now[k])] : day(now[k]))
  const left = [...now.lines]
  for (const a of was.lines) {
    const n = text(a.name); const i = left.findIndex((b) => text(b.name).toUpperCase() === n.toUpperCase())
    if (i < 0) { out.push({ what: n, was: `${fig(a.qty)} × ₹ ${fig(a.rate)}`, now: null }); continue }
    const [b] = left.splice(i, 1)
    put(`${n}, quantity`, fig(a.qty), fig(b.qty)); put(`${n}, rate`, `₹ ${fig(a.rate)}`, `₹ ${fig(b.rate)}`); put(`${n}, GST`, `${fig(a.gst)}%`, `${fig(b.gst)}%`); put(`${n}, SAC`, a.sac, b.sac); put(`${n}, unit`, a.uom, b.uom)
  }
  for (const b of left) out.push({ what: text(b.name), was: null, now: `${fig(b.qty)} × ₹ ${fig(b.rate)}` })
  const boxes = new Map(now.boxes.map((b) => [b.no, b]))
  for (const a of was.boxes) {
    const b = boxes.get(a.no); boxes.delete(a.no)
    if (!b) { out.push({ what: `Container ${a.no}`, was: 'On it', now: null }); continue }
    for (const [k, label] of BOX) put(`${a.no}, ${label}`, day(a[k]), day(b[k]))
  }
  for (const no of boxes.keys()) out.push({ what: `Container ${no}`, was: null, now: 'On it' })
  put('Total', `₹ ${fig(was.total)}`, `₹ ${fig(now.total)}`)
  return out
}
