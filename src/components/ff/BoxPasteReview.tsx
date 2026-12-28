import { useMemo, useState } from 'react'
import type { ContainerRow } from '../../lib/ffDocs'
import { shownNo } from '../../lib/containerSlots'
import { knownType, planPaste, type PastedBox, type PastePlan } from '../../lib/containerPaste'
import { Button } from '../ui/Button'

/** What was read from a pasted container list, before anything is saved: which row each container goes on, what it brings, and what would be replaced. */
export function BoxPasteReview({ list, rows, from, types, booked, busy, onSave, onClose }: {
  list: PastedBox[]; rows: ContainerRow[]; /** the row pasted on */ from: number; types: string[]; booked: number; busy: boolean
  onSave: (plan: PastePlan[]) => void; onClose: () => void
}) {
  const [over, setOver] = useState(false)
  const slots = useMemo(() => rows.map((r) => ({ id: r.id, no: shownNo(r.container_no), type: r.size_type })), [rows])
  const boxes = useMemo(() => list.map((b) => ({ ...b, type: knownType(b.type, types) })), [list, types])
  const plan = useMemo(() => planPaste(boxes, slots, from, over), [boxes, slots, from, over])
  const down = useMemo(() => planPaste(boxes, slots, from, true).filter((p) => p.was).length, [boxes, slots, from])
  const bad = boxes.filter((b) => b.problem), fresh = plan.filter((p) => !p.id).length, gone = plan.filter((p) => p.was)
  const place = (id: string | null) => (id ? `Row ${rows.findIndex((r) => r.id === id) + 1}` : 'New row')
  /** a field that is there now and would change */
  const swap = (p: PastePlan, now: string | number | null | undefined, next: string) => (!next ? now ? String(now) : '' : p.id && now && String(now) !== next ? <><s className="text-muted">{String(now)}</s> {next}</> : next)
  return (
    <section className="rounded-card border border-line bg-surface-2/40 p-3 text-[13px]" aria-label="Pasted containers" data-testid="paste-review">
      <p className="font-semibold text-heading">{plan.length} container{plan.length === 1 ? '' : 's'} read. Nothing is saved yet.</p>
      {down > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1" role="radiogroup" aria-label="Where the pasted numbers go">
          <label className="flex min-h-6 items-center gap-2"><input type="radio" name="paste-where" checked={!over} onChange={() => setOver(false)} /> Fill the rows without a number</label>
          <label className="flex min-h-6 items-center gap-2"><input type="radio" name="paste-where" checked={over} onChange={() => setOver(true)} /> Replace the numbers from row {from + 1} down</label>
        </div>
      )}
      <div className="mt-2 max-h-72 overflow-auto">
        <table className="w-full min-w-[40rem] text-left text-xs">
          <thead><tr className="text-[11px] uppercase tracking-wide text-muted">{['Goes on', 'Container no.', 'Type', 'Seal no.', 'Packages', 'Net kg', 'Gross kg'].map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {plan.map((p) => { const r = rows.find((x) => x.id === p.id); return (
              <tr key={p.box.line + p.box.no} className="border-t border-line">
                <td className="whitespace-nowrap px-2 py-1">{place(p.id)}</td>
                <td className="px-2 py-1 font-mono">{p.was && <><s className="text-muted">{p.was}</s> </>}{p.box.no}</td>
                <td className="px-2 py-1">{swap(p, r?.size_type, p.box.type)}</td><td className="px-2 py-1 font-mono">{swap(p, r?.seal_no, p.box.seal)}</td>
                <td className="px-2 py-1">{swap(p, r?.packages, p.box.packages)}</td><td className="px-2 py-1 font-mono">{swap(p, r?.net_weight_kg, p.box.net)}</td><td className="px-2 py-1 font-mono">{swap(p, r?.gross_weight_kg, p.box.gross)}</td>
              </tr>) })}
            {bad.map((b) => <tr key={`bad-${b.line}-${b.no}`} className="border-t border-line text-accent-coral"><td className="px-2 py-1">Left out</td><td className="px-2 py-1 font-mono">{b.no}</td><td className="px-2 py-1" colSpan={5}>{b.problem}</td></tr>)}
          </tbody>
        </table>
      </div>
      {gone.length > 0 && <p className="mt-2 text-amber-700 dark:text-amber-300" role="note">{gone.length} number{gone.length === 1 ? '' : 's'} that {gone.length === 1 ? 'is' : 'are'} on the booking now will be replaced (crossed out above). The dates, seal and weights of {gone.length === 1 ? 'that row' : 'those rows'} stay, unless the list has its own.</p>}
      {fresh > 0 && <p className="mt-2 text-amber-700 dark:text-amber-300" role="note">{fresh} container{fresh === 1 ? ' has' : 's have'} no free row, so {fresh === 1 ? 'a new row is' : 'new rows are'} added{rows.length + fresh > booked ? `: the booked number of containers goes from ${booked} to ${rows.length + fresh}` : ''}.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !plan.length} onClick={() => onSave(plan)} data-testid="paste-save">{busy ? 'Saving…' : `Save ${plan.length} container${plan.length === 1 ? '' : 's'}`}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>Leave as it was</Button>
      </div>
    </section>
  )
}
