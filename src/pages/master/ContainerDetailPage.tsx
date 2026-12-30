import { useEffect } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useParams, Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { FieldPill } from '../../components/ui/Field'
import { SaveScope } from '../../components/ui/SaveScope'
import { StagedSelect, StagedTextarea } from '../../components/ui/Staged'
import { EditableTextPill } from '../../components/ui/EditableTextPill'
import { EditableDateOnlyPill } from '../../components/ui/EditableDatePill'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { CONTAINER_OP_STATUSES, CONTAINER_REPORT_LOCATIONS } from '../../lib/types'
import type { ContainerRecord } from '../../lib/types'
import { Loading } from '../../components/ui/Loading'
import { useKlMoney } from '../../lib/klMoney'
import { BackLink } from '../../components/ui/BackLink'

export function ContainerDetailPage() {
  const { containerNo } = useParams<{ containerNo: string }>()
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? user?.role) === 'admin'
  const { containers, fetchContainers } = useDataStore()

  const container = containers.find((c) => c.containerNo === containerNo)

  useEffect(() => {
    if (containers.length === 0) fetchContainers()
  }, [containers.length, fetchContainers])

  if (!container) {
    return (
      <div className="space-y-5">
        <BackLink to="/master/containers/fleet" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Container
        </BackLink>
        <Card className="flex h-40 items-center justify-center">
          <div className="text-sm text-muted">{containers.length === 0 ? <Loading rows={2} /> : 'Container not found.'}</div>
        </Card>
      </div>
    )
  }

  return (
    <SaveScope className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/containers/fleet" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Container
        </BackLink>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <h1 className="font-mono text-2xl font-bold">{container.containerNo}</h1>
          {container.status && (
            <span className="rounded-badge bg-oks px-2 py-0.5 text-[10px] font-semibold text-[#059669]">
              {container.status}
            </span>
          )}
        </div>
        <p className="mt-1 font-mono text-xs text-muted">
          {container.size?.replace(/\s*FT\b/i, "'")} {container.containerType} · ISO {container.isoType}
        </p>
        <Link to={`/fleet/${encodeURIComponent(container.containerNo)}`} className="mt-1 inline-block text-xs font-medium text-link hover:underline">State and move history are on Fleet</Link>
        {!isAdmin && (
          <p className="mt-1 text-xs text-muted">Fields are read-only here — only an Admin can edit container details.</p>
        )}
      </div></HeroTitle>

      <Card className="p-5">
        <OverviewTab container={container} isAdmin={isAdmin} actor={user?.name ?? 'Admin'} />
      </Card>
    </SaveScope>
  )
}

function OverviewTab({ container: c, isAdmin, actor }: { container: ContainerRecord; isAdmin: boolean; actor: string }) {
  const { seesProfit } = useKlMoney()
  const { updateContainer } = useDataStore()

  const set = (field: keyof ContainerRecord) => (v: string) => updateContainer(c.id, field, v, actor)

  const text = (label: string, field: keyof ContainerRecord, value: string | number | null) =>
    isAdmin ? (
      <EditableTextPill label={label} value={value === null ? '' : String(value)} onChange={set(field)} />
    ) : (
      <FieldPill label={label} value={value === null ? '' : String(value)} />
    )

  const date = (label: string, field: keyof ContainerRecord, value: string | null) =>
    isAdmin ? (
      <EditableDateOnlyPill label={label} value={value ?? ''} onChange={set(field)} />
    ) : (
      <FieldPill label={label} value={value ?? ''} />
    )

  const select = (
    label: string,
    field: keyof ContainerRecord,
    value: string | null,
    options: { value: string; label: string }[],
  ) => {
    const currentLabel = options.find((o) => o.value === value)?.label ?? ''
    return isAdmin ? (
      <label className="block rounded-btn border border-line bg-surface-2/60 px-3 py-2 focus-within:border-primary">
        <p className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</p>
        <StagedSelect
          label={label}
          value={value ?? ''}
          onSave={set(field)}
          className="mt-0.5 w-full bg-transparent text-[13px] text-heading focus:outline-none"
        >
          <option value="" className="bg-white text-[#0F172A]">—</option>
          {options.map((o) => (
            <option key={o.value} value={o.value} className="bg-white text-[#0F172A]">
              {o.label}
            </option>
          ))}
        </StagedSelect>
      </label>
    ) : (
      <FieldPill label={label} value={currentLabel} />
    )
  }

  return (
    <div className="space-y-5">
      <section>
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Location & Status</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FieldPill label="Old status (moves set the state now)" value={c.status ?? ''} />
          {date('Last Activity Date', 'lastActivityDate', c.lastActivityDate)}
          {text('Port', 'port', c.port)}
          {text('Depot', 'depot', c.depot)}
          {text('Principal', 'principal', c.principal)}
          {text('Owner', 'owner', c.owner)}
          {text('Hire Status', 'hireStatus', c.hireStatus)}
          {text('Free Days', 'freeDays', c.freeDays)}
          {select('Report Location', 'reportLocation', c.reportLocation, CONTAINER_REPORT_LOCATIONS)}
          {select('Op Status', 'opStatus', c.opStatus, CONTAINER_OP_STATUSES)}
        </div>
      </section>

      <section>
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Fleet register</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {text('Year of manufacture', 'manufactureYear', c.manufactureYear)}
          <FieldPill label="Age (years)" value={c.manufactureYear ? String(new Date().getFullYear() - c.manufactureYear) : ''} />
          {text('Last cargo', 'lastCargo', c.lastCargo)}
          {text('Plate number', 'plateNo', c.plateNo)}
          {date('Inspection due', 'inspectionDue', c.inspectionDue)}
          {date('On-hire date (leased box)', 'onHireDate', c.onHireDate)}
          {date('Off-hire date (leased box)', 'offHireDate', c.offHireDate)}
          {/* P1: per diem is a lease cost, Admin only */}
          {seesProfit && text('Per-diem per day', 'perDiem', c.perDiem)}
          {seesProfit && text('Per-diem currency', 'perDiemCurrency', c.perDiemCurrency)}
        </div>
      </section>

      <section>
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Specification</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {text('Size', 'size', c.size)}
          {text('Type', 'containerType', c.containerType)}
          {text('ISO Type', 'isoType', c.isoType)}
          {text('Max Gross Wt', 'maxGrossWt', c.maxGrossWt)}
          {text('Tare Weight', 'tareWeight', c.tareWeight)}
          {text('Capacity', 'capacity', c.capacity)}
        </div>
      </section>

      <section>
        <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Remarks</p>
        {isAdmin ? (
          <StagedTextarea label="Remarks" value={c.remarks ?? ''} onSave={(v) => updateContainer(c.id, 'remarks', v, actor)} />
        ) : (
          <div className="rounded-btn border border-line bg-surface-2/60 px-3 py-2">
            <p className="text-[13px] text-body">{c.remarks || <span className="text-muted">—</span>}</p>
          </div>
        )}
      </section>
    </div>
  )
}
