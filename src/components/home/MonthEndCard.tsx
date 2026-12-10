import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ClipboardCheck } from 'lucide-react'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'

type Row = { item: string; n: number; link: string }

/** A4: month-end checklist (counts worked out live by rks_month_end) and the Monday digest (queued only; sending is off). */
export function MonthEndCard() {
  const nav = useNavigate()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => { void Promise.resolve(supabase.rpc('rks_month_end')).then(({ data }) => setRows(Array.isArray(data) ? (data as Row[]) : []), () => setRows([])) }, [])
  useEffect(() => { load() }, [load])
  const digest = async () => {
    setMsg(null)
    const { data, error } = await supabase.rpc('rks_queue_monday_digest')
    setMsg(error ? error.message : data === 0 ? 'This week\u2019s digest is already queued.' : `Digest queued for ${data} Admin${data === 1 ? '' : 's'}. Sending is switched off, so it waits.`)
  }
  const open = (rows ?? []).filter((r) => r.n > 0).length
  return (
    <Card className="p-4 sm:col-span-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-mut"><ClipboardCheck size={13} /> Month-end checklist</div>
        <button type="button" onClick={() => void digest()} className="rounded-btn border border-line px-2.5 py-1 text-[12px] font-medium text-link hover:bg-surface-2">Queue Monday digest</button>
      </div>
      <p className="mt-1 text-[12px] text-mut">{rows == null ? 'Loading' : open === 0 ? 'All clear.' : `${open} item${open === 1 ? '' : 's'} need a look.`}</p>
      <ul className="mt-2 space-y-1">
        {(rows ?? []).map((r) => (
          <li key={r.item}><button type="button" onClick={() => nav(r.link)} className="flex w-full items-center justify-between rounded-btn px-2 py-1 text-left text-[13px] hover:bg-surface-2"><span>{r.item}</span><span className={r.n > 0 ? 'font-bold text-er' : 'text-mut'}>{r.n}</span></button></li>
        ))}
      </ul>
      {msg && <p className="mt-2 text-[12px] text-body">{msg}</p>}
    </Card>
  )
}
