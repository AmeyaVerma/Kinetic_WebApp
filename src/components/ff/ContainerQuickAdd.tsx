import { useEffect, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { useContainerTypes } from './FfContainersEditor'
import { mixSummary, quickAddQty, QUICK_ADD_MAX, type TypeCount } from '../../lib/containerLabel'

/**
 * Quick add: [Qty] × [Type from the container-type master] [Add]. Add appends Qty containers of that type with the number left blank, and clears the quantity.
 * Under it, the summary ("20 × 20'HD + 3 × 40'RF") with a small × on each group. The page decides what Add and × do (a form row list, or saved rows).
 * 12 Dec: on a saved booking this is the only way to add containers. `remaining` caps it at the booked number of containers (the numbers are typed later, per row).
 */
export function ContainerQuickAdd({ groups, onAdd, onRemoveGroup, removableTypes, removeHint, remaining, blocked, defaultType }: {
  groups: TypeCount[]
  /** Return a message to show (for example a refusal), or nothing when it went through. */
  onAdd: (type: string, qty: number) => Promise<string | void> | string | void
  onRemoveGroup: (type: string) => Promise<string | void> | string | void
  /** Which groups may be removed with ×. Default: all. */
  removableTypes?: string[]
  removeHint?: string
  /** How many more may be added (booked number minus rows already added). Leave out for no cap. */
  remaining?: number
  /** Why adding is not possible yet (for example no number of containers typed). Disables Add and is shown under it. */
  blocked?: string
  /** The type picked to start with (for example the only type already on the booking). */
  defaultType?: string
}) {
  const types = useContainerTypes()
  const [qty, setQty] = useState('')
  const [type, setType] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  // start on the booking's own type when there is one and nothing is picked yet
  useEffect(() => { if (!type && defaultType && types.some((t) => t.name === defaultType)) setType(defaultType) }, [defaultType, types, type])
  const full = remaining !== undefined && remaining <= 0
  const add = async () => {
    if (blocked) { setMsg(blocked); return }
    const n = quickAddQty(qty)
    if (n == null) { setMsg(`Quantity must be a whole number from 1 to ${QUICK_ADD_MAX}.`); return }
    if (remaining !== undefined && n > remaining) {
      setMsg(remaining <= 0 ? 'Every booked container is already added. Raise the number of containers to add more.' : `Only ${remaining} more can be added: that is the booked number of containers. Raise the number of containers to add more.`)
      return
    }
    if (!type || !types.some((t) => t.name === type)) { setMsg('Pick the container type from the list.'); return }
    setBusy(true); setMsg('')
    const r = await onAdd(type, n)
    setBusy(false)
    if (r) { setMsg(String(r)); return }
    setQty('')
  }
  const remove = async (t: string) => { setBusy(true); const r = await onRemoveGroup(t); setBusy(false); setMsg(r ? String(r) : '') }
  return (
    <div className="mb-3 rounded-btn border border-border bg-surface-head p-3" data-testid="container-quick-add">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-text-muted">Quick add</span>
        <input type="number" min={1} max={QUICK_ADD_MAX} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void add() } }}
          placeholder="Qty" aria-label="Quantity" disabled={full || !!blocked} className="w-20 rounded-btn border border-border bg-surface px-2 py-1.5 text-sm" />
        <span aria-hidden="true">×</span>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Container type" className="min-w-[10rem] rounded-btn border border-border bg-surface px-2 py-1.5 text-sm">
          <option value="">Type…</option>
          {types.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
        </select>
        <button type="button" disabled={busy || full || !!blocked} onClick={() => void add()} className="inline-flex items-center gap-1 rounded-btn border border-border bg-surface px-3 py-1.5 text-sm font-medium hover:bg-surface-2 disabled:opacity-50"><Plus size={13} aria-hidden="true" /> Add</button>
        {remaining !== undefined && !blocked && <span className="text-xs text-text-muted" data-testid="container-remaining">{full ? 'All booked containers added' : `${remaining} left to add`}</span>}
      </div>
      {blocked && <p className="mt-1.5 text-xs text-text-muted">{blocked}</p>}
      {groups.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm" data-testid="container-mix">
          <span className="font-medium text-text" data-testid="container-mix-text">{mixSummary(groups)}</span>
          <span className="flex flex-wrap gap-1">
            {groups.map((g) => (!removableTypes || removableTypes.includes(g.t)) && (
              <button key={g.t} type="button" disabled={busy} onClick={() => void remove(g.t)} title={removeHint ?? `Remove all ${g.n} × ${g.t}`} aria-label={`Remove all ${g.n} × ${g.t}`}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-text-muted hover:bg-surface-2">{g.t} <X size={11} aria-hidden="true" /></button>
            ))}
          </span>
        </div>
      )}
      {msg && <p className="mt-1.5 text-xs text-accent-coral">{msg}</p>}
    </div>
  )
}
