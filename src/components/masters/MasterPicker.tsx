import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { TextInput } from '../ui/Field'
import { CountrySelect } from '../ui/GeoPicker'
import { ClearX, NoneRow } from '../ui/ClearPick'
import { useListKeys } from '../ui/useListKeys'
import { backspaceClears } from '../../lib/clearPick'
import { Button } from '../ui/Button'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useCompanyKind, useFfKind } from '../../lib/company'
import { MASTERS, addFieldsFor, addToMaster, matchRank, searchMaster, type MasterKey, type MasterRow } from '../../lib/masterPickers'

export interface PickedMaster {
  /** The master row's id; null while the entry waits for an Approval. */
  id: string | null
  name: string
  row: MasterRow | null
  /** True when a non-Admin added it and it waits in Approvals. */
  pending: boolean
}

/**
 * THE picker for every master-backed field on a booking (ports, vessels, lines, agents, surveyors, yards, CFS, CHAs,
 * package and container types, currencies). One component, so every field behaves the same:
 *  - type-ahead, close matches first;
 *  - when nothing matches, "Add “text” to master" opens a small form for that master's required fields, prefilled;
 *  - an Admin's entry is saved to the master at once and fills the field; anyone else's goes to Approvals and the field
 *    shows "pending approval" (the booking can still be saved);
 *  - nothing typed elsewhere on the form is lost, because the form is inline and never navigates.
 */
