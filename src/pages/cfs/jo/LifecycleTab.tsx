import { bounceStep } from '../../../lib/touches'
import { useState } from 'react'
import { Check } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { toast } from '../../../components/ui/Toast'
import { playMoment } from '../../../lib/moments'
import { askText } from '../../../components/ui/askText'
import { PHASES, summary, type LcStep } from '../../../lib/cfs/lifecycle'
import { fmtDate } from '../../../lib/cfs/core'
import { Card, Chip, Input, Note } from '../../../components/cfs/ui'

/** The Lifecycle tab (RKS 2215 model): phase headers, steps in time order, a round tick and a planned date per step, one next step per phase,
 *  a fully done phase folds to one line. Steps the data proves tick themselves; a hand tick or untick (with reason) is kept in cfs_jo_steps. */
export function LifecycleTab({ steps, ready, joId, tenant, me, canEdit, onChanged }: { steps: LcStep[]; ready: boolean; joId: string; tenant: string; me: string | null; canEdit: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const sum = summary(steps)
  const save = async (n: number, patch: Record<string, unknown>, what: string) => {
    const { error } = await supabase.from('cfs_jo_steps').upsert({ tenant_id: tenant, job_order_id: joId, step: n, updated_at: new Date().toISOString(), ...patch }, { onConflict: 'job_order_id,step' })
    if (error) { toast(error.message); return false }
    await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: joId, kind: 'lifecycle', detail: what, by_name: me })
    onChanged(); return true
  }
  const tick = async (s: LcStep) => {
    if (s.done) {
      const why = await askText(`Reason for unticking step ${s.no}, ${s.name} (kept in History)`)
      if (!why) return
      if (await save(s.n, { done: false, untick_reason: why, done_at: null, done_by_name: me }, `Unticked ${s.no}. ${s.name}: ${why}`)) toast('Step unticked')
    } else {
      if (await save(s.n, { done: true, done_at: new Date().toISOString(), done_by_name: me, untick_reason: null }, `Ticked ${s.no}. ${s.name}`)) { toast(`Step ${s.no} done`); bounceStep(`fx-step-${s.n}`); if (s.n === 17) playMoment('emptied', 'Container emptied', s.name) }
    }
  }
  const plan = async (s: LcStep, v: string) => { if ((v || null) !== (s.row?.planned_date ?? null) && v !== s.planned) await save(s.n, { planned_date: v || null, done: s.row?.done ?? null }, `Planned date of ${s.no}. ${s.name}: ${v ? fmtDate(v) : 'cleared'}`) }
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1fr_320px]">
      <div className="space-y-4">
        {!ready && <Note tone="amber">Planned dates and hand ticks need the Fedrex database update (SQL 2240). Until then every step ticks from the job order’s own data and nothing here can be changed.</Note>}
        {PHASES.map((p) => {
          const list = steps.filter((s) => s.phase === p.key)
          const counted = list.filter((s) => !s.na && !s.skip)
          const done = counted.filter((s) => s.done).length
          const folded = done === counted.length && !open[p.key]
          const nextN = sum.phaseNext[p.key]?.n
          return (
            <Card key={p.key} title={`${p.key}. ${p.title} (steps ${list[0].no} to ${list.at(-1)!.no})`} right={<span>{done} of {counted.length} done</span>}>
              {folded ? (
                <p className="text-[13px] text-mut">All done. <button type="button" className="font-medium text-acc hover:underline" onClick={() => setOpen({ ...open, [p.key]: true })}>Show steps</button></p>
              ) : (
                <ol className="divide-y divide-line">
                  {list.map((s) => {
                    const now = s.n === nextN
                    return (
                      <li key={s.n} id={`fx-step-${s.n}`} className="grid items-center gap-x-3 gap-y-2 py-3 sm:grid-cols-[28px_minmax(0,1fr)_130px_150px_170px]">
                        <button type="button" data-tick-done={s.done ? '' : undefined} disabled={!ready || !canEdit || (s.auto && s.done) || s.na || s.n === 20} onClick={() => void tick(s)} aria-label={s.done ? `Untick step ${s.no}` : `Tick step ${s.no}`}
                          title={s.auto && s.done ? 'Ticked from the job order’s data' : s.na ? 'Not needed for this job order' : undefined}
                          className={`flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 transition-colors ${s.done ? 'border-acc bg-acc text-accink' : now ? 'border-acc ring-4 ring-accs' : 'border-line'} disabled:cursor-default`}>
                          {s.done && <Check size={13} strokeWidth={3} />}
                        </button>
                        <div className="min-w-0">
                          <b className={`text-[13.5px] ${now ? 'font-semibold text-ink' : s.na ? 'font-normal text-mut' : 'font-medium text-ink'}`}>{s.no}. {s.name}</b>{s.optional && <span className="ml-1.5 text-[12px] text-mut">(optional)</span>}
                          <p className="text-[12px] text-mut">{s.na ? 'Not needed: no dock destuff box on this job order' : s.row?.done === false ? `Unticked by ${s.row.done_by_name ?? 'someone'}: ${s.row.untick_reason}` : s.auto && s.done ? `${s.hint} · ticked from the data` : s.hint}</p>
                        </div>
                        <span><Chip tone="gray" dot={false}>{s.role}</Chip></span>
                        <label className="text-[12px] text-mut">Planned
                          <Input type="date" value={s.planned ?? ''} disabled={!ready || !canEdit || s.done || s.na || s.n === 20} onChange={(e) => void plan(s, e.target.value)} className="mt-0.5 !py-1" />
                        </label>
                        <span className="text-[13px]">{s.na ? '' : s.done ? <span className="font-semibold text-ok">Done{s.doneOn ? ` ${fmtDate(s.doneOn)}` : ''}</span> : s.late ? <Chip tone="red">Late since {fmtDate(s.planned)}</Chip> : now ? <Chip tone="amber">Next</Chip> : ''}</span>
                      </li>
                    )
                  })}
                </ol>
              )}
            </Card>
          )
        })}
      </div>
      <Card title="How this tab works">
        <ul className="list-disc space-y-2 pl-4 text-[13px] leading-relaxed text-ink">
          <li>The steps of the agreed process flow, in the same order, in five phases.</li>
          <li>Each step has its own planned date (future allowed) and a separate tick. A late step turns red and shows in the bell.</li>
          <li>Steps tick themselves from the job order: mail to the CFS, port-in, CFS IN and CFS OUT dates, invoice, payment and NOC.</li>
          <li>Unticking asks for a reason and is kept in History.</li>
          <li>The ship at the top moves with each tick: {sum.done} of {sum.total} done.</li>
        </ul>
      </Card>
    </div>
  )
}
