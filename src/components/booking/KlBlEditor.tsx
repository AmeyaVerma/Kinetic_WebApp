import { useEffect, useState } from 'react'
import { PencilLine, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { Button } from '../ui/Button'
import { Field, TextInput, Textarea } from '../ui/Field'
import type { BlEdits } from '../../lib/pdf/klBlEdits'

/** Fixed-width text so line breaks look as they print. */
const MONO = { fontFamily: 'ui-monospace, monospace', fontSize: 12 }

type Box = NonNullable<BlEdits['boxes']>[number]

const TEXT_FIELDS: { key: 'consignor' | 'consignee' | 'notifyAddress' | 'description'; label: string; rows: number; help?: string }[] = [
  { key: 'consignor', label: 'Shipper', rows: 5 },
  { key: 'consignee', label: 'Consignee', rows: 5, help: 'Type TO ORDER, or TO ORDER OF and the bank, exactly as it should print.' },
  { key: 'notifyAddress', label: 'Notify party', rows: 5 },
  { key: 'description', label: 'Description of goods', rows: 12, help: 'The goods column as it prints: count, SAID TO CONTAIN, goods, HS codes and clauses. Blank lines stay.' },
]

/**
 * Edit the BL's own text (Siddharth, 21 Dec: shipper, consignee, notify party, description and containers editable on the
 * BL, so TO ORDER OF and the like can be typed). Starts from what prints from the booking. Saved on this BL only; the
 * booking is not changed. Locked once the BL is issued: changes then go through an amendment.
 */
export function KlBlEditor({
  defaults,
  edits,
  disabled,
  onSave,
}: {
  /** What each field prints from the booking. */
  defaults: Required<BlEdits>
  /** What is saved on the BL now. */
  edits: BlEdits
  disabled: boolean
  /** null clears every edit, so the BL prints from the booking again. */
  onSave: (next: BlEdits | null) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Required<BlEdits>>({ ...defaults, ...edits } as Required<BlEdits>)
  const [saving, setSaving] = useState(false)
  const edited = Object.keys(edits).length > 0

  // Reload when the saved edits or the booking change underneath, unless the form is open.
  const key = JSON.stringify([defaults, edits])
  useEffect(() => {
    if (!open) setDraft({ ...defaults, ...edits } as Required<BlEdits>)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const setBox = (i: number, patch: Partial<Box>) =>
    setDraft((d) => ({ ...d, boxes: d.boxes.map((b, j) => (j === i ? { ...b, ...patch } : b)) }))

  const save = async () => {
    // Keep only what differs from the booking, so a later change on the booking still reaches the untouched fields.
    const next: BlEdits = {}
    for (const f of TEXT_FIELDS) {
      if (draft[f.key].replace(/\s+$/, '') !== defaults[f.key].replace(/\s+$/, '')) next[f.key] = draft[f.key]
    }
    if (JSON.stringify(draft.boxes) !== JSON.stringify(defaults.boxes)) next.boxes = draft.boxes
    setSaving(true)
    await onSave(Object.keys(next).length ? next : null)
    setSaving(false)
    setOpen(false)
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded border border-line p-3">
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setOpen(true)}>
          <PencilLine size={14} /> Edit BL details
        </Button>
        <span className="text-sm text-muted">
          {edited
            ? 'Edited on this BL: ' +
              [
                edits.consignor !== undefined && 'shipper',
                edits.consignee !== undefined && 'consignee',
                edits.notifyAddress !== undefined && 'notify party',
                edits.description !== undefined && 'description',
                edits.boxes !== undefined && 'containers',
              ]
                .filter(Boolean)
                .join(', ') +
              '. The booking is unchanged.'
            : 'Shipper, consignee, notify party, description and containers print from the booking.'}
        </span>
        {edited && !disabled && (
          <Button size="sm" variant="ghost" className="ml-auto" disabled={saving} onClick={async () => {
            setSaving(true)
            await onSave(null)
            setSaving(false)
          }}>
            <RotateCcw size={14} /> Print from booking again
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4 rounded border border-line p-4">
      <div className="flex items-center gap-2">
        <p className="font-medium">Edit BL details</p>
        <span className="text-sm text-muted">Saved on this BL only. The booking is not changed.</span>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {TEXT_FIELDS.slice(0, 3).map((f) => (
          <Field key={f.key} label={f.label} help={f.help}>
            <Textarea
              rows={f.rows}
              style={MONO}
              value={draft[f.key]}
              onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
            />
          </Field>
        ))}
      </div>
      <Field label={TEXT_FIELDS[3].label} help={TEXT_FIELDS[3].help}>
        <Textarea
          rows={TEXT_FIELDS[3].rows}
          style={MONO}
          value={draft.description}
          onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
        />
      </Field>

      {defaults.boxes.length > 0 || draft.boxes.length > 0 ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">Containers</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="pr-2">Container no.</th>
                  <th className="pr-2">Size-type</th>
                  <th className="pr-2">Seal</th>
                  <th className="pr-2">Gross weight</th>
                  <th className="pr-2">Packages</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {draft.boxes.map((b, i) => (
                  <tr key={i}>
                    {(['no', 'sizeType', 'seal', 'gross', 'pkgs'] as const).map((k) => (
                      <td key={k} className="py-1 pr-2">
                        <TextInput className="font-mono text-xs" value={b[k]} onChange={(e) => setBox(i, { [k]: e.target.value })} />
                      </td>
                    ))}
                    <td>
                      <Button size="sm" variant="ghost" title="Remove this container from the BL" onClick={() => setDraft((d) => ({ ...d, boxes: d.boxes.filter((_, j) => j !== i) }))}>
                        <Trash2 size={14} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setDraft((d) => ({ ...d, boxes: [...d.boxes, { no: '', sizeType: '', seal: '', gross: '', pkgs: '' }] }))}>
            <Plus size={14} /> Add a container
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={saving} onClick={save}>
          Save on this BL
        </Button>
        <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft({ ...defaults })}>
          <RotateCcw size={14} /> Fill from booking
        </Button>
        <Button size="sm" variant="ghost" disabled={saving} onClick={() => { setDraft({ ...defaults, ...edits } as Required<BlEdits>); setOpen(false) }}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