export function MasterPicker({
  master,
  value,
  onPick,
  placeholder,
  disabled,
  className,
  includeInactive,
  onClear,
  onAdded,
  label,
}: {
  master: MasterKey
  /** The name currently held by the booking field. */
  value: string
  onPick: (p: PickedMaster) => void
  placeholder?: string
  disabled?: boolean
  className?: string
  /** A test booking may pick agents that are not active yet (a test booking's children are test anyway). */
  includeInactive?: boolean
  /** 15 Dec (Siddharth): puts the field back to blank (× in the box, Backspace in the empty box, "None" at the top of the list). */
  onClear?: () => void
  /** Called once a new entry has been added to the master from this picker (after onPick). The booking's vessel uses it to open the voyage pop-up next. */
  onAdded?: (p: PickedMaster) => void
  /** What a screen reader calls the box, where the placeholder does not tell two of them apart. */
  label?: string
}) {
  const cfg = MASTERS[master]
  const kind = useCompanyKind(), kinetic = kind === 'kinetic'
  // Kinetic container types are added as an ISO code (lib/masterPickers addFieldsFor); every other master keeps its form
  const addFields = addFieldsFor(master)
  const user = useCurrentUser()
  const isAdmin = user?.role === 'admin'
  // RKS: adding a new entry from a booking is a tick ("Masters: add (needs approval)"), off for staff until Admin ticks it. Kinetic keeps its rule.
  const access = useAccess()
  const canAdd = useFfKind() !== 'rks' || isAdmin || access.can('rb.shipment.add_master.use')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<MasterRow[]>([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [pendingName, setPendingName] = useState('')
  const seq = useRef(0)
  // the blur handler runs 180 ms after the click that opens the add form; it must read the CURRENT state, not the one from the render that scheduled it
  const addingRef = useRef(false)
  useEffect(() => { addingRef.current = adding }, [adding])
  const typed = query.trim()

  useEffect(() => {
    if (!open || adding) return
    const run = ++seq.current
    setLoading(true)
    const t = setTimeout(async () => {
      const found = await searchMaster(master, query, 12, { includeInactive })
      if (run !== seq.current) return
      setRows(found)
      setLoading(false)
    }, 150)
    return () => clearTimeout(t)
  }, [query, open, master, adding])

  // "Add to master" is offered only when nothing close is already there (an exact, starts-with or word-starts-with match), so a
  // typo-free entry that exists is picked rather than added a second time.
  const hasClose = rows.some((r) => matchRank(r.name, typed) <= 2 || [...cfg.searchCols.map((c) => String(r.raw[c] ?? '')), ...String(r.raw.other_names ?? '').split(' | ')].some((t) => matchRank(t, typed) <= 1))

  const startAdd = () => {
    addingRef.current = true
    setForm({ [addFields[0].key]: kinetic && master === 'container_type' ? typed.toUpperCase() : typed })
    setMsg('')
    setAdding(true)
  }
  const choose = (r: MasterRow) => {
    onPick({ id: r.id, name: r.name, row: r, pending: false })
    setQuery('')
    setOpen(false)
    setPendingName('')
  }
  const save = async () => {
    const missing = addFields.find((f) => f.required && !(form[f.key] ?? '').trim())
    if (missing) { setMsg(`${missing.label} is required.`); return }
    setBusy(true)
    const res = await addToMaster(master, form)
    setBusy(false)
    if (res.status === 'saved' && res.pending) {
      const p = { id: res.row.id, name: res.row.name, row: res.row, pending: true }
      onPick(p)
      setPendingName(res.row.name)
      setAdding(false)
      setOpen(false)
      setQuery('')
      onAdded?.(p)
    } else if (res.status === 'saved') { choose(res.row); setAdding(false); onAdded?.({ id: res.row.id, name: res.row.name, row: res.row, pending: false }) }
    else if (res.status === 'pending') {
      const name = (form[addFields[0].key] ?? '').trim()
      onPick({ id: null, name, row: null, pending: true })
      setPendingName(name)
      setAdding(false)
      setOpen(false)
      setQuery('')
    } else setMsg(res.message)
  }

  // up and down, Enter, Escape and Tab in the list, as in the party and port boxes: the entries, then the "add" line. Fedrex as it was.
  const useKeys = kind !== 'fedrex'
  const addLine = !!typed && !hasClose && !loading && canAdd
  const keys = useListKeys({ open: open && !adding, count: rows.length + (addLine ? 1 : 0), onPick: (i) => (rows[i] ? choose(rows[i]) : startAdd()), onOpen: () => setOpen(true), onClose: () => setOpen(false), again: query })
  const opt = (i: number) => (useKeys ? { ...keys.option(i), tabIndex: -1, 'data-marked': keys.at === i || undefined } : {})
  const showPending = !!pendingName && value === pendingName
  const canClear = !!onClear && !!value && !disabled
  const clear = () => { onClear?.(); setQuery(''); setPendingName('') }
  return (
    <div className={`relative ${className ?? ''}`}>
      <div className="relative">
        <TextInput
          value={open ? query : value}
          placeholder={open && value ? value : placeholder ?? `Search ${cfg.noun}...`}
          disabled={disabled}
          aria-label={useKeys ? label : undefined}
          className={canClear ? 'pr-8' : undefined}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); setAdding(false) }}
          onFocus={() => { if (addingRef.current) return; setQuery(''); setOpen(true) }}
          onBlur={() => setTimeout(() => { if (!addingRef.current) setOpen(false) }, 180)}
          {...(useKeys ? keys.input : {})}
          onKeyDown={(e) => {
            if (useKeys) { keys.input.onKeyDown(e); if (e.key === 'Backspace') backspaceClears(e, query, !!value, clear); return }
            if (e.key === 'Escape') setOpen(false); else backspaceClears(e, query, !!value, clear) // Fedrex
          }}
        />
        <ClearX show={canClear} onClear={clear} label={cfg.noun} />
        {useKeys && <span className="sr-only" role="status">{keys.said}</span>}
      </div>
      {showPending && <p className="mt-1 text-[11px] text-accent-orange">Pending approval: you can use it now; if an Admin declines it, the field is cleared and flagged.</p>}
      {open && !adding && (
        <div {...(useKeys ? keys.list : {})} aria-label={useKeys ? label || placeholder || cfg.noun : undefined} className="absolute z-30 mt-1 max-h-72 w-full min-w-[16rem] overflow-y-auto rounded-btn border border-line bg-surface shadow-lg">
          <NoneRow show={canClear && !typed} onClear={() => { clear(); setOpen(false) }} />
          {loading && rows.length === 0 && <p className="px-3 py-2.5 text-[12px] text-muted">Searching…</p>}
          {!loading && rows.length === 0 && !typed && <p className="px-3 py-2.5 text-[12px] text-muted">No {cfg.noun} in the master yet. Type a name to add one.</p>}
          {!loading && rows.length === 0 && typed && <p className="px-3 py-2.5 text-[12px] text-muted">No {cfg.noun} matches “{typed}”.</p>}
          {rows.map((r, i) => (
            <button key={r.id} type="button" {...opt(i)} onMouseDown={(e) => { e.preventDefault(); choose(r) }} className="block w-full px-3 py-2 text-left text-[12px] text-body hover:bg-surface-2 data-[marked]:bg-surface-2">
              {master === 'package_type' && r.raw.name ? `${String(r.raw.name)} (${r.name})` : <>{r.name}{r.sub ? <span className="text-muted"> ({r.sub})</span> : null}</>}
            </button>
          ))}
          {typed && !hasClose && !loading && !canAdd && <p className="border-t border-line px-3 py-2 text-[11px] text-muted">Not in the master. You have not been given permission to add new entries; ask an Admin.</p>}
          {addLine && (
            <button type="button" {...opt(rows.length)} onMouseDown={(e) => { e.preventDefault(); startAdd() }} className="flex w-full items-center gap-1.5 border-t border-line px-3 py-2 text-left text-[12px] font-medium text-link hover:bg-surface-2 data-[marked]:bg-surface-2">
              <Plus size={12} /> Add new “{typed}”{isAdmin ? '' : ' (needs approval)'}
            </button>
          )}
        </div>
      )}
      {open && adding && (
        <div className="mt-2 w-full min-w-[16rem] space-y-2 rounded-btn border border-primary/40 bg-surface p-3 shadow-md" onMouseDown={(e) => e.stopPropagation()}>
          <p className="text-[12px] font-semibold text-heading">Add {cfg.noun} to master</p>
          {!isAdmin && <p className="text-[11px] text-muted">It will go to Approvals; the booking can still be saved meanwhile.</p>}
          {addFields.map((f) => (
            <label key={f.key} className="block text-[11px] text-muted">
              {f.label}{f.required ? ' *' : ''}
              {f.key === 'country'
                ? <CountrySelect className="mt-0.5" value={form[f.key] ?? ''} onChange={(v) => setForm((s) => ({ ...s, [f.key]: v }))} />
                : <TextInput className="mt-0.5" value={form[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))} />}
            </label>
          ))}
          {msg && <p className="text-[11px] text-accent-coral">{msg}</p>}
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : isAdmin ? 'Save to master' : 'Send for approval'}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setAdding(false); setMsg('') }}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  )
}
