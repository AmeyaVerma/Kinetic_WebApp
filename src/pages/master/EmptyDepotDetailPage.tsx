import { useEffect, useState } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { FieldPill } from '../../components/ui/Field'
import { EditableTextPill } from '../../components/ui/EditableTextPill'
import { CountryPill } from '../../components/ui/GeoPicker'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { SaveScope, savedRows } from '../../components/ui/SaveScope'
import type { EmptyDepotRecord } from '../../lib/types'
import { Loading } from '../../components/ui/Loading'
import { BackLink } from '../../components/ui/BackLink'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToEmptyDepot(row: any): EmptyDepotRecord {
  return { id: row.id, name: row.name, code: row.code, city: row.city, country: row.country, createdAt: row.created_at }
}

export function EmptyDepotDetailPage() {
  const { id } = useParams<{ id: string }>()
  const user = useCurrentUser()
  const viewAsRole = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAsRole ?? user?.role) === 'admin'

  const [depot, setDepot] = useState<EmptyDepotRecord | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!id) return
    setLoading(true)
    supabase
      .from('empty_depots')
      .select('*')
      .eq('id', id)
      .single()
      .then(({ data }) => {
        if (data) setDepot(rowToEmptyDepot(data))
        setLoading(false)
      })
  }, [id])

  async function updateField(field: keyof EmptyDepotRecord, value: string) {
    if (!depot) return
    const parsed = value === '' ? null : value
    savedRows(await supabase.from('empty_depots').update({ [field]: parsed }).eq('id', depot.id).select('id'))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setDepot((d) => (d ? ({ ...d, [field]: parsed } as any) : d))
  }

  const text = (label: string, field: keyof EmptyDepotRecord, value: string | null) =>
    isAdmin ? (
      <EditableTextPill label={label} value={value ?? ''} onChange={(v) => updateField(field, v)} />
    ) : (
      <FieldPill label={label} value={value ?? ''} />
    )

  if (loading || !depot) {
    return (
      <div className="space-y-5">
        <BackLink to="/master/containers/empty-depots" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Empty Depots
        </BackLink>
        <Card className="flex h-40 items-center justify-center">
          <div className="text-sm text-muted">{loading ? <Loading rows={2} /> : 'Empty depot not found.'}</div>
        </Card>
      </div>
    )
  }

  return (
    <SaveScope className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/containers/empty-depots" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Empty Depots
        </BackLink>
        <h1 className="mt-2 text-2xl font-bold">{depot.name}</h1>
        {!isAdmin && (
          <p className="mt-1 text-xs text-muted">Fields are read-only here — only an Admin can edit depot details.</p>
        )}
      </div></HeroTitle>

      <Card className="p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {text('Code', 'code', depot.code)}
          {text('City', 'city', depot.city)}
          {isAdmin ? <CountryPill value={depot.country} onChange={(v) => updateField('country', v)} /> : <FieldPill label="Country" value={depot.country ?? ''} />}
        </div>
      </Card>
    </SaveScope>
  )
}
