import { useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'

export interface StepDate { step_code: string; step_date: string | null; note: string | null; choice: string | null; party: string | null; utr: string | null; version: number; /** 'Upload': the day its file came in, never a planned date */ source?: string | null }
export interface Cont { id: string; container_no: string | null; [k: string]: string | null }


/** Turn whatever Excel pastes (2026-12-03, 03/12/2026, 3-Dec-26, 03.12.2026) into yyyy-mm-dd, or '' when it cannot be read. */
export function parsePastedDate(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
  const m = t.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/)
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3]
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  }
  const d = new Date(`${t} UTC`)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}

/** One date that belongs to a step but is not a tick: the date, a note, and (for some steps) a choice or a party. Saves with a version check. */
export function StepDateEditor({ ffId, code, current, onSaved, onCancel, choices, parties }: {
  ffId: string; code: string; current?: StepDate; onSaved: () => void; onCancel: () => void; choices?: string[]
  /** A party pick (step 11: the CHA). The booking's CHA follows it. */
  parties?: string[]
}) {
  const [date, setDate] = useState(current?.step_date ?? '')
  const [note, setNote] = useState(current?.note ?? '')
  const [choice, setChoice] = useState(current?.choice ?? '')
  const [party, setParty] = useState(current?.party ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => {
    // bug 33: an empty date is refused instead of saying "saved"
    if (!date && !(choices && choice) && !(parties && party)) { setErr('Pick a date first.'); return }
    setBusy(true); setErr('')
    const extra: Record<string, string> = {}
    if (choices) extra.choice = choice
    if (parties) extra.party = party
    const { error } = await supabase.rpc('save_ff_step', { p_ff: ffId, p_code: code, p_date: date || null, p_note: note || null, p_expected: current?.version ?? 0, p_extra: extra })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSaved()
  }
  return (
    <div className="mt-3 space-y-2 rounded-btn border border-line bg-surface-2/50 p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="text-[11px] text-muted">Date (does not tick the step)
          <TextInput type="date" className="mt-1" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        {choices && (
          <label className="text-[11px] text-muted">Choice
            <select className="mt-1 w-full rounded-btn border border-line bg-surface px-2 py-1.5 text-sm" value={choice} onChange={(e) => setChoice(e.target.value)}>
              <option value="">Not chosen</option>
              {choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
        {parties && (
          <label className="text-[11px] text-muted">CHA
            <select className="mt-1 w-full rounded-btn border border-line bg-surface px-2 py-1.5 text-sm" value={party} onChange={(e) => setParty(e.target.value)}>
              <option value="">Not chosen</option>
              {party && !parties.includes(party) && <option value={party}>{party}</option>}
              {parties.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
        <label className={`text-[11px] text-muted ${choices || parties ? '' : 'sm:col-span-2'}`}>Note
          <TextInput className="mt-1" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      {err && <p className="text-[11px] text-accent-coral">{err}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save date'}</Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

/** A date per container for one step: set for all, type one by one, or paste a column from Excel. "5 of 8" says how many have it. */
export function ContainerDateGrid({ ffId, field, containers, canEdit, onSaved }: {
  ffId: string; field: string; containers: Cont[]; canEdit: boolean; onSaved: () => void
}) {
  const [vals, setVals] = useState<Record<string, string>>({})
  const [all, setAll] = useState('')
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { setVals(Object.fromEntries(containers.map((c) => [c.id, c[field] ?? '']))) }, [containers, field])
  const dated = containers.filter((c) => c[field]).length
  const changed = containers.filter((c) => (vals[c.id] ?? '') !== (c[field] ?? ''))

  const applyPaste = () => {
    const lines = paste.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    // 1212: a paste of container numbers alone (as copied from a mail) has nothing to save; say so plainly instead of listing each line
    if (!lines.some((l) => l.split(/\t|,|;/).some((p) => parsePastedDate(p.trim())))) {
      setErr('No dates found in the paste. Put a date after each container number, like "MSBU1993595, 12/12/2026", or use Set for all.')
      return
    }
    const next = { ...vals }
    const bad: string[] = []
    lines.forEach((l, i) => {
      const parts = l.split(/\t|,|;/).map((p) => p.trim())
      let target: Cont | undefined
      let raw = parts[parts.length - 1]
      if (parts.length > 1) { target = containers.find((c) => (c.container_no ?? '').toUpperCase() === parts[0].toUpperCase()); if (!target) { bad.push(parts[0]); return } }
      else target = containers[i]
      if (!target) { bad.push(`line ${i + 1}`); return }
      const d = parsePastedDate(raw)
      if (!d) { bad.push(`${target.container_no ?? `line ${i + 1}`}: "${raw}"`); return }
      next[target.id] = d
    })
    setVals(next)
    setErr(bad.length ? `Could not use: ${bad.join(', ')}` : '')
    if (!bad.length) setPaste('')
  }
  const save = async () => {
    setBusy(true); setErr('')
    const rows = changed.map((c) => ({ id: c.id, d: vals[c.id] || null, old: c[field] ?? null }))
    const { error } = await supabase.rpc('set_ff_container_dates', { p_ff: ffId, p_field: field, p_rows: rows })
    setBusy(false)
    if (error) { setErr(error.message); return }
    onSaved()
  }
  return (
    <div className="mt-3 space-y-2 rounded-btn border border-line bg-surface-2/50 p-3">
      <p className="text-[11px] font-semibold text-heading">{dated} of {containers.length} containers have this date</p>
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] text-muted">Set for all
            <TextInput type="date" className="mt-1" value={all} onChange={(e) => setAll(e.target.value)} />
          </label>
          <Button size="sm" variant="secondary" disabled={!all} onClick={() => setVals(Object.fromEntries(containers.map((c) => [c.id, all])))}>Fill all rows</Button>
        </div>
      )}
      <table className="w-full text-[12px]">
        <thead><tr className="text-left text-muted"><th className="py-1 font-medium">Container</th><th className="py-1 font-medium">Date</th></tr></thead>
        <tbody>
          {containers.map((c) => (
            <tr key={c.id} className="border-t border-line">
              <td className="py-1 font-mono">{c.container_no || '—'}</td>
              <td className="py-1">
                {canEdit
                  ? <TextInput type="date" value={vals[c.id] ?? ''} onChange={(e) => setVals({ ...vals, [c.id]: e.target.value })} />
                  : (c[field] ?? '—')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {canEdit && (
        <details>
          <summary className="cursor-pointer text-[11px] text-muted">Paste from Excel</summary>
          <p className="mt-1 text-[11px] text-muted">One date per line in container order, or "container number, date" per line.</p>
          <textarea className="mt-1 w-full rounded-btn border border-line bg-surface px-2 py-1.5 text-xs" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} />
          <Button size="sm" variant="secondary" disabled={!paste.trim()} onClick={applyPaste}>Use pasted dates</Button>
        </details>
      )}
      {err && <p className="text-[11px] text-accent-coral">{err}</p>}
      {canEdit && (
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={busy || changed.length === 0} onClick={() => void save()}>{busy ? 'Saving…' : `Save ${changed.length} change${changed.length === 1 ? '' : 's'}`}</Button>
          <span className="text-[11px] text-muted">When every container has a date the step ticks itself.</span>
        </div>
      )}
    </div>
  )
}
