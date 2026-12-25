import { useCallback, useEffect, useState } from 'react'
import { MapPin, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { TEACH_LABEL } from '../../lib/blTeach'
import { fmtDateTime } from '../../lib/dates'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'

/**
 * 19 Dec (Siddharth: "an option to solve it by showing the system where it exists ... so the system gets smarter at matching things").
 * Settings > Documents: every place a person showed the reader on a BL (Show where, Documents tab), per BL layout, with what was read there
 * and how often it has been used since. Remove takes a place off: the next BL of that layout is read the usual way again (SQL 1498
 * bl_layout_hint_remove). Reads already saved on bookings stay as they are.
 */
interface Row { id: string; slot: 'HBL' | 'MBL' | 'SI' | 'HBL_DRAFT'; layout_name: string | null; layout_key: string; field: string; page: number; sample: string | null; uses: number; created_by_name: string | null; created_at: string; ref: string | null }

// 19 Dec (SQL 2043): places on the SI and the HBL draft (the SI against HBL draft check) are kept as "cmp:<field>"
const fieldName = (f: string) => (f.startsWith('cmp:') ? f.slice(4).toLowerCase() : TEACH_LABEL[f] ?? f)
const slotName = (s: string) => (s === 'HBL_DRAFT' ? 'HBL draft' : s)

export function BlLayoutHintsSection() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('bl_layout_hints')
      .select('id, slot, layout_name, layout_key, field, page, sample, uses, created_by_name, created_at, ff_shipments(ref)').order('layout_key').order('slot').order('field')
    if (error) { setMsg(`Could not load the places: ${error.message}`); setRows([]); return }
    setRows(((data as unknown as (Omit<Row, 'ref'> & { ff_shipments: { ref: string | null } | null })[] | null) ?? []).map((r) => ({ ...r, ref: r.ff_shipments?.ref ?? null })))
  }, [])
  useEffect(() => { void load() }, [load])
  const remove = async (r: Row) => {
    setBusy(r.id); setMsg('')
    const { error } = await supabase.rpc('bl_layout_hint_remove', { p_id: r.id })
    setBusy('')
    setMsg(error ? `Could not remove it: ${error.message}` : `Removed: the ${fieldName(r.field)} place on ${slotName(r.slot)}s printed by ${r.layout_name || r.layout_key}.`)
    if (!error) await load()
  }
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><MapPin size={16} className="text-primary" /> Places shown to the BL reader</span>} />
      <div className="space-y-3 px-5 pb-5" data-testid="bl-layout-hints">
        <p className="text-xs text-muted">Each place below was shown with Show where on a booking's Documents tab. Every HBL, MBL, SI or HBL draft printed the same way is read at that place first, on every booking. Remove a place if it was shown wrongly; the next BL of that layout is then read the usual way.</p>
        {msg && <p className="text-xs text-heading" role="status">{msg}</p>}
        {rows === null ? <p className="text-xs text-muted">Loading…</p>
          : rows.length === 0 ? <p className="text-xs text-muted">No place has been shown yet.</p>
          : (
            <div className="divide-y divide-line rounded-btn border border-line text-xs">
              {rows.map((r) => (
                <div key={r.id} className="flex flex-wrap items-start gap-3 px-3 py-2" data-testid="bl-layout-hint-row">
                  <div className="min-w-0 flex-1">
                    <p className="text-heading"><b>{slotName(r.slot)}</b> · {r.layout_name || r.layout_key} · <span className="font-medium">{fieldName(r.field)}</span> · page {r.page}</p>
                    {r.sample && <p className="mt-0.5 whitespace-pre-line font-mono text-[11px] text-muted">{r.sample.length > 160 ? `${r.sample.slice(0, 160)}…` : r.sample}</p>}
                    <p className="mt-0.5 text-[11px] text-muted">Shown by {r.created_by_name ?? 'someone'}{r.ref ? ` on ${r.ref}` : ''}, {fmtDateTime(r.created_at)} · used {r.uses} time{r.uses === 1 ? '' : 's'} since</p>
                  </div>
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void remove(r)} data-testid="bl-layout-hint-remove"><Trash2 size={13} /> {busy === r.id ? 'Removing…' : 'Remove'}</Button>
                </div>
              ))}
            </div>
          )}
      </div>
    </Card>
  )
}
