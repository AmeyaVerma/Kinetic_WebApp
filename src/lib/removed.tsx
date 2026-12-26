import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { supabase } from './supabaseClient'
import { featureOn } from './features'
import { fmtDateTime } from './dates'
import { Modal } from '../components/ui/Modal'
import { Button } from '../components/ui/Button'

/**
 * Removed with a reason instead of deleted (C8, SQL 3692), RKS and Kinetic by the switch hide_records: rate lines, containers, SOA extras, slot rates and NVOCC charge lines. The database takes the
 * whole row out and keeps it; "Removed (n)" lists what was taken out, with who, when, why and Put back. Fedrex deletes as before.
 */
export type RemovedKind = 'rate_line' | 'container' | 'soa_extra' | 'slot_rate' | 'charge'
export const hidingOn = () => featureOn('hide_records')
const MIN = 10

function ReasonBox({ what, onDone }: { what: string; onDone: (reason: string | null) => void }) {
  const [v, setV] = useState(''), box = useRef<HTMLTextAreaElement>(null), left = MIN - v.trim().length
  useEffect(() => { box.current?.focus() }, [])
  return (
    <Modal open onClose={() => onDone(null)} title={`Remove ${what}?`} subtitle="It leaves every list and total, and stays under Removed."
      footer={<div className="flex w-full justify-end gap-2"><Button variant="secondary" onClick={() => onDone(null)}>Cancel</Button><Button disabled={left > 0} onClick={() => onDone(v.trim())} data-testid="remove-ok">Remove</Button></div>}>
      <label className="block text-[13px] font-medium text-text" htmlFor="remove-why">Why is it removed? *</label>
      <textarea id="remove-why" ref={box} rows={3} maxLength={500} value={v} onChange={(e) => setV(e.target.value)} aria-describedby="remove-hint" className="mt-1 w-full rounded-btn border border-border bg-surface px-3 py-2 text-[14px] text-text" />
      <p id="remove-hint" className="mt-1 text-[12px] text-text-muted">{left > 0 ? `At least ${MIN} letters.` : 'This is kept with your name and the time.'}</p>
    </Modal>
  )
}

/** Asks why something is removed; null when the person cancels. */
export function askWhy(what: string): Promise<string | null> {
  return new Promise((res) => {
    const host = document.body.appendChild(document.createElement('div')), root = createRoot(host)
    root.render(<ReasonBox what={what} onDone={(r) => { setTimeout(() => { root.unmount(); host.remove() }, 0); res(r) }} />)
  })
}
/** Takes one record out with a reason; the error in words, or null. */
export async function hideRecord(kind: RemovedKind, id: string, reason: string): Promise<string | null> {
  const { error } = await supabase.rpc('hide_record', { p_kind: kind, p_id: id, p_reason: reason })
  return error?.message ?? null
}

interface Row { id: string; kind: string; name: string | null; amount: string | null; removed_by: string; removed_at: string; reason: string; can_put_back: boolean }
/** "Removed (n)": nothing shows when nothing was removed, or this person may not see it. */
export function RemovedFold({ kinds, parent, version, onBack }: { kinds: RemovedKind[]; parent?: string | null; version?: unknown; onBack: () => void }) {
  const [rows, setRows] = useState<Row[]>([]), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), key = kinds.join(), on = hidingOn()
  const load = useCallback(async () => {
    if (!on || parent === undefined) { setRows([]); return }
    const { data, error } = await supabase.rpc('removed_records_list', { p_kinds: key.split(','), p_parent: parent }); setRows(error ? [] : (data as Row[] | null) ?? [])
  }, [on, key, parent])
  useEffect(() => { void load() }, [load, version])
  if (!rows.length) return null
  const back = async (id: string) => {
    setBusy(true)
    const { error } = await supabase.rpc('put_back_record', { p_id: id })
    setBusy(false); setMsg(error?.message ?? '')
    if (!error) { await load(); onBack() }
  }
  return (
    <details className="border-t border-line" data-testid="removed-fold">
      <summary className="min-h-6 cursor-pointer px-4 py-2.5 text-[13px] font-medium text-heading">Removed ({rows.length})</summary>
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-[13px]">
            <span className="min-w-0 flex-1 basis-52"><span className="block break-words font-medium text-heading">{r.name || 'No name'}{r.amount && <span className="ml-2 font-normal tabular-nums">{r.amount}</span>}</span>
              <span className="block text-[12px] text-muted">{r.removed_by}, {fmtDateTime(r.removed_at)}: {r.reason}</span></span>
            {r.can_put_back && <Button size="sm" className="max-sm:min-h-10" variant="secondary" disabled={busy} aria-label={`Put back ${r.name ?? ''}`} onClick={() => void back(r.id)}>Put back</Button>}
          </li>
        ))}
      </ul>
      {msg && <p className="px-4 pb-2.5 text-[12px] text-er" role="alert">{msg}</p>}
    </details>
  )
}
