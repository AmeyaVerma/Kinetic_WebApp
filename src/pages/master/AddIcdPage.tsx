import { useState } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card, CardHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Field, TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { masterSaveError } from '../../lib/masterSaveError'
import { CountrySelect } from '../../components/ui/GeoPicker'
import { BackLink } from '../../components/ui/BackLink'

/** Add ICD — a single-phase form (no nested children, unlike Sea Ports). */
export function AddIcdPage() {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [locode, setLocode] = useState('')
  const [city, setCity] = useState('')
  const [country, setCountry] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleCreate = async () => {
    if (!name.trim()) {
      setError('ICD name is required.')
      return
    }
    setSaving(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('icds')
      .insert({
        name: name.trim(),
        code: code.trim() || null,
        locode: locode.trim().toUpperCase() || null,
        city: city.trim() || null,
        country: country.trim() || null,
      })
      .select()
      .single()
    setSaving(false)
    if (err || !data) {
      setError(await masterSaveError(err, 'Could not create ICD.', { table: 'icds', code }))
      return
    }
    navigate(`/master/ports/icds/${data.id}`)
  }

  return (
    <div className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/ports/icds" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> ICDs
        </BackLink>
        <h1 className="mt-2 text-2xl font-bold">Add ICD</h1>
      </div></HeroTitle>

      <Card>
        <CardHeader title="ICD details" />
        <div className="grid grid-cols-1 gap-4 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="ICD Name *">
            <TextInput value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Code">
            <TextInput value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="LOCODE">
            <TextInput value={locode} onChange={(e) => setLocode(e.target.value)} />
          </Field>
          <Field label="City">
            <TextInput value={city} onChange={(e) => setCity(e.target.value)} />
          </Field>
          <Field label="Country">
            <CountrySelect value={country} onChange={setCountry} />
          </Field>
        </div>
      </Card>

      {error && <p className="text-sm text-er">{error}</p>}

      <div className="flex justify-end gap-2 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] max-md:z-30 max-md:border-t max-md:border-line max-md:bg-surface max-md:px-4 max-md:py-3">
        <Button variant="secondary" onClick={() => navigate('/master/ports/icds')}>Cancel</Button>
        <Button onClick={handleCreate} disabled={saving}>{saving ? 'Saving…' : 'Create ICD'}</Button>
      </div>
    </div>
  )
}
