import { useEffect, useState } from 'react'
import { useAccess } from '../../lib/access'
import { FileText } from 'lucide-react'
import { Card } from '../ui/Card'
import { TextInput, Textarea, Select } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import type { Booking } from '../../lib/types'
import { useFieldBinding } from './BookingEditContext'
import { igmDateProblem, igmNoProblem } from '../../lib/igmDue'
import { todayIst } from '../rks-booking/ui'
import { MasterPicker as SharedMasterPicker } from '../masters/MasterPicker'
import {
  fieldsForSection,
  type BookingSection,
  type BookingDocumentFieldSpec,
} from '../../lib/bookingDocumentFields'

/** A short line under the IGM boxes; the save itself is not stopped. */
const igmSays = (key: string, v: unknown): string | null => (key === 'igmNo' ? igmNoProblem(String(v ?? '')) : key === 'igmDate' ? igmDateProblem(String(v ?? ''), todayIst()) : null)

/**
 * The booking fields that exist so the generated documents have something to
 * read.
 *
 * These sit inside the booking's own tabs rather than on the documents,
 * because a document never holds its own copy of a value. A blank here is
 * why a document prints a blank — which is the point: the gap is visible on
 * the booking, where someone can fix it, instead of being quietly typed onto
 * one PDF and missing from the next.
 */
export function DocumentFieldsSection({
  booking,
  section,
  title = 'Document details',
  bare = false,
}: {
  booking: Booking
  section: BookingSection
  title?: string
  /** Kinetic NVOCC (18 Dec): the fields only, no card or heading, so they sit inside the card of the details they belong to
      (one place per detail, no separate "...for documents" card). Default: the card as before. */
  bare?: boolean
}) {
  const update = useDataStore((s) => s.updateBookingDocumentField)
  const user = useCurrentUser()
  const access = useAccess()
  const canEdit = access.can('kb.documents.use') || access.can('rb.documents.use') || access.can('kf.documents.use')

  // Joins the booking-wide Edit/Save session: while an Admin is editing,
  // changes here collect in the same draft and are written by one Save.
  const binding = useFieldBinding(booking, (field, _label, value) =>
    update(booking.id, field as Parameters<typeof update>[1], value, user?.name ?? 'Ops'),
  )

  const fields = fieldsForSection(section, booking.direction)
  const needsMasters = fields.some((f) =>
    f.widget === 'depot' || f.widget === 'surveyor' || f.widget === 'cha',
  )

  const [masters, setMasters] = useState<{
    depots: { id: string; name: string }[]
    surveyors: { id: string; name: string }[]
    chas: { id: string; name: string }[]
  }>({ depots: [], surveyors: [], chas: [] })

  useEffect(() => {
    if (!needsMasters) return
    let live = true
    Promise.all([
      supabase.from('empty_depots').select('id, name').order('name'),
      supabase.from('surveyors').select('id, name').order('name'),
      supabase.from('chas').select('id, name').order('name'),
    ]).then(([d, s, c]) => {
      if (!live) return
      setMasters({
        depots: (d.data as { id: string; name: string }[]) ?? [],
        surveyors: (s.data as { id: string; name: string }[]) ?? [],
        chas: (c.data as { id: string; name: string }[]) ?? [],
      })
    })
    return () => {
      live = false
    }
  }, [needsMasters])

  if (fields.length === 0) return null

  const valueOf = (f: BookingDocumentFieldSpec) => binding.value(f.key)

  const commit = (f: BookingDocumentFieldSpec, value: string) => {
    binding.commit(f.key, f.label, value)
  }

  const optionsFor = (f: BookingDocumentFieldSpec) => {
    if (f.widget === 'depot') return masters.depots
    if (f.widget === 'surveyor') return masters.surveyors
    if (f.widget === 'cha') return masters.chas
    return []
  }

  const masterNameFor = (f: BookingDocumentFieldSpec) =>
    f.widget === 'depot' ? 'depots' : f.widget === 'surveyor' ? 'surveyors' : 'CHAs'

  const isMasterWidget = (f: BookingDocumentFieldSpec) =>
    f.widget === 'depot' || f.widget === 'surveyor' || f.widget === 'cha'

  const tableFor = (f: BookingDocumentFieldSpec) =>
    f.widget === 'depot' ? 'empty_depots' : f.widget === 'surveyor' ? 'surveyors' : 'chas'

  const masterKeyFor = (f: BookingDocumentFieldSpec) =>
    f.widget === 'depot' ? 'depots' : f.widget === 'surveyor' ? 'surveyors' : 'chas'

  /** A record created from inside the booking joins the list immediately,
      so the person can carry on rather than losing their place. */
  const addMaster = (f: BookingDocumentFieldSpec, rec: { id: string; name: string }) => {
    const key = masterKeyFor(f) as 'depots' | 'surveyors' | 'chas'
    setMasters((m) => ({
      ...m,
      [key]: [...m[key], rec].sort((a, b) => a.name.localeCompare(b.name)),
    }))
  }

  const fieldCell = (f: BookingDocumentFieldSpec) => (
          <label key={f.key} className="space-y-1">
            <span className="block font-mono text-[10px] uppercase tracking-wide text-muted">
              {f.label}
            </span>

            {isMasterWidget(f) ? (
              <MasterPicker
                value={valueOf(f)}
                options={optionsFor(f)}
                table={tableFor(f)}
                noun={masterNameFor(f)}
                disabled={!canEdit || !binding.canType}
                onChange={(v) => commit(f, v)}
                onCreated={(rec) => addMaster(f, rec)}
              />
            ) : f.widget === 'select' ? (
              <Select
                value={valueOf(f)}
                disabled={!canEdit || !binding.canType}
                onChange={(e) => commit(f, e.target.value)}
              >
                <option value="">— not set —</option>
                {(f.options ?? []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </Select>
            ) : f.widget === 'textarea' ? (
              // Controlled while editing so Cancel visibly reverts the field;
              // uncontrolled otherwise, where a blur-commit is still right for
              // the approval path.
              binding.editing ? (
                <Textarea
                  key={'edit-' + f.key}
                  rows={3}
                  value={valueOf(f)}
                  disabled={!canEdit || !binding.canType}
                  onChange={(e) => commit(f, e.target.value)}
                />
              ) : (
                <Textarea
                  key={'view-' + f.key}
                  rows={3}
                  defaultValue={valueOf(f)}
                  disabled={!canEdit || !binding.canType}
                  onBlur={(e) => commit(f, e.target.value)}
                />
              )
            ) : (
              binding.editing ? (
                <TextInput
                  key={'edit-' + f.key}
                  type={f.widget === 'date' ? 'date' : f.widget === 'number' ? 'number' : 'text'}
                  value={valueOf(f)}
                  disabled={!canEdit || !binding.canType}
                  onChange={(e) => commit(f, e.target.value)}
                />
              ) : (
                <TextInput
                  key={'view-' + f.key}
                  type={f.widget === 'date' ? 'date' : f.widget === 'number' ? 'number' : 'text'}
                  defaultValue={valueOf(f)}
                  disabled={!canEdit || !binding.canType}
                  onBlur={(e) => commit(f, e.target.value)}
                />
              )
            )}

            {igmSays(f.key, valueOf(f)) && <span className="block text-[12px] font-medium text-wa" role="status">{igmSays(f.key, valueOf(f))}</span>}
            <span className="block text-[10px] text-muted">{f.usedBy}</span>
          </label>
  )

  const grid = (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((f) => fieldCell(f))}
      </div>
  )
  if (bare) return grid

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start gap-2">
        <FileText size={15} className="mt-0.5 text-muted" />
        <div>
          <h3 className="font-display text-sm">{title}</h3>
          <p className="text-xs text-muted">
            Printed on the generated documents. A blank here prints as a blank
            on the document.
          </p>
        </div>
      </div>

      {grid}
    </Card>
  )
}

