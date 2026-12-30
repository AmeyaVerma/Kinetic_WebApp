import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useCallback, useEffect, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, Plus } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { SaveScope } from '../../components/ui/SaveScope'
import { StagedInput, StagedSelect } from '../../components/ui/Staged'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useFfKind } from '../../lib/company'
import { MasterExcelButton } from '../../components/masters/MasterExcelButton'
import { BackLink } from '../../components/ui/BackLink'

interface StepRow { id: string; direction: 'Import' | 'Export'; mode: string | null; seq: number; name: string; active: boolean; is_closing: boolean; owner_role: string | null }
/** One list per Import/Export and mode. "Older bookings" is the list bookings made before the Spec v3 lists still follow. */
const MODES: (string | null)[] = ['Sea FCL', 'Sea LCL', 'Air', null]
const modeLabel = (m: string | null) => m ?? 'Older bookings'
const GROUPS = (['Export', 'Import'] as const).flatMap((direction) => MODES.map((mode) => ({ direction, mode, key: `${direction}|${mode ?? ''}` })))

/**
 * Lifecycle steps: the dated checklist an Export and an Import booking follows, one pair of lists per company. An Admin renames,
 * reorders, adds or switches off steps and it shows on bookings at once; anyone else's change goes to Approvals first, like the
 * other masters. A switched-off step drops out of progress but bookings that already ticked it keep the tick.
 */
