import { useEffect, useState } from 'react'
import { ArrowRight, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { listFiles } from '../../lib/ffDocs'
import { missingForStep } from '../../lib/docChecklist'
import { fmtDate } from '../../lib/dates'
import type { FfShipment } from '../../lib/types'

/**
 * The sticky "Next action" bar of the job file (E1.1): the lowest lifecycle step not yet done, who owns it, how long the job has been
 * waiting, and any document that step still needs. It reads the same step list and ticks as the Lifecycle tab, so the two always agree.
 * The owner of each step is set in Master Data > Lifecycle steps.
 */
interface Step { id: string; direction: string; seq: number; name: string; code?: string; optional?: boolean; active: boolean; owner_role: string | null }
const istDate = (v: string | number | Date) => new Date(v).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

export function NextActionBar({ shipment, cancelled, onOpenLifecycle }: { shipment: FfShipment; cancelled: boolean; onOpenLifecycle?: () => void }) {
  const [step, setStep] = useState<Step | null | undefined>(undefined)
  const [missing, setMissing] = useState<string[]>([])
  const [lastOn, setLastOn] = useState<string | null>(null)

  useEffect(() => {
    const id = shipment.dbId
    const type = shipment.bookingType
    if (!id || !type) { setStep(null); return }
    let live = true
    void (async () => {
      const [{ data: st }, { data: tk }] = await Promise.all([
        supabase.rpc('ff_steps_for', { p_ff: id }),
        supabase.from('ff_lifecycle_ticks').select('step_id, done_on, direction, unticked_at').eq('ff_shipment_id', id).is('unticked_at', null),
      ])
      if (!live) return
      const ticks = ((tk as { step_id: string; done_on: string; direction: string }[]) ?? []).filter((t) => t.direction === type)
      const done = new Set(ticks.map((t) => t.step_id))
      const next = ((st as Step[]) ?? []).filter((s) => s.active && !s.optional).sort((a, b) => a.seq - b.seq).find((s) => !done.has(s.id)) ?? null
      setStep(next)
      setLastOn(ticks.map((t) => t.done_on).sort().pop() ?? null)
      if (next) {
        const files = await listFiles(id)
        if (live) setMissing(missingForStep(next.code, shipment, files).map((m) => m.label))
      } else setMissing([])
    })()
    return () => { live = false }
  // the step list is re-read whenever a step is ticked (the shipment's tick count changes)
  }, [shipment.dbId, shipment.bookingType, shipment.lcDone, shipment.lcTotal]) // eslint-disable-line react-hooks/exhaustive-deps

  if (cancelled) return <Bar tone="red" icon={<AlertTriangle size={15} />} title="This booking is cancelled" detail="Nothing more to do here." />
  if (!shipment.bookingType) return <Bar tone="amber" icon={<AlertTriangle size={15} />} title="Next action: choose Import or Export" detail="The lifecycle starts once the booking type is set (Shipment details, Edit)." owner="Operations" />
  if (step === undefined) return null
  if (step === null) return <Bar tone="green" icon={<CheckCircle2 size={15} />} title="Every lifecycle step is done" detail={lastOn ? `Last step ticked on ${fmtDate(lastOn)}.` : ''} />

  const since = lastOn ?? (shipment.createdAt ? istDate(shipment.createdAt) : null)
  const days = since ? Math.max(0, Math.round((new Date(istDate(Date.now())).getTime() - new Date(since).getTime()) / 86400000)) : null
  return (
    <Bar
      tone={days !== null && days >= 7 ? 'amber' : 'blue'}
      icon={<ArrowRight size={15} />}
      title={`Next action: ${step.name}`}
      owner={step.owner_role ?? 'Operations'}
      detail={[
        days !== null ? `Waiting ${days} day${days === 1 ? '' : 's'}${since ? ` since ${fmtDate(since)}` : ''}` : '',
        missing.length ? `Needs first: ${missing.join(', ')}` : '',
      ].filter(Boolean).join(' · ')}
      action={onOpenLifecycle ? { label: 'Open lifecycle', run: onOpenLifecycle } : undefined}
    />
  )
}

const TONES = { blue: 'border-[#BFDBFE] bg-[#EFF6FF] text-in dark:border-line dark:bg-surface-2 dark:text-heading', amber: 'border-[#FDE68A] bg-[#FFFBEB] text-wa', red: 'border-[#FECACA] bg-[#FEF2F2] text-er', green: 'border-[#BBF7D0] bg-[#F0FDF4] text-ok' }
function Bar({ tone, icon, title, detail, owner, action }: { tone: keyof typeof TONES; icon: React.ReactNode; title: string; detail?: string; owner?: string; action?: { label: string; run: () => void } }) {
  return (
    <div role="status" aria-label="Next action" className={`sticky top-0 z-20 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:top-auto max-md:rounded-none max-md:border-x-0 max-md:py-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-btn border px-4 py-2.5 text-sm shadow-card ${TONES[tone]}`}>
      <span className="flex items-center gap-2 font-semibold">{icon}{title}</span>
      {owner && <span className="max-md:hidden rounded-badge bg-white/70 px-2 py-0.5 text-[11px] font-semibold dark:bg-black/30 dark:text-heading">Owner: {owner}</span>}
      {detail && <span className="text-xs max-md:hidden">{detail}</span>}
      {action && <button onClick={action.run} className="ml-auto text-xs font-semibold underline">{action.label}</button>}
    </div>
  )
}
