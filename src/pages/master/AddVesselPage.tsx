import { useState } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card, CardHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Field, TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { masterSaveError } from '../../lib/masterSaveError'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { VoyageSection } from '../../components/masters/VoyageSection'
import type { VesselRecord } from '../../lib/types'
import { BackLink } from '../../components/ui/BackLink'

type VesselFields = {
  name: string
  code: string
  vesselType: string
  nationality: string
  buildYear: string
  grt: string
  nrt: string
  deadWeight: string
  lengthOverall: string
  beam: string
  summerDraft: string
  winterDraft: string
  noOfTanks: string
  imoCode: string
  owner: string
  masterName: string
  serviceName: string
}

const emptyVessel: VesselFields = {
  name: '',
  code: '',
  vesselType: '',
  nationality: '',
  buildYear: '',
  grt: '',
  nrt: '',
  deadWeight: '',
  lengthOverall: '',
  beam: '',
  summerDraft: '',
  winterDraft: '',
  noOfTanks: '',
  imoCode: '',
  owner: '',
  masterName: '',
  serviceName: '',
}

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


/** Add Vessel — mirrors the legacy "Vessel Master" screen: vessel identity
    fields save as one record first, then Voyage Details (Add New Voyage +
    Voyage List) attach to the saved vessel, same two-phase flow as
    AddPartyPage (branches/persons/documents attach after the party saves). */
