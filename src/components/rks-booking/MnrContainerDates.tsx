import { useEffect, useMemo, useState } from 'react'
import { shownNo } from '../../lib/containerSlots'
import { cleanContainerNo } from '../../lib/entryRules'
import { LAST_DAY, readGateList, type GateLine, type GateState } from '../../lib/containerDates'
import { readDoAgain } from '../../lib/ffDocs'
import { ContainerNoTick } from '../ui/ContainerNoTick'
import { daysNotSet, isBack, plannedBack, type MnrBooking, type MnrBox } from '../../lib/rksMnr'
import { Button } from '../ui/Button'
import { DateInput } from '../ui/DateInput'
import { useMnrDates, val } from './useMnrDates'
import { bkDate, todayIst } from './ui'
import { CLOSED_DATES_NOTE } from '../../lib/bookingLock'

/**
 * RKS container dates on the MNR booking page, as in mockup 7 (Siddharth, 24 Dec): tick containers and set one date on all of them, or paste the CFS gate
 * list; a wrong number, a date out of order or years away is stopped before saving. Each date can still be changed in its own cell, and the number too
 * (19 Dec layout: quiet date boxes, the container's own info as one line, a sticky header). Saves live in useMnrDates, the list reader in
 * lib/containerDates. Kinetic keeps MnrContainerEdit. No amounts anywhere.
 */

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

/** The container's own info on one line. */
function infoText(x: MnrBox, imp: boolean): string {
  const kg = x.gross_weight_kg === null || x.gross_weight_kg === undefined || x.gross_weight_kg === '' ? null : Number(x.gross_weight_kg)
  return [x.seal_no && `Seal ${x.seal_no}`, x.custom_seal_no && `Custom seal ${x.custom_seal_no}`, x.packages && `${x.packages} pkgs`, kg !== null && Number.isFinite(kg) && `${kg.toLocaleString('en-IN')} kg`,
    x.return_depot && `${imp ? 'Return depot' : 'Depot'} ${x.return_depot}`, x.transporter && `Transporter ${x.transporter}`].filter(Boolean).join(' · ')
}

type PillTone = 'red' | 'amber' | 'green' | 'grey'
const PILL: Record<PillTone, string> = {
  red: 'bg-chip-hold-bg text-chip-hold-fg',
  amber: 'bg-chip-customs-bg text-chip-customs-fg',
  green: 'bg-chip-delivered-bg text-chip-delivered-fg',
  grey: 'bg-surface-head text-text-2',
}
const Pill = ({ tone, children }: { tone: PillTone; children: React.ReactNode }) => <span className={`inline-flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold ${PILL[tone]}`}>{children}</span>

/** The last day to give the empty back, coloured like the MNR list: over is red, 3 or fewer days left is amber. */
function LastDay({ x }: { x: MnrBox }) {
  if (isBack(x)) return <Pill tone="green">Back</Pill>
  const plan = plannedBack(x), planned = plan ? <span className="mt-0.5 block text-[11.5px] text-amber-700 dark:text-amber-300">Return planned {bkDate(plan)}, not back yet</span> : null
  if (daysNotSet(x)) return <span className="inline-block"><Pill tone="red">Free days not set</Pill>{planned}</span>
  if (!x.free_ends_on) return planned ?? <span className="text-text-muted" title="Counted once the container has arrived, or the DO is in">—</span>
  const left = x.days_left ?? 0
  return (
    <span className="inline-block"><Pill tone={left < 0 ? 'red' : left <= 3 ? 'amber' : 'green'}>{bkDate(x.free_ends_on)}</Pill>
      <span className="mt-0.5 block text-[11.5px] text-text-muted">{left < 0 ? `${plural(-left, 'day')} over` : left === 0 ? 'Today' : `${plural(left, 'day')} left`}</span>{planned}</span>
  )
}

const ALL_TICK = 'h-[18px] w-[18px] shrink-0 cursor-pointer accent-primary'

