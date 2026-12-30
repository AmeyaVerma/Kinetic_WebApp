import { useEffect, useState } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { isUuid } from '../../lib/uuid'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { FieldPill } from '../../components/ui/Field'
import { EditableTextPill } from '../../components/ui/EditableTextPill'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { SaveScope, savedRows } from '../../components/ui/SaveScope'
import type { VesselRecord } from '../../lib/types'
import { Loading } from '../../components/ui/Loading'
import { useAccess } from '../../lib/access'
import { MasterExtras, VESSEL_EXTRAS } from '../../components/masters/MasterExtras'
import { VoyageSection } from '../../components/masters/VoyageSection'
import { MasterDeleteButton } from '../../components/masters/MasterDeleteButton'
import { BackLink } from '../../components/ui/BackLink'


// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToVessel(row: any): VesselRecord {
  return {
    id: row.id,
    legacyId: row.legacy_id,
    name: row.name,
    code: row.code,
    vesselType: row.vessel_type,
    nationality: row.nationality,
    buildYear: row.build_year,
    grt: row.grt === null ? null : Number(row.grt),
    nrt: row.nrt === null ? null : Number(row.nrt),
    deadWeight: row.dead_weight === null ? null : Number(row.dead_weight),
    lengthOverall: row.length_overall === null ? null : Number(row.length_overall),
    beam: row.beam === null ? null : Number(row.beam),
    summerDraft: row.summer_draft === null ? null : Number(row.summer_draft),
    winterDraft: row.winter_draft === null ? null : Number(row.winter_draft),
    noOfTanks: row.no_of_tanks,
    imoCode: row.imo_code,
    owner: row.owner,
    masterName: row.master_name,
    serviceName: row.service_name,
    createdAt: row.created_at,
  }
}

const NUMERIC_FIELDS = new Set([
  'buildYear', 'grt', 'nrt', 'deadWeight', 'lengthOverall', 'beam', 'summerDraft', 'winterDraft', 'noOfTanks',
])

/** Master Data → Vessels detail. Fetched live from Supabase by id (not
    from a preloaded store array — see VesselsMasterPage for why) along
    with that vessel's voyage schedule (vessel_voyages, read-only here). */
export function VesselDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? user?.role) === 'admin'
  const access = useAccess()
  const canWrite = isAdmin || access.can('master.vessels.use')
  const canPropose = !canWrite && access.can('rb.shipment.add_master.use')

  const [vessel, setVessel] = useState<VesselRecord | null>(null)
  const [loading, setLoading] = useState(true)


  useEffect(() => {
    if (!id) return
    if (!isUuid(id)) { setLoading(false); return }
    setLoading(true)
    Promise.all([
      supabase.from('vessels').select('*').eq('id', id).single(),
    ]).then(([vRes]) => {
      if (vRes.data) setVessel(rowToVessel(vRes.data))
      setLoading(false)
    })
  }, [id])

  async function updateField(field: keyof VesselRecord, value: string) {
    if (!vessel) return
    const column = String(field).replace(/([A-Z])/g, '_$1').toLowerCase()
    const isNumeric = NUMERIC_FIELDS.has(field)
    const parsed = value === '' ? null : isNumeric ? Number(value) : value
    if (isNumeric && parsed !== null && Number.isNaN(parsed)) throw new Error('type a number.')
    savedRows(await supabase.from('vessels').update({ [column]: parsed }).eq('id', vessel.id).select('id'))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setVessel((v) => (v ? ({ ...v, [field]: parsed } as any) : v))
  }

  const text = (label: string, field: keyof VesselRecord, value: string | number | null) =>
    canWrite ? (
      <EditableTextPill label={label} value={value === null ? '' : String(value)} onChange={(v) => updateField(field, v)} />
    ) : (
      <FieldPill label={label} value={value === null ? '' : String(value)} />
    )

  if (loading || !vessel) {
    return (
      <div className="space-y-5">
        <BackLink to="/master/vessels" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Vessels
        </BackLink>
        <Card className="flex h-40 items-center justify-center">
          <div className="text-sm text-muted">{loading ? <Loading rows={2} /> : 'Vessel not found.'}</div>
        </Card>
      </div>
    )
  }

  return (
    <SaveScope className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/vessels" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Vessels
        </BackLink>
        <h1 className="mt-2 text-2xl font-bold">{vessel.name}</h1>
        <p className="mt-1 font-mono text-xs text-muted">
          {[vessel.code, vessel.imoCode && `IMO ${vessel.imoCode}`].filter(Boolean).join(' · ') || '—'}
        </p>
        {!canWrite && (
          <p className="mt-1 text-xs text-muted">Fields are read-only here. Ask an Admin to tick Vessels and voyages for you to edit vessel details.</p>
        )}
        <div className="mt-2"><MasterDeleteButton table="vessels" id={vessel.id} name={vessel.name} onDone={() => navigate('/master/vessels')} /></div>
      </div></HeroTitle>

      <Card className="p-5">
        <div className="space-y-5">
          <section>
            <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Identity</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {text('Code', 'code', vessel.code)}
              {text('IMO Code', 'imoCode', vessel.imoCode)}
              {text('Vessel Type', 'vesselType', vessel.vesselType)}
              {text('Nationality', 'nationality', vessel.nationality)}
              {text('Build Year', 'buildYear', vessel.buildYear)}
            </div>
          </section>

          <section>
            <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Specification</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {text('GRT', 'grt', vessel.grt)}
              {text('NRT', 'nrt', vessel.nrt)}
              {text('Dead Weight', 'deadWeight', vessel.deadWeight)}
              {text('Length Overall', 'lengthOverall', vessel.lengthOverall)}
              {text('Beam', 'beam', vessel.beam)}
              {text('Summer Draft', 'summerDraft', vessel.summerDraft)}
              {text('Winter Draft', 'winterDraft', vessel.winterDraft)}
              {text('No. of Tanks', 'noOfTanks', vessel.noOfTanks)}
            </div>
          </section>

          <section>
            <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Ownership & Service</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {text('Owner', 'owner', vessel.owner)}
              {text('Master Name', 'masterName', vessel.masterName)}
              {text('Service Name', 'serviceName', vessel.serviceName)}
            </div>
          </section>

          <section><p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-muted">Tracking</p><MasterExtras table="vessels" id={vessel.id} fields={VESSEL_EXTRAS} canEdit={canWrite} /></section>

          <VoyageSection vesselId={vessel.id} canWrite={canWrite} canPropose={canPropose} />
        </div>
      </Card>
    </SaveScope>
  )
}