/**
 * A master-data picker that can also create the record it is missing.
 *
 * Siddharth's instruction for CHAs was "add while making an import booking" —
 * these lists get filled as the work happens, not in a setup phase before it.
 * Sending someone to Master Data mid-booking loses their place, and an empty
 * list used to be a dead end with nothing but a link away from the page.
 */
function MasterPicker({
  value,
  options,
  table,
  noun,
  disabled,
  onChange,
  onCreated,
}: {
  value: string
  options: { id: string; name: string }[]
  table: 'empty_depots' | 'surveyors' | 'chas'
  noun: string
  disabled?: boolean
  onChange: (v: string) => void
  onCreated: (rec: { id: string; name: string }) => void
}) {
  // Siddharth, 21 Dec ("make Kinetic match RKS ... add to master from the field"): the shared RKS picker, so this field types ahead
  // (close matches first) and adds a missing depot, surveyor or CHA the same way as every other master field on a booking.
  const [note, setNote] = useState('')
  const key = table === 'empty_depots' ? 'empty_yard' : table === 'surveyors' ? 'surveyor' : 'cha'
  const current = options.find((o) => o.id === value)
  return (
    <div className="space-y-1">
      <SharedMasterPicker master={key} value={current?.name ?? ''} disabled={disabled} placeholder={`Search or add a ${noun.replace(/s$/, '')}`}
        onPick={(p) => {
          if (!p.id) { setNote(`${p.name} waits for an Admin's approval. Pick it here once it is approved.`); return }
          setNote('')
          if (!options.some((o) => o.id === p.id)) onCreated({ id: p.id, name: p.name })
          onChange(p.id)
        }}
        onClear={() => { setNote(''); onChange('') }} />
      {note && <p className="text-[11px] text-amber-600">{note}</p>}
    </div>
  )
}