export function MnrContainerDates({ b, onSaved }: { b: MnrBooking; onSaved: () => Promise<void> }) {
  const { canEdit, canEditNo, locked, imp, onward, cols, busy, msg, nos, setNos, saveDates, saveCell, undo, saveNo, warnings } = useMnrDates(b, onSaved)
  const [allWarnings, setAllWarnings] = useState(false)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  // what the ticked containers and the pasted list are about; the empty return is what is entered most
  const bulk = useMemo(() => (imp ? [...cols, LAST_DAY] : cols), [cols, imp])
  const [field, setField] = useState(imp ? 'empty_dropoff_on' : 'gate_in_on')
  const col = bulk.find((c) => c.field === field) ?? bulk[bulk.length - 1]
  const [day, setDay] = useState('')
  const [ask, setAsk] = useState(false)
  const [needDay, setNeedDay] = useState(false)
  const n = b.boxes.length
  const picked = b.boxes.filter((x) => ticked.has(x.container_id as string))
  const filled = cols.reduce((s, c) => s + b.boxes.filter((x) => val(x, c)).length, 0)
  const shownWarnings = allWarnings ? warnings : warnings.slice(0, 4)
  // Ameya 19 Dec: an FPOD that is not the POD gives Port in, Port out, "<FPOD> in", "<FPOD> out", Empty return, with real port names
  const route = imp && onward ? `${(b.head.pod ?? '').trim()} to ${(b.head.fpod ?? '').trim()}` : ''
  const minWidth = `${14.5 + cols.length * 8.2 + (imp ? 8 : 0)}rem`

  const toggle = (id: string) => { setAsk(false); setTicked((t) => { const s = new Set(t); if (s.has(id)) s.delete(id); else s.add(id); return s }) }
  // a date that is already there is replaced only after a yes; the last day is a deadline, so it is simply changed
  const has = col === LAST_DAY ? [] : picked.filter((x) => val(x, col) && val(x, col) !== day)
  const saveTicked = async (list: MnrBox[]) => {
    setAsk(false)
    const changes = list.filter((x) => val(x, col) !== day).map((x) => ({ id: x.container_id as string, d: day, old: val(x, col) }))
    if (await saveDates(col, changes)) { setTicked(new Set()); setDay('') }
  }

  return (
    <div className={canEdit ? 'grid items-start gap-4 min-[1400px]:grid-cols-[minmax(0,1fr)_20rem]' : ''}>
      <section className="min-w-0 overflow-hidden rounded-card border border-border bg-surface shadow-card" data-testid="mnr-edit">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 pb-3 pt-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-text">{b.ref} · containers</h2>
            <p className="mt-0.5 text-[12.5px] text-text-muted">{[plural(n, 'container'), b.sizes, route, `${filled} of ${n * cols.length} dates in`].filter(Boolean).join(' · ')}</p>
          </div>
          {canEdit && picked.length > 0 && <p className="text-[13px] font-semibold text-accent">{picked.length} ticked</p>}
        </div>

        {canEdit && (
          <div className="border-t border-border bg-accent-tint/60 px-5 py-3" data-testid="mnr-bulk">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[13px] font-semibold text-text max-md:w-full">{picked.length ? `Set for the ${picked.length} ticked:` : 'Tick containers, then set one date on all of them:'}</span>
              <select aria-label="Which date" className="bk-input !h-10 !w-auto max-w-full font-semibold max-md:flex-1" value={col.field} onChange={(e) => { setField(e.target.value); setAsk(false) }}>
                {bulk.map((c) => <option key={c.field} value={c.field}>{c.label}</option>)}
              </select>
              <DateInput aria-label="Date for the ticked containers" value={day} onChange={(v) => { setDay(v); setAsk(false); setNeedDay(false) }} className="w-40" />
              <Button className="ml-auto max-md:w-full max-md:justify-center" disabled={busy || !picked.length} onClick={() => { if (!day) setNeedDay(true); else if (has.length) setAsk(true); else void saveTicked(picked) }} data-testid="mnr-bulk-save">
                {busy ? 'Saving…' : picked.length ? `Save on ${plural(picked.length, 'container')}` : 'Save'}</Button>
            </div>
            {col === LAST_DAY && picked.length > 0 && <button type="button" disabled={busy} className="mt-2 block text-left text-[13px] font-semibold text-link hover:underline max-md:min-h-[40px]" onClick={() => void saveDates(col, picked.map((x) => ({ id: x.container_id as string, d: null, old: null })))}>Take the typed last day off, and count from the DO or the free days</button>}
            {needDay && !day && <p className="mt-2 text-[13px] font-medium text-danger" role="alert">Type the date first.</p>}
            {ask && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[13px]" role="alertdialog" aria-label="Dates already there">
                <span className="text-text">{plural(has.length, 'container')} already {has.length === 1 ? 'has' : 'have'} another {col.label} date.</span>
                <Button size="sm" onClick={() => void saveTicked(picked)}>Replace</Button>
                {has.length < picked.length && <Button size="sm" variant="secondary" onClick={() => void saveTicked(picked.filter((x) => !has.includes(x)))}>Only the {picked.length - has.length} without a date</Button>}
                <Button size="sm" variant="ghost" onClick={() => setAsk(false)}>Cancel</Button>
              </div>
            )}
          </div>
        )}
        {(msg || busy) && <p className={`border-t border-border px-5 py-2.5 text-[13px] font-medium ${/^Not saved/.test(msg) ? 'text-danger' : 'text-ok'}`} role="status" aria-live="polite">{busy ? 'Saving…' : msg}{!busy && undo && <button type="button" className="ml-3 font-semibold text-link hover:underline max-md:min-h-[40px]" onClick={() => void undo()} data-testid="mnr-undo">{/^Not saved/.test(msg) ? 'Undo the save before it' : 'Undo'}</button>}</p>}

        <div className="cd-scroll border-t border-border">
          <table className="cd-table cd-tight" style={{ minWidth }}>
            <thead>
              <tr>
                <th className="cd-first"><span className="flex items-center gap-3">{canEdit && <input type="checkbox" aria-label="Tick every container that is not back" className={ALL_TICK}
                  checked={picked.length > 0 && b.boxes.every((x) => ticked.has(x.container_id as string) || (imp && isBack(x)))}
                  onChange={(e) => { setAsk(false); setTicked(e.target.checked ? new Set(b.boxes.filter((x) => !imp || !isBack(x)).map((x) => x.container_id as string)) : new Set()) }} />}Container</span></th>
                {cols.map((c) => { const done = b.boxes.filter((x) => val(x, c)).length; return <th key={c.field}>{c.label}<span className={`mt-0.5 block text-[11px] font-normal normal-case tracking-normal tabular-nums ${done === n ? 'text-success' : 'text-text-muted'}`}>{done} of {n}</span></th> })}
                {imp && <th className="max-md:hidden">Last day</th>}
              </tr>
            </thead>
            <tbody>
              {b.boxes.map((x) => {
                const id = x.container_id as string
                const shown = shownNo(x.container_no), info = infoText(x, imp)
                return (
                  <tr key={id}>
                    <td className="cd-first">
                      <div className="flex items-start gap-3">
                        {canEdit && <input type="checkbox" className={`${ALL_TICK} mt-1.5`} aria-label={`Tick ${shown ?? 'the container without a number'}`} checked={ticked.has(id)} onChange={() => toggle(id)} />}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2">
                            {canEditNo ? (
                              <span className="relative inline-flex">
                                <input aria-label={`Container number, ${shown ?? 'no number yet'}`} className="cd-no cd-quiet bk-mono" maxLength={11} disabled={busy}
                                  placeholder="No number yet" value={nos[id] ?? shown ?? ''}
                                  onChange={(e) => setNos({ ...nos, [id]: cleanContainerNo(e.target.value) })}
                                  onKeyDown={(e) => { if (e.key === 'Enter') void saveNo(x); if (e.key === 'Escape') setNos(({ [id]: _, ...rest }) => rest) }}
                                  onBlur={() => { if (nos[id] !== undefined) void saveNo(x) }} />
                                {nos[id] !== undefined && <ContainerNoTick value={nos[id]} />}
                              </span>
                            ) : <span className={`bk-mono text-[13px] font-semibold ${shown ? 'text-text' : 'text-text-muted'}`}>{shown ?? 'No number yet'}</span>}
                            {x.damage ? <span className="rounded bg-chip-hold-bg px-1.5 py-px text-[11px] font-semibold text-chip-hold-fg">Damage</span> : null}
                          </div>
                          <p className="max-w-[17rem] text-[11.5px] leading-snug text-text-muted">{[x.size_type, info].filter(Boolean).join(' · ')}</p>
                          {imp && <div className="mt-1 md:hidden"><LastDay x={x} /></div>}
                        </div>
                      </div>
                    </td>
                    {cols.map((c) => (
                      <td key={c.field}>
                        {canEdit
                          ? <DateInput aria-label={`${c.label}, ${shown ?? 'container'}`} value={val(x, c) ?? ''} disabled={busy} className="cd-date-wrap" inputClassName="cd-date cd-quiet" placeholder="—" onChange={(v) => saveCell(c, [{ id, d: v || null, old: val(x, c) }])} />
                          : <span className={`tabular-nums ${val(x, c) ? 'text-text' : 'text-text-muted'}`}>{bkDate(val(x, c), true) || '—'}</span>}
                      </td>
                    ))}
                    {imp && <td className="max-md:hidden"><LastDay x={x} /></td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {warnings.length > 0 && (
          <div className="border-t border-border px-5 py-4">
            <div className="bk-note bk-note-warn !px-4 !py-3">
              <p className="font-semibold">{warnings.length === 1 ? 'One date to check' : `${warnings.length} dates to check`}</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-4">{shownWarnings.map((w) => <li key={w}>{w}</li>)}</ul>
              {warnings.length > 4 && (
                <button type="button" className="mt-1.5 font-medium underline underline-offset-2" onClick={() => setAllWarnings(!allWarnings)}>
                  {allWarnings ? 'Show fewer' : `Show all ${warnings.length}`}
                </button>
              )}
            </div>
          </div>
        )}

        <div className="cd-foot border-t border-border px-5 py-3 text-[11.5px] text-text-muted">
          {canEdit ? `The booking shows the same dates and numbers. A future date is a plan.${imp ? ' The last day comes from the DO; until a DO is in, from the free days counted from the container\'s own arrival.' : ''}` : locked ? CLOSED_DATES_NOTE : 'You can see the dates here. MNR or an Admin changes them.'}
        </div>
      </section>
      {canEdit && <GateList b={b} cols={cols} col={col} day={day} busy={busy} saveDates={saveDates} />}
    </div>
  )
}

const STATE: Record<GateState, { tone: PillTone; label: string }> = { ready: { tone: 'green', label: 'Ready' }, same: { tone: 'grey', label: 'No change' }, replace: { tone: 'amber', label: '' }, meant: { tone: 'amber', label: '' }, fix: { tone: 'red', label: 'Fix' } }

/** Paste the list as the CFS sends it: a container number and a date on each line. */
function GateList({ b, cols, col, day, busy, saveDates }: { b: MnrBooking; day: string; busy: boolean } & Pick<ReturnType<typeof useMnrDates>, 'cols' | 'saveDates'> & { col: ReturnType<typeof useMnrDates>['cols'][number] }) {
  const [text, setText] = useState('')
  const [yes, setYes] = useState<Record<string, string>>({})
  const [doMsg, setDoMsg] = useState('')
  // a yes was given for one date column and one date; it does not carry over to another
  useEffect(() => setYes({}), [col.field, day])
  const lines = useMemo(() => readGateList(text, b.boxes, cols, col, todayIst(), day || null, yes), [text, b.boxes, cols, col, day, yes])
  const ready = lines.filter((l) => l.state === 'ready')
  const byDay = [...new Set(ready.map((l) => l.date as string))].sort()
  const save = async () => {
    const was = new Map(b.boxes.map((x) => [x.container_id, val(x, col)]))
    if (await saveDates(col, ready.map((l) => ({ id: l.id as string, d: l.date, old: was.get(l.id) ?? null })))) {
      // what was not saved stays in the box to be put right
      const left = new Set(lines.filter((l) => l.state !== 'ready' && l.state !== 'same').map((l) => l.i))
      setText(text.split(/\r?\n/).filter((_, i) => left.has(i)).join('\n')); setYes({})
    }
  }
  const row = (l: GateLine) => (
    <li key={`${l.i}-${l.no}`} className="flex items-center justify-between gap-3 border-t border-border px-5 py-2.5">
      <span className="min-w-0"><b className="bk-mono block break-all text-[13px] font-semibold text-text">{l.no}</b><span className="block text-[12.5px] text-text-muted">{l.why}</span></span>
      {l.state === 'meant' ? <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => setYes({ ...yes, [l.no]: l.meant as string })}>Use it</Button>
        : l.state === 'replace' ? <Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" onClick={() => setYes({ ...yes, [`replace:${yes[l.no] ?? l.no}`]: '1' })}>Replace</Button>
        : <Pill tone={STATE[l.state].tone}>{STATE[l.state].label}</Pill>}
    </li>
  )
  return (
    <section className="min-w-0 overflow-hidden rounded-card border border-border bg-surface shadow-card" data-testid="mnr-gate-list">
      <div className="px-5 pb-4 pt-4">
        <h2 className="text-[15px] font-semibold text-text">Or paste the gate list</h2>
        <p className="mt-0.5 text-[12.5px] text-text-muted">A container number and a date on each line. Saved as <b className="font-semibold text-text">{col.label}</b>, chosen with the ticked containers.</p>
        <textarea aria-label="Gate list" rows={5} className="bk-mono mt-3 block w-full resize-y rounded-md border border-border bg-surface px-3 py-2.5 text-[16px] leading-relaxed text-text outline-none focus:border-accent focus:ring-1 focus:ring-accent md:text-[13px]"
          placeholder={'MSCU1234565  26-12-2026\nMSCU7654321  26-12-2026'} value={text} onChange={(e) => { setText(e.target.value); setYes({}) }} />
      </div>
      {lines.length > 0 && <ul>
        {ready.length > 0 && <li className="flex items-center justify-between gap-3 border-t border-border px-5 py-2.5"><span className="min-w-0"><b className="block text-[13px] font-semibold text-text">{plural(ready.length, 'container')} matched</b>
          <span className="block text-[12.5px] text-text-muted">{col.label} {byDay.map((d) => bkDate(d, true)).join(', ')}</span></span><Pill tone="green">Ready</Pill></li>}
        {lines.filter((l) => l.state !== 'ready').map(row)}
      </ul>}
      {text.trim() && <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3.5">
        <Button disabled={busy || !ready.length} onClick={() => void save()} data-testid="mnr-gate-save">{busy ? 'Saving…' : `Save ${ready.length}`}</Button>
        <span className="text-[12.5px] text-text-muted">{lines.some((l) => l.state === 'fix') ? 'Nothing is saved for a line in red' : lines.length ? '' : 'No container number found yet'}</span>
      </div>}
      {b.type === 'Import' && <div className="border-t border-border px-5 py-3 text-[12.5px] text-text-muted">
        <button type="button" className="font-semibold text-link hover:underline" onClick={() => { setDoMsg('Opening the delivery order…'); void readDoAgain(b.ff_id).then((e) => setDoMsg(e ?? '')) }}>Take the last days from the uploaded DO</button>
        {doMsg && <span className="ml-2" role="status">{doMsg}</span>}</div>}
    </section>
  )
}
