import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { groupActivity, readable, type ActivityRow } from '../../lib/activity'
import { BkCard, Chip, Skel } from '../rks-booking/ui'
import { fmtDayTime } from '../ui/format'

type Line = Omit<ActivityRow, 'id' | 'ref' | 'link'>
/** The newest change of a booking in a few words, for "Latest update"; null when there is none or this person may not see the history. */
export async function klLatestChange(bookingId: string): Promise<{ text: string; at: string } | null> {
  const { data, error } = await supabase.rpc('kl_booking_history', { p_booking: bookingId, p_limit: 12 })
  const rows = error ? [] : (data as Line[] | null) ?? []
  if (!rows.length) return null
  const same = rows.filter((r) => r.at === rows[0].at), names = [...new Set(same.map((r) => r.what))]
  const text = `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`
  return { text: same.every((r) => r.before && r.after) ? `${text} changed` : text, at: rows[0].at }
}

/**
 * History of an NVOCC booking (C7, SQL 3690): who changed what, when, from what to what, in plain words. The database hands out an allowed list of fields only, so no rate, slot cost or
 * profit reaches a person who is not an Admin, on screen or in the answer.
 */
export function KlBookingHistory({ bookingId, version }: { bookingId: string | undefined; version?: number | string }) {
  const [rows, setRows] = useState<Line[] | null>(null), [err, setErr] = useState(''), [shown, setShown] = useState(30)
  useEffect(() => {
    if (!bookingId) return
    let live = true
    void Promise.resolve(supabase.rpc('kl_booking_history', { p_booking: bookingId })).then(({ data, error }) => { if (!live) return; setErr(error?.message ?? ''); setRows((data as Line[] | null) ?? []) }, () => { if (live) { setErr('The history could not be read just now.'); setRows([]) } })
    return () => { live = false }
  }, [bookingId, version])
  const groups = useMemo(() => groupActivity((rows ?? []).map((r) => ({ ...r, id: null, ref: null, link: null }))), [rows])
  return (
    <BkCard title="History">
      <div className="px-5 pb-4" data-testid="kl-history">
        {!bookingId ? <p className="bk-muted text-[13px]">Save the booking first.</p> : rows === null ? <div className="space-y-2"><Skel h={38} /><Skel h={38} /><Skel h={38} /></div>
          : err ? <p className="bk-danger text-[13px]" role="alert">{err}</p> : !groups.length ? <p className="bk-muted text-[13px]">No changes yet.</p> : (
          <ul className="divide-y divide-line">
            {groups.slice(0, shown).map((g) => (
              <li key={g.id} className="!grid grid-cols-1 gap-x-5 gap-y-1 py-2.5 md:grid-cols-[9.5rem_10rem_minmax(0,1fr)]">
                <p className="bk-muted text-[13px] tabular-nums">{fmtDayTime(g.at)}</p>
                <p className="text-[13px] font-semibold" style={{ color: 'var(--bk-text)' }}>{g.who}</p>
                <div className="min-w-0 text-[13px]" style={{ color: 'var(--bk-text)' }}>
                  <Chip kind="booked">{g.kind}</Chip>
                  {g.lines.map((l, i) => <p key={i} className="mt-0.5 break-words">{l.what}{l.before || l.after ? ': ' : ''}{l.before && <span className="bk-muted">{readable(l.before)}</span>}{l.before && (l.after ? ' → ' : ' → empty')}{l.after && readable(l.after)}</p>)}
                </div>
              </li>
            ))}
          </ul>
        )}
        {groups.length > shown && <button type="button" className="bk-link mt-2 min-h-10 text-[13px] font-semibold" onClick={() => setShown((n) => n + 50)}>Show older changes ({groups.length - shown})</button>}
      </div>
    </BkCard>
  )
}
