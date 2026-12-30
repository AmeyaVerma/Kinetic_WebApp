import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'

export interface BookingDraft { id: string; title: string; step: number; payload: Record<string, unknown>; created_by_name: string | null; updated_at: string }

export const loadDraft = async (id: string): Promise<BookingDraft | null> =>
  ((await supabase.from('rks_booking_drafts').select('id, title, step, payload, created_by_name, updated_at').eq('id', id).maybeSingle()).data as BookingDraft | null) ?? null

/**
 * A20: a New booking saved as a draft shows here as "Not yet confirmed". A draft is not a booking: it has no booking number and is in
 * no count, report or other list. Confirm in the wizard turns it into the real booking and removes the draft. Discarding a draft
 * removes only the unsaved form, never a booking.
 */
export function DraftBookings({ reloadKey, onOpen, kind }: { reloadKey: number; onOpen: (d: BookingDraft) => void; /** Kinetic NVOCC drafts carry payload.kind 'nvocc' and list only on the NVOCC page; every other list leaves them out. */ kind?: 'nvocc' }) {
  const [rows, setRows] = useState<BookingDraft[]>([])
  const load = useCallback(async () => {
    const { data } = await supabase.from('rks_booking_drafts').select('id, title, step, payload, created_by_name, updated_at').order('updated_at', { ascending: false })
    const all = (data as BookingDraft[]) ?? []
    setRows(all.filter((d) => (d.payload?.kind === 'nvocc') === (kind === 'nvocc')))
  }, [kind])
  useEffect(() => { void load() }, [load, reloadKey])
  if (rows.length === 0) return null
  return (
    <div className="rounded-card border border-[#F59E0B]/40 bg-[#FFFBEB] p-3" data-testid="draft-bookings">
      <p className="text-xs font-semibold uppercase tracking-wide text-[#92400E]">Not yet confirmed ({rows.length})</p>
      <ul className="mt-2 divide-y divide-[#F59E0B]/20">
        {rows.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3 py-1.5 text-sm">
            <span className="font-medium text-heading">{d.title}</span>
            <span className="text-xs text-muted">Stopped at step {d.step} · saved {fmtDateTime(d.updated_at)}{d.created_by_name ? ` by ${d.created_by_name}` : ''} · no booking number yet</span>
            <span className="ml-auto flex gap-2">
              <Button size="sm" onClick={() => onOpen(d)}>Continue</Button>
              <Button size="sm" variant="ghost" onClick={async () => { if (window.confirm('Discard this unsaved draft? No booking is affected.')) { await supabase.from('rks_booking_drafts').delete().eq('id', d.id); void load() } }}>Discard</Button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