export function AddVesselPage() {
  const navigate = useNavigate()
  const [fields, setFields] = useState(emptyVessel)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [vessel, setVessel] = useState<VesselRecord | null>(null)
  const user = useCurrentUser()
  const access = useAccess()
  const canWrite = user?.role === 'admin' || access.can('master.vessels.use')
  const canPropose = !canWrite && access.can('rb.shipment.add_master.use')


  const setField = (k: keyof VesselFields) => (v: string) => setFields((f) => ({ ...f, [k]: v }))

  const handleCreate = async () => {
    if (!fields.name.trim()) {
      setError('Vessel Name is required.')
      return
    }
    // S11: a new vessel needs a valid IMO (7 digits, last digit is the check digit) that is not already in the master
    const imo = fields.imoCode.replace(/\D/g, '')
    if (imo.length !== 7 || [...imo.slice(0, 6)].reduce((a, d, i) => a + Number(d) * (7 - i), 0) % 10 !== Number(imo[6])) {
      setError('Enter a valid 7-digit IMO number. Use "Find this IMO" to look it up.')
      return
    }
    const dup = await supabase.from('vessels').select('name').eq('imo_code', imo).limit(1)
    if (dup.data && dup.data.length > 0) { setError(`IMO ${imo} is already in the master as ${(dup.data[0] as { name: string }).name}.`); return }
    setSaving(true)
    setError(null)
    const row = {
      name: fields.name.trim(),
      code: fields.code.trim() || null,
      vessel_type: fields.vesselType.trim() || null,
      nationality: fields.nationality.trim() || null,
      build_year: fields.buildYear ? Number(fields.buildYear) : null,
      grt: fields.grt ? Number(fields.grt) : null,
      nrt: fields.nrt ? Number(fields.nrt) : null,
      dead_weight: fields.deadWeight ? Number(fields.deadWeight) : null,
      length_overall: fields.lengthOverall ? Number(fields.lengthOverall) : null,
      beam: fields.beam ? Number(fields.beam) : null,
      summer_draft: fields.summerDraft ? Number(fields.summerDraft) : null,
      winter_draft: fields.winterDraft ? Number(fields.winterDraft) : null,
      no_of_tanks: fields.noOfTanks ? Number(fields.noOfTanks) : null,
      imo_code: fields.imoCode.replace(/\D/g, '') || null,
      owner: fields.owner || null,
      master_name: fields.masterName || null,
      service_name: fields.serviceName || null,
    }
    // Someone with the Vessels tick saves directly; someone who may only add to the master (the "Masters: add" tick) saves a vessel that waits for Admin approval.
    const { data, error: err } = canWrite
      ? await supabase.from('vessels').insert(row).select().single()
      : await supabase.rpc('rks_master_add', { p_table: 'vessels', p_values: Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) })
    setSaving(false)
    if (err || !data) {
      setError(await masterSaveError(err, 'Could not create vessel.'))
      return
    }
    setVessel(rowToVessel(data))
  }

  return (
    <div className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/vessels" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Vessels
        </BackLink>
        <h1 className="mt-2 text-2xl font-bold">{vessel ? vessel.name : 'Add New Vessel'}</h1>
        <p className="mt-1 text-sm text-muted">
          {vessel
            ? 'Vessel saved — add its voyage schedule below, or come back and add more later from the vessel detail page.'
            : 'Vessel identity fields save as one record; voyages attach once the vessel is saved.'}
        </p>
      </div></HeroTitle>

      {!vessel ? (
        <>
          <Card>
            <CardHeader title="Vessel Master" />
            <div className="grid grid-cols-1 gap-4 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Vessel Name *">
                <TextInput value={fields.name} onChange={(e) => setField('name')(e.target.value)} />
              </Field>
              <Field label="Vessel Code (Call Sign)">
                <TextInput value={fields.code} onChange={(e) => setField('code')(e.target.value)} />
              </Field>
              <Field label="Vessel Type">
                <TextInput value={fields.vesselType} onChange={(e) => setField('vesselType')(e.target.value)} />
              </Field>
              <Field label="Vessel Nationality">
                <TextInput value={fields.nationality} onChange={(e) => setField('nationality')(e.target.value)} />
              </Field>
              <Field label="Year of Build">
                <TextInput type="number" value={fields.buildYear} onChange={(e) => setField('buildYear')(e.target.value)} />
              </Field>
              <Field label="GRT">
                <TextInput type="number" value={fields.grt} onChange={(e) => setField('grt')(e.target.value)} />
              </Field>
              <Field label="NRT">
                <TextInput type="number" value={fields.nrt} onChange={(e) => setField('nrt')(e.target.value)} />
              </Field>
              <Field label="Dead Weight">
                <TextInput type="number" value={fields.deadWeight} onChange={(e) => setField('deadWeight')(e.target.value)} />
              </Field>
              <Field label="Length Overall">
                <TextInput type="number" value={fields.lengthOverall} onChange={(e) => setField('lengthOverall')(e.target.value)} />
              </Field>
              <Field label="Beam (Width)">
                <TextInput type="number" value={fields.beam} onChange={(e) => setField('beam')(e.target.value)} />
              </Field>
              <Field label="Summer Draft">
                <TextInput type="number" value={fields.summerDraft} onChange={(e) => setField('summerDraft')(e.target.value)} />
              </Field>
              <Field label="Winter Draft">
                <TextInput type="number" value={fields.winterDraft} onChange={(e) => setField('winterDraft')(e.target.value)} />
              </Field>
              <Field label="Number of Tanks">
                <TextInput type="number" value={fields.noOfTanks} onChange={(e) => setField('noOfTanks')(e.target.value)} />
              </Field>
              <Field label="IMO Code *">
                <TextInput value={fields.imoCode} onChange={(e) => setField('imoCode')(e.target.value)} />
                <a className="mt-1 inline-block text-xs text-link hover:underline" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/search?q=${encodeURIComponent(`${fields.name} vessel IMO number`)}`}>Find this IMO</a>
              </Field>
              <Field label="Vessel Owner">
                <TextInput value={fields.owner} onChange={(e) => setField('owner')(e.target.value)} />
              </Field>
              <Field label="Name of the Master">
                <TextInput value={fields.masterName} onChange={(e) => setField('masterName')(e.target.value)} />
              </Field>
              <Field label="Service Name">
                <TextInput value={fields.serviceName} onChange={(e) => setField('serviceName')(e.target.value)} />
              </Field>
            </div>
          </Card>

          {error && <p className="text-sm text-er">{error}</p>}

          <div className="flex justify-end gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:z-30 max-md:border-t max-md:border-line max-md:bg-surface max-md:px-4 max-md:py-3">
            <Button variant="secondary" onClick={() => navigate('/master/vessels')}>Cancel</Button>
            <Button onClick={handleCreate} disabled={saving}>{saving ? 'Saving…' : 'Create Vessel'}</Button>
          </div>
        </>
      ) : (
        <>
          <Card className="p-5"><VoyageSection vesselId={vessel.id} canWrite={canWrite} canPropose={canPropose} /></Card>

          <div className="flex justify-end">
            <Button onClick={() => navigate(`/master/vessels/${vessel.id}`)}>Done</Button>
          </div>
        </>
      )}
    </div>
  )
}
