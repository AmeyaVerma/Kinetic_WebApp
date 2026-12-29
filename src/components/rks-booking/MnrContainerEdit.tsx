import { shownNo } from '../../lib/containerSlots'
import { cleanContainerNo } from '../../lib/entryRules'
import { ContainerNoTick } from '../ui/ContainerNoTick'
import { isBack, leftText, leftTone, type MnrBooking, type MnrBox, type Tone } from '../../lib/rksMnr'
import { DateInput } from '../ui/DateInput'
import { bkDate } from './ui'
import { useMnrDates, val } from './useMnrDates'
import { CLOSED_DATES_NOTE } from '../../lib/bookingLock'

/** Kinetic's container dates table on the MNR booking page (RKS uses MnrContainerDates). Saves and checks live in useMnrDates. */
const TONE: Record<Tone, string> = { red: 'text-red-700', amber: 'text-amber-700', green: 'text-emerald-700', grey: 'text-muted' }
/** 18 Dec: each container's own info under its number on the MNR booking page (seal, packages, weight, depot, transporter, EIR). No amounts. */
function infoLine(x: MnrBox, imp: boolean): string {
  const kg = x.gross_weight_kg === null || x.gross_weight_kg === undefined || x.gross_weight_kg === '' ? null : Number(x.gross_weight_kg)
  return [
    x.seal_no ? `Seal ${x.seal_no}` : '', x.custom_seal_no ? `Custom seal ${x.custom_seal_no}` : '',
    x.packages ? `${x.packages} pkgs` : '', kg !== null && Number.isFinite(kg) ? `${kg.toLocaleString('en-IN')} kg` : '',
    x.return_depot ? `${imp ? 'Return depot' : 'Depot'} ${x.return_depot}` : '', x.transporter ? `Transporter ${x.transporter}` : '',
    imp && isBack(x) ? (x.has_eir ? 'EIR in' : 'EIR missing') : '',
  ].filter(Boolean).join(' · ')
}

export function MnrContainerEdit({ b, onSaved, info = false }: { b: MnrBooking; onSaved: () => Promise<void>; info?: boolean }) {
  const { canEdit, locked, imp, cols, busy, msg, nos, setNos, saveCell, undo, saveNo, warnings } = useMnrDates(b, onSaved)

  return (
    <div data-testid="mnr-edit">
      <div className="overflow-x-auto">
      <table className="bk-table w-full">
        <thead><tr><th>Container</th>{cols.map((c) => <th key={c.field}>{c.label}<span className="bk-caption block font-normal normal-case">{b.boxes.filter((x) => val(x, c)).length} of {b.boxes.length}</span></th>)}{imp && <th>Left</th>}</tr></thead>
        <tbody>
          {canEdit && b.boxes.length > 1 && (
            <tr className="bg-surface-2/60">
              <td className="whitespace-nowrap text-[12px] font-semibold">Apply to all</td>
              {cols.map((c) => {
                const same = b.boxes.every((x) => val(x, c) && val(x, c) === val(b.boxes[0], c)) ? (val(b.boxes[0], c) ?? '') : ''
                return <td key={c.field} className="py-1.5"><DateInput aria-label={`${c.label} for every container`} value={same} className="w-32" disabled={busy}
                  onChange={(v) => (v ? saveCell(c, b.boxes.filter((x) => val(x, c) !== v).map((x) => ({ id: x.container_id as string, d: v, old: val(x, c) }))) : { refused: '' })} /></td>
              })}
              {imp && <td />}
            </tr>
          )}
          {b.boxes.map((x) => {
            const id = x.container_id as string
            const shown = shownNo(x.container_no)
            return (
              <tr key={id}>
                <td className="whitespace-nowrap py-1.5">
                  {canEdit ? (
                    <span className="flex items-center gap-1.5">
                      <span className="relative inline-flex">
                        <input aria-label={`Container number, ${shown ?? 'no number yet'}`} className="bk-input bk-mono !w-36 uppercase" maxLength={11} disabled={busy}
                          placeholder="No number yet" value={nos[id] ?? shown ?? ''}
                          onChange={(e) => setNos({ ...nos, [id]: cleanContainerNo(e.target.value) })}
                          onKeyDown={(e) => { if (e.key === 'Enter') void saveNo(x); if (e.key === 'Escape') setNos(({ [id]: _, ...rest }) => rest) }}
                          onBlur={() => { if (nos[id] !== undefined) void saveNo(x) }} />
                        {nos[id] !== undefined && <ContainerNoTick value={nos[id]} />}
                      </span>
                      <span className="bk-caption">{x.size_type}</span>
                    </span>
                  ) : <span className="bk-mono">{shown ?? 'No number yet'} <span className="bk-caption">{x.size_type}</span></span>}
                  {x.damage ? <span className="ml-2 text-[11px] font-semibold text-red-700">Damage</span> : null}
                  {info && infoLine(x, imp) && <div className={`bk-caption mt-0.5 max-w-[22rem] whitespace-normal ${imp && isBack(x) && !x.has_eir ? 'text-amber-700' : ''}`}>{infoLine(x, imp)}</div>}
                </td>
                {cols.map((c) => (
                  <td key={c.field} className="py-1.5">
                    {canEdit
                      ? <DateInput aria-label={`${c.label}, ${shown ?? 'container'}`} value={val(x, c) ?? ''} className="w-32" disabled={busy}
                          onChange={(v) => saveCell(c, [{ id, d: v || null, old: val(x, c) }])} />
                      : <span className="bk-mono">{bkDate(val(x, c), true) || '–'}</span>}
                  </td>
                ))}
                {imp && <td className={TONE[leftTone(x)]}>{isBack(x) ? '' : leftText(x)}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
      </div>
      {warnings.map((w) => <p key={w} className="bk-note bk-note-warn mt-2">Check: {w} It does not stop the save.</p>)}
      {msg && <p className="bk-caption mt-2" role="status">{msg}{undo && <button type="button" disabled={busy} className="bk-link ml-3" onClick={() => void undo()}>{/^Not saved/.test(msg) ? 'Undo the save before it' : 'Undo'}</button>}</p>}
      <p className="bk-caption mt-1">{canEdit ? 'Dates and numbers saved here are the booking\'s own: the Container info tab and the Lifecycle steps show the same. A future date is a plan; the step ticks once every container date has come.' : locked ? CLOSED_DATES_NOTE : 'Company staff change container dates.'}</p>
    </div>
  )
}
