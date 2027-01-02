import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Chip } from '../../components/ui/Chip'
import { Modal } from '../../components/ui/Modal'
import { DateInput } from '../../components/ui/DateInput'
import { CsvButton } from '../../components/ui/CsvButton'
import { fmtDate } from '../../lib/dates'
import { displayContainerNo } from '../../lib/klDomain'
import { LOW, loadSealHistory, loadSeals, saveSeals, type SealDepot, type SealEntry, type SealSheet } from '../../lib/klSeals'
import { useBackState } from '../../lib/backState'

const cls = 'w-full rounded-btn border border-border bg-surface px-3 py-2 text-fs-body text-text'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const state = (d: SealDepot) => (d.seals === null ? { t: 'Not counted yet', v: 'booked' as const } : d.seals <= 0 ? { t: 'No seals, CRO stopped', v: 'hold' as const } : d.seals <= LOW ? { t: 'Send seals', v: 'customs' as const } : { t: 'In stock', v: 'arrived' as const })

/** Free days & M&R, Seals (Kinetic): how many seals of ours each depot has. M&R types the number once and adds what is sent; releases are taken off by themselves. */
export function SealsPage() {
  const [sheet, setSheet] = useState<SealSheet | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useBackState('seals.q', '')
  const [open, setOpen] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ d: SealDepot; kind: 'count' | 'add' } | null>(null)
  const [msg, setMsg] = useState('')
  const load = useCallback(() => loadSeals().then((s) => { setSheet(s); setErr('') }, (e: Error) => setErr(e.message)), [])
  useEffect(() => { void load() }, [load])
  const rows = useMemo(() => (sheet?.depots ?? []).filter((d) => `${d.name} ${d.city ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), [sheet, q])
  const counted = (sheet?.depots ?? []).filter((d) => d.seals !== null)
  const low = counted.filter((d) => d.seals! <= LOW).length
  const csv = rows.map((d) => ({ Depot: d.name, City: d.city ?? '', 'Seals left': d.seals ?? '', Counted: d.counted ?? '', 'Counted on': fmtDate(d.counted_on), Sent: d.added ?? '', Used: d.used ?? '', 'Last sent': fmtDate(d.last_sent), Status: state(d).t }))
  return (
    <div className="space-y-4">
      <PageHeader title="Seals at depots" subtitle="Each container released takes one seal off. At 0, no CRO can be issued on the depot."
        actions={<CsvButton filename="seals" rows={csv} label="Download (CSV)" />} />
      {err && <p role="alert" className="text-fs-body text-chip-hold-fg">{err}</p>}
      {msg && <p role="status" className="rounded-card border border-border bg-surface px-4 py-3 text-fs-body text-text">{msg}</p>}
      {sheet && <p className="text-fs-body text-text-2">{counted.length} of {sheet.depots.length} depots counted{counted.length > 0 && <> · {low ? `${low} with ${LOW} seals or fewer` : `none at ${LOW} or fewer`}</>}
        {sheet.no_depot > 0 && <> · {sheet.no_depot} released container{sheet.no_depot === 1 ? ' has' : 's have'} no depot on the booking, so no seal was taken off</>}</p>}
      <input className={`${cls} max-w-xs`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search depot" aria-label="Search depot" />
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-fs-body">
          <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
            <tr>{['Depot', 'Seals left', 'Counted', 'Sent', 'Used', 'Last sent', 'Status', ''].map((h, i) => <th key={h || 'do'} className={`px-4 py-2.5 font-medium ${i === 1 || i === 3 || i === 4 ? 'text-right' : ''}`}>{h || <span className="sr-only">Actions</span>}</th>)}</tr>
          </thead>
          <tbody>
            {!sheet && !err && <tr><td colSpan={8} className="px-4 py-6 text-center text-text-muted">Loading…</td></tr>}
            {sheet && !rows.length && <tr><td colSpan={8} className="px-4 py-6 text-center text-text-muted">No depot found.</td></tr>}
            {rows.map((d) => {
              const s = state(d)
              return (
                <Fragment key={d.id}>
                  <tr className="border-t border-border">
                    <td className="px-4 py-2.5 text-text">{d.name}{d.city && <span className="block text-fs-caption text-text-muted">{d.city}</span>}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-fs-body font-semibold tabular-nums text-text">{d.seals === null ? '' : Math.max(d.seals, 0)}{d.seals !== null && d.seals < 0 && <span className="block font-sans text-fs-caption font-normal text-chip-hold-fg">{-d.seals} more used than counted</span>}</td>
                    <td className="px-4 py-2.5 text-text">{d.counted === null ? '' : <>{d.counted}<span className="block text-fs-caption text-text-muted">{fmtDate(d.counted_on)}{d.counted_by ? `, ${d.counted_by}` : ''}</span></>}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-text">{d.added ?? ''}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-text">{d.used ?? ''}</td>
                    <td className="px-4 py-2.5 text-text">{d.last_sent ? fmtDate(d.last_sent) : ''}</td>
                    <td className="px-4 py-2.5"><Chip variant={s.v}>{s.t}</Chip></td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      {sheet!.can_edit && (d.seals === null
                        ? <Button onClick={() => setEdit({ d, kind: 'count' })} aria-label={`Type the seals at ${d.name}`}>Type the number</Button>
                        : <Button onClick={() => setEdit({ d, kind: 'add' })} aria-label={`Add seals to ${d.name}`}>Add seals</Button>)}
                      {d.seals !== null && <button type="button" className="ml-3 text-fs-body text-accent" aria-expanded={open === d.id} aria-label={`History of ${d.name}`} onClick={() => setOpen(open === d.id ? null : d.id)}>History</button>}
                    </td>
                  </tr>
                  {open === d.id && <tr><td colSpan={8} className="bg-surface-head px-4 py-3"><History key={`${d.id}-${d.seals}-${d.counted}`} depot={d.id} />
                    {sheet!.can_edit && <button type="button" className="mt-2 text-fs-caption text-accent" onClick={() => setEdit({ d, kind: 'count' })}>Number is wrong? Count again</button>}</td></tr>}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.kind === 'add' ? 'Add seals' : edit?.d.seals === null ? 'Seals at this depot now' : 'Count the seals again'} subtitle={edit?.d.name}>
        {edit && <SealForm key={edit.d.id + edit.kind} {...edit} onDone={(n) => { setMsg(`${edit.d.name}: ${n} seal${n === 1 ? '' : 's'} left.`); setEdit(null); void load() }} />}
      </Modal>
    </div>
  )
}

function SealForm({ d, kind, onDone }: { d: SealDepot; kind: 'count' | 'add'; onDone: (left: number) => void }) {
  const [qty, setQty] = useState('')
  const [on, setOn] = useState(today())
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const again = kind === 'count' && d.seals !== null
  const go = async () => {
    if (!/^\d{1,6}$/.test(qty.trim()) || (kind === 'add' && !Number(qty))) { setErr('Type how many seals, as a whole number.'); return }
    if (again && note.trim().length < 5) { setErr('Write why the seals are counted again.'); return }
    setBusy(true); setErr('')
    try { onDone(await saveSeals(d.id, kind, Number(qty), kind === 'add' ? on || null : null, note.trim())) } catch (e) { setErr((e as Error).message); setBusy(false) }
  }
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void go() }}>
      <label className="block"><span className="mb-1 block text-fs-caption text-text-2">{kind === 'add' ? 'Seals sent *' : 'Seals at the depot now *'}</span><input className={cls} value={qty} inputMode="numeric" autoFocus onChange={(e) => setQty(e.target.value)} /></label>
      {kind === 'add' && <label className="block"><span className="mb-1 block text-fs-caption text-text-2">Date sent *</span><DateInput value={on} onChange={setOn} aria-label="Date sent" /></label>}
      <label className="block"><span className="mb-1 block text-fs-caption text-text-2">{again ? 'Why are they counted again? *' : 'Note (seal numbers, courier)'}</span><input className={cls} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
      <p className="text-fs-caption text-text-muted">{kind === 'add' ? `Added to the ${Math.max(d.seals ?? 0, 0)} there now.` : again ? `The page says ${Math.max(d.seals!, 0)}. Your number replaces it.` : 'Typed once. After this, each container released from the depot takes one off.'}</p>
      {err && <p role="alert" className="text-fs-body text-chip-hold-fg">{err}</p>}
      <div className="flex justify-end"><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>
    </form>
  )
}

function History({ depot }: { depot: string }) {
  const [rows, setRows] = useState<SealEntry[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { loadSealHistory(depot).then(setRows, (e: Error) => setErr(e.message)) }, [depot])
  if (err) return <p role="alert" className="text-fs-body text-chip-hold-fg">{err}</p>
  if (!rows) return <p className="text-fs-body text-text-muted">Loading…</p>
  return (
    <ul className="max-h-64 space-y-1.5 overflow-y-auto text-fs-body text-text" aria-label="Seal history" tabIndex={0}>
      {rows.map((r, i) => (
        <li key={i} className="flex gap-3"><span className="w-24 shrink-0 text-text-muted">{fmtDate(r.on)}</span><span className="w-14 shrink-0 text-right font-mono tabular-nums">{r.kind === 'add' ? `+${r.qty}` : r.kind === 'out' ? '-1' : `= ${r.qty}`}</span>
          <span>{r.kind === 'out' ? `${displayContainerNo(r.container ?? '')} released, ${r.booking ?? ''}` : `${r.kind === 'add' ? 'Sent' : 'Counted'}${r.by ? ` by ${r.by}` : ''}${r.note ? `: ${r.note}` : ''}`}</span></li>))}
    </ul>
  )
}
