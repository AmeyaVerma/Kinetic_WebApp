import { useListKeys } from '../ui/useListKeys'
import { useAuthStore } from '../../store/useAuthStore'
import { useEffect, useRef, useState } from 'react'
import { TextInput } from '../ui/Field'
import { CountrySelect } from '../ui/GeoPicker'
import { ClearX, NoneRow } from '../ui/ClearPick'
import { backspaceClears } from '../../lib/clearPick'
import { Plus } from 'lucide-react'
import { Button } from '../ui/Button'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useCompanyKind, rksLook } from '../../lib/company'
import { supabase } from '../../lib/supabaseClient'
import type { PartyRole } from '../../lib/types'
import { isTickName } from './nvoccRules'
import { PartyDuplicateHint } from '../master/PartyDuplicateHint'

export type PartyOption = { id: string; name: string; code: string | null }

/** The commercial relationship a picker is looking for, as held in
    `parties.roles`. Distinct from PartyRole (Exporter / Importer /
    Forwarder), which is what a party is on a shipment. */
export type CommercialRole = 'Customer' | 'Agent' | 'Vendor'

/**
 * Search-and-select against the real Parties master. Never free text, and no
 * inline "add new" — a new firm is created in Master Data → Parties.
 *
 * Spec M4: an agent picker should offer agents, not all 230 parties. But no
 * party was tagged as an agent, so filtering strictly would have offered
 * nothing at all and stopped work. Instead the list is ordered: parties
 * already carrying the role come first, everyone else is below under a
 * heading, and **choosing someone from below tags them with that role**. The
 * master organises itself as the work happens, which is how Siddharth asked
 * for CHAs to be handled too, rather than needing all 230 classified up front.
 */