export function LifecycleStepsMasterPage({ embedded = false }: { embedded?: boolean } = {}) {
  const user = useCurrentUser()
  const brand = useCompanyBrand()
  const isAdmin = user?.role === 'admin'
  const [rows, setRows] = useState<StepRow[]>([])
  const [msg, setMsg] = useState('')
  const [newName, setNewName] = useState<Record<string, string>>({})
  // Part E (final decisions): Export and Import tabs at the RKS company ("Arrived at FPOD" is added by SQL 1184)
  const rksFinal = useFfKind() === 'rks' // KR4
  const [dir, setDir] = useBackState<'Export' | 'Import'>('lifecycle-steps-master-page.dir', 'Export')

  const load = useCallback(async () => {
    const { data } = await supabase.from('lifecycle_steps').select('id, direction, mode, seq, name, active, is_closing, owner_role').order('seq')
    setRows((data as StepRow[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  const report = (changed: boolean) => setMsg(changed ? (isAdmin ? 'Saved. Bookings are recounted.' : 'Sent to Approvals; it changes once approved.') : 'Nothing changed.')
  const patch = async (id: string, p: Partial<StepRow>) => {
    const { error } = await supabase.from('lifecycle_steps').update(p).eq('id', id)
    if (error) setMsg(error.message)
    else report(true)
    await load()
  }
  /** A renamed step or a new owner waits for the Save bar (Dec 17); Activate, reorder and Add still act at once. */
  const stagedPatch = async (id: string, p: Partial<StepRow>) => {
    const { error } = await supabase.from('lifecycle_steps').update(p).eq('id', id)
    if (error) throw new Error(error.message)
    await load()
    return isAdmin ? 'Bookings are recounted.' : 'Sent to Approvals; it changes once approved.'
  }
  const move = async (list: StepRow[], i: number, dir: -1 | 1) => {
    const a = list[i]
    const b = list[i + dir]
    if (!a || !b) return
    const e1 = await supabase.from('lifecycle_steps').update({ seq: b.seq }).eq('id', a.id)
    const e2 = await supabase.from('lifecycle_steps').update({ seq: a.seq }).eq('id', b.id)
    if (e1.error || e2.error) setMsg((e1.error ?? e2.error)!.message)
    else report(true)
    await load()
  }
  const add = async (direction: 'Import' | 'Export', mode: string | null, list: StepRow[]) => {
    const key = `${direction}|${mode ?? ''}`
    const name = (newName[key] ?? '').trim()
    if (!name) return
    // a new step goes before Closed, which stays last
    const closing = list.find((s) => s.is_closing)
    const seq = closing ? closing.seq : (list[list.length - 1]?.seq ?? 0) + 1
    if (closing) await supabase.from('lifecycle_steps').update({ seq: closing.seq + 1 }).eq('id', closing.id)
    const { error } = await supabase.from('lifecycle_steps').insert({ direction, mode, seq, name })
    if (error) setMsg(error.message)
    else { report(true); setNewName((n) => ({ ...n, [key]: '' })) }
    await load()
  }

  return (
    <SaveScope className="space-y-5">
      <HeroTitle off={!!embedded}><div>
        {/* 20 Dec (page plan): at RKS this is Settings > Lifecycle steps, shown there without the Master Data link and page title */}
        {!embedded && <BackLink to="/master" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Master Data</BackLink>}
        {!embedded && <h1 className="mt-2 text-2xl font-bold">Lifecycle steps</h1>}
        <p className="mt-1 text-sm text-muted">
          The checklist an Export and an Import booking at {brand.shortName} follows. Progress is ticked steps over active steps. A switched-off step leaves the count, and bookings that already ticked it keep the tick.
        </p>
      </div></HeroTitle>
      {msg && <p className="text-xs text-muted">{msg}</p>}

      {rksFinal && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {(['Export', 'Import'] as const).map((d) => (
              <button key={d} type="button" aria-pressed={dir === d} onClick={() => setDir(d)}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${dir === d ? 'border-accent bg-accent-tint text-accent' : 'border-border text-text-2 hover:bg-surface-head'}`}>{d}</button>
            ))}
          </div>
          <MasterExcelButton title="Lifecycle steps" headers={['Direction', 'List', 'Order', 'Step', 'Owner', 'Active', 'Closing step']}
            rows={() => GROUPS.flatMap(({ direction, mode }) => rows.filter((r) => r.direction === direction && (r.mode ?? null) === mode).sort((a, b) => a.seq - b.seq)
              .map((r, i) => [direction, modeLabel(mode), i + 1, r.name, r.owner_role ?? 'Operations', r.active ? 'Yes' : 'No', r.is_closing ? 'Yes' : '']))} disabled={rows.length === 0} />
        </div>
      )}

      {GROUPS.filter((g) => !rksFinal || g.direction === dir).map(({ direction, mode, key }) => {
        const list = rows.filter((r) => r.direction === direction && (r.mode ?? null) === mode).sort((a, b) => a.seq - b.seq)
        if (mode === null && list.length === 0) return null
        return (
          <Card key={key} className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <p className="text-sm font-semibold text-heading">{direction}, {modeLabel(mode)} ({list.filter((s) => s.active).length} active of {list.length})</p>
            </div>
            <ol className="divide-y divide-line">
              {list.map((s, i) => (
                <li key={s.id} className={`flex items-center gap-3 px-4 py-2.5 ${s.active ? '' : 'opacity-60'}`}>
                  <span className="w-6 font-mono text-xs text-muted">{i + 1}</span>
                  <StagedInput className="max-w-sm flex-1" value={s.name} label={`Step name, ${direction} ${modeLabel(mode)}`} persistKey={`step-${s.id}-name`}
                    onSave={(v) => { const name = v.trim(); if (!name) throw new Error('a step needs a name.'); return name === s.name ? undefined : stagedPatch(s.id, { name }) }} />
                  <StagedSelect aria-label="Owner of this step" value={s.owner_role ?? 'Operations'} label={`Owner of ${s.name}`} persistKey={`step-${s.id}-owner`} onSave={(v) => stagedPatch(s.id, { owner_role: v })} className="rounded-input border border-line bg-surface px-2 py-1 text-xs text-heading" title="Who owns this step (shown in the job file's Next action bar)">
                    {['Operations', 'Documentation', 'Finance', 'Admin'].map((o) => <option key={o}>{o}</option>)}
                  </StagedSelect>
                  {s.is_closing && <span className="rounded-badge bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted">closing step</span>}
                  <div className="ml-auto flex items-center gap-1">
                    <button type="button" disabled={i === 0 || s.is_closing} onClick={() => void move(list, i, -1)} className="rounded p-1.5 text-muted hover:bg-surface-2 disabled:opacity-30" title="Move up"><ArrowUp size={14} /></button>
                    <button type="button" disabled={i === list.length - 1 || list[i + 1]?.is_closing || s.is_closing} onClick={() => void move(list, i, 1)} className="rounded p-1.5 text-muted hover:bg-surface-2 disabled:opacity-30" title="Move down"><ArrowDown size={14} /></button>
                    <Button size="sm" variant="ghost" onClick={() => void patch(s.id, { active: !s.active })}>{s.active ? 'Deactivate' : 'Activate'}</Button>
                  </div>
                </li>
              ))}
            </ol>
            <div className="flex items-center gap-2 border-t border-line px-4 py-3">
              <TextInput className="max-w-sm" placeholder={`New ${direction} step`} value={newName[key] ?? ''} onChange={(e) => setNewName((n) => ({ ...n, [key]: e.target.value }))} />
              <Button size="sm" disabled={!(newName[key] ?? '').trim()} className="disabled:opacity-50" onClick={() => void add(direction, mode, list)}><Plus size={13} /> Add step</Button>
            </div>
          </Card>
        )
      })}
    </SaveScope>
  )
}