export function PartySearchField({
  value,
  roles,
  commercialRole,
  placeholder,
  onSelect,
  allowAdd,
  tagAs,
  onClear,
  onAddNew,
}: {
  value: string
  roles: PartyRole[]
  /** When set, parties holding this role are offered first and picking any
      other party adds the role to it. */
  commercialRole?: CommercialRole
  placeholder: string
  onSelect: (party: PartyOption) => void
  /** RKS booking forms: offer "Add to master" when the typed name is not there (usable at once, an Admin approves it afterwards). */
  allowAdd?: boolean
  /** 12 Dec (Siddharth 26): extra role tags for the party picked or added here (Shipper, Consignee, Notify), on top of commercialRole. */
  tagAs?: string[]
  /** 15 Dec (Siddharth): puts the field back to blank (× in the box, Backspace in the empty box, "None" at the top of the list). */
  onClear?: () => void
  /** 17 Dec (Ameya): the invoice Bill to offers "Add to Master" with its own form (GSTIN needed). Given by the caller only when the
      person may add a party; called with the typed name. */
  onAddNew?: (typed: string) => void
}) {
  void roles // kept for callers; a party's role is per booking now and no longer filters the list
  const [query, setQuery] = useState('')
  const [tagged, setTagged] = useState<PartyOption[]>([])
  const [others, setOthers] = useState<PartyOption[]>([])
  const [open, setOpen] = useState(false)
  const user = useCurrentUser()
  const isAdmin = user?.role === 'admin'
  const access = useAccess()
  const kind = useCompanyKind()
  const canAdd = !!allowAdd && rksLook(kind) && (isAdmin || access.can('rb.shipment.add_master.use'))
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ name: '', country: '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [pendingName, setPendingName] = useState('')
  const addingRef = useRef(false)
  useEffect(() => { addingRef.current = adding }, [adding])
  const save = async () => {
    if (!form.name.trim()) { setMsg('Name is required.'); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('rks_master_add', { p_table: 'parties', p_values: { name: form.name.trim(), ...(form.country.trim() ? { country: form.country.trim() } : {}) } })
    setBusy(false)
    if (error) { setMsg(/duplicate|already exists/i.test(error.message) ? 'That party is already in the master. Pick it from the list.' : error.message); return }
    const r = data as { id: string; name?: string; display_name?: string; code?: string | null; pending?: boolean }
    const name = r.display_name || r.name || form.name.trim()
    onSelect({ id: r.id, name, code: r.code ?? null })
    // a party added to master from a booking is a Customer too, tagged with the role it was added as
    void tagParty(r.id)
    setPendingName(r.pending ? name : '')
    setAdding(false); setOpen(false); setQuery('')
  }

  useEffect(() => {
    const q = query.trim()
    const t = setTimeout(() => {
      const safe = q.replace(/[,%]/g, ' ')

      const base = () => {
        let req = supabase
          .from('parties')
          .select('id,legal_name,display_name,code,roles,party_role')
          .eq('tenant_id', useAuthStore.getState().activeCompanyId ?? '')
          .is('merged_into', null) // 12 Dec (Siddharth 26): a party merged into another is never picked again
          // R0: a party's role is per booking (importer on an import, shipper on an export), so no fixed party role hides anyone here.
        if (safe) {
          req = req.or(`display_name.ilike.%${safe}%,legal_name.ilike.%${safe}%,code.ilike.%${safe}%`)
        }
        return req.order('display_name', { ascending: true })
      }

      // Kinetic (audit row 012): "TO ORDER" and "SAME AS CONSIGNEE" are ticks on the form, never parties to pick
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const keep = (rows: any[]) => (kind === 'kinetic' ? rows.filter((p) => !isTickName(p.display_name || p.legal_name)) : rows)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const toOption = (p: any): PartyOption => ({
        id: p.id,
        name: p.display_name || p.legal_name,
        code: p.code,
      })

      if (!commercialRole) {
        base()
          .limit(q ? 8 : 12)
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .then(({ data }) => {
            setTagged(keep((data as any[]) ?? []).map(toOption))
            setOthers([])
          })
        return
      }

      Promise.all([
        base().contains('roles', [commercialRole]).limit(8),
        base().not('roles', 'cs', `{${commercialRole}}`).limit(q ? 8 : 10),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ]).then(([withRole, without]) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setTagged(keep(((withRole.data as any[]) ?? [])).map(toOption))
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        setOthers(keep(((without.data as any[]) ?? [])).map(toOption))
      })
    }, 150)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, open, commercialRole])

  /** Record what this party evidently is, so the next search finds them
      straight away. Failure is logged, never blocking: the booking matters
      more than the tag. */
  const tagParty = async (id: string) => {
    const want = [...(commercialRole ? [commercialRole] : []), ...(tagAs ?? [])]
    if (!want.length) return
    const { data, error } = await supabase.from('parties').select('roles').eq('id', id).single()
    if (error || !data) return
    const current: string[] = (data.roles as string[]) ?? []
    const add = want.filter((r) => !current.includes(r))
    if (!add.length) return
    const { error: updateError } = await supabase
      .from('parties')
      .update({ roles: [...current, ...add] })
      .eq('id', id)
    if (updateError) console.error('PartySearchField: could not tag party', updateError)
  }

  const choose = (p: PartyOption, needsTag: boolean) => {
    onSelect(p)
    setQuery('')
    setOpen(false)
    if (needsTag) void tagParty(p.id)
  }

  const nothingFound = tagged.length === 0 && others.length === 0
  const isNew = !!query.trim() && !tagged.concat(others).some((p) => p.name.trim().toLowerCase() === query.trim().toLowerCase())
  const addNew = () => { const t = query.trim(); setOpen(false); setQuery(''); onAddNew?.(t) }
  const addHere = () => { addingRef.current = true; setForm({ name: query.trim(), country: '' }); setMsg(''); setAdding(true) }
  // A14: up and down, Enter, Escape and Tab in the list, in the order it is drawn: the parties, the other parties, the "add" line last, so Enter never makes a second record of a party that is in the list. Fedrex as it was.
  const addLine = isNew && (onAddNew || canAdd)
  const picks: (() => void)[] = [
    ...tagged.map((p) => () => choose(p, !!tagAs?.length)),
    ...(commercialRole ? others.map((p) => () => choose(p, true)) : []),
    ...(addLine ? [onAddNew ? addNew : addHere] : []),
  ]
  const useKeys = kind !== 'fedrex'
  const keys = useListKeys({ open: open && !adding, count: picks.length, onPick: (i) => picks[i]?.(), onOpen: () => setOpen(true), onClose: () => setOpen(false), again: query })
  const opt = (i: number) => (useKeys ? { ...keys.option(i), tabIndex: -1 } : {})
  const mark = (i: number) => (useKeys && i === keys.at ? ' bg-surface-2' : '')
  const atOthers = tagged.length
  const atAdd = tagged.length + (commercialRole ? others.length : 0)
  const canClear = !!onClear && !!value
  const clear = () => { onClear?.(); setQuery(''); setPendingName('') }

  return (
    <div className="relative">
      <div className="relative">
        <TextInput
          value={open ? query : value}
          placeholder={open && value ? value : placeholder}
          className={canClear ? 'pr-8' : undefined}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          onFocus={() => {
            if (addingRef.current) return
            setQuery('')
            setOpen(true)
          }}
          onBlur={() => setTimeout(() => { if (!addingRef.current) setOpen(false) }, 150)}
          {...(useKeys ? keys.input : {})}
          onKeyDown={(e) => {
            if (useKeys) { keys.input.onKeyDown(e); if (e.key === 'Backspace') backspaceClears(e, query, !!value, clear); return }
            if (e.key === 'Escape') setOpen(false); else backspaceClears(e, query, !!value, clear) // Fedrex
          }}
        />
        <ClearX show={canClear} onClear={clear} label="party" />
        {useKeys && <span className="sr-only" role="status">{keys.said}</span>}
      </div>
      {!!pendingName && value === pendingName && <p className="mt-1 text-[11px] text-accent-orange">Pending approval: you can use it now; if an Admin declines it, the field is cleared and flagged.</p>}
      {open && !adding && (
        <div {...(useKeys ? keys.list : {})} aria-label={useKeys ? placeholder || 'Parties' : undefined} className="absolute z-10 mt-1 max-h-72 w-full overflow-y-auto rounded-btn border border-line bg-surface shadow-lg">
          <NoneRow show={canClear && !query.trim()} onClear={() => { clear(); setOpen(false) }} />
          {nothingFound && (
            <p className="px-3 py-2.5 text-[12px] text-muted">
              {query.trim() ? `No party matches “${query.trim()}”.` : 'No parties in the master yet.'}
            </p>
          )}

          {tagged.map((p, i) => (
            <button
              key={p.id}
              type="button"
              {...opt(i)}
              onMouseDown={() => choose(p, !!tagAs?.length)}
              className={`block w-full px-3 py-2 text-left text-[12px] text-body hover:bg-surface-2${mark(i)}`}
            >
              {p.name}
              {p.code ? ` (${p.code})` : ''}
            </button>
          ))}

          {allowAdd && !canAdd && query.trim() && nothingFound && <p className="border-t border-line px-3 py-2 text-[11px] text-muted">Not in the master. You have not been given permission to add new entries; ask an Admin.</p>}

          {others.length > 0 && commercialRole && (
            <>
              <p className="border-t border-line bg-surface-2/60 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                {tagged.length > 0 ? 'Other parties' : 'No ' + commercialRole.toLowerCase() + 's yet — other parties'}
                <span className="ml-1 font-normal normal-case tracking-normal">
                  · picking one marks it as {commercialRole === 'Agent' ? 'an' : 'a'} {commercialRole}
                </span>
              </p>
              {others.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  {...opt(atOthers + i)}
                  onMouseDown={() => choose(p, true)}
                  className={`block w-full px-3 py-2 text-left text-[12px] text-muted hover:bg-surface-2 hover:text-body${mark(atOthers + i)}`}
                >
                  {p.name}
                  {p.code ? ` (${p.code})` : ''}
                </button>
              ))}
            </>
          )}

          {onAddNew && isNew && (
            <button type="button" {...opt(atAdd)} data-marked={useKeys && keys.at === atAdd || undefined} onMouseDown={(e) => { e.preventDefault(); addNew() }} className="data-[marked]:bg-surface-2 flex w-full items-center gap-1.5 border-t border-line px-3 py-2 text-left text-[12px] font-medium text-link hover:bg-surface-2">
              <Plus size={12} /> Add “{query.trim()}” to master
            </button>
          )}
          {!onAddNew && canAdd && isNew && (
            <button type="button" {...opt(atAdd)} data-marked={useKeys && keys.at === atAdd || undefined} onMouseDown={(e) => { e.preventDefault(); addHere() }} className="data-[marked]:bg-surface-2 flex w-full items-center gap-1.5 border-t border-line px-3 py-2 text-left text-[12px] font-medium text-link hover:bg-surface-2">
              <Plus size={12} /> Add new “{query.trim()}”{isAdmin ? '' : ' (needs approval)'}
            </button>
          )}
        </div>
      )}
      {open && adding && (
        <div className="mt-2 w-full min-w-[16rem] space-y-2 rounded-btn border border-primary/40 bg-surface p-3 shadow-md" onMouseDown={(e) => e.stopPropagation()}>
          <p className="text-[12px] font-semibold text-heading">Add party to master</p>
          {!isAdmin && <p className="text-[11px] text-muted">It will go to Approvals; the booking can still be saved meanwhile.</p>}
          <label className="block text-[11px] text-muted">Name *<TextInput className="mt-0.5" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></label>
          <PartyDuplicateHint name={form.name} gstin="" />
          <label className="block text-[11px] text-muted">Country (blank = India)<CountrySelect className="mt-0.5" placeholder="India (blank)" value={form.country} onChange={(v) => setForm((f) => ({ ...f, country: v }))} /></label>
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
