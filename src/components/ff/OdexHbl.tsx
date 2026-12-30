import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download } from 'lucide-react'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { logExport } from '../../lib/exportLog'
import { downloadBlob } from '../../lib/xlsxBook'
import { loadOdex, odexFile, saveOdexTyped, type OdexBooking } from '../../lib/odexSheet'
import { BOX, HEAD, gapsOf, withTyped, type Field, type Gap, type Typed } from '../../lib/odexHbl'
import type { FfShipment } from '../../lib/types'
import { DateInput } from '../ui/DateInput'
import { Select, TextInput } from '../ui/Field'
import { OverlayDialog } from '../ui/OverlayDialog'
import { BkCard, Chip } from '../rks-booking/ui'

/** The ODeX sheet is for the sea imports of RKS and Kinetic freight forwarding. */
function useOdexSheet(f: FfShipment): boolean {
  const kind = useCompanyKind()
  return (kind === 'rks' || kind === 'kinetic') && !!f.dbId && f.bookingType === 'Import' && String(f.mode ?? '').startsWith('Sea')
}

/** "ODeX Excel": opens the filled sheet to look through and download. On the lifecycle step "Filed on Odex" and in Documents. */
export function OdexHblButton({ shipment: f, primary = false }: { shipment: FfShipment; primary?: boolean }) {
  const can = useAccess().can('rb.documents.generate.use'), here = useOdexSheet(f)
  const [open, setOpen] = useState(false)
  if (!can || !here) return null
  return (
    <>
      <button type="button" className={`bk-btn bk-btn-sm ${primary ? 'bk-btn-primary' : ''}`} onClick={() => setOpen(true)} data-testid="odex-hbl-open"><Download size={13} aria-hidden="true" />HBL Excel for ODeX</button>
      {/* outside the card, or the card's own edges would cut the window off */}
      {open && createPortal(<div className="bk"><OdexHblDialog shipment={f} onClose={() => setOpen(false)} /></div>, document.body)}
    </>
  )
}

export function OdexHblCard({ shipment: f, hasHbl }: { shipment: FfShipment; hasHbl: boolean }) {
  const can = useAccess().can('rb.documents.generate.use'), here = useOdexSheet(f)
  if (!here) return null
  return (
    <BkCard title="HBL manifestation for ODeX" tag={hasHbl ? <Chip kind="booked">Ready to check</Chip> : <Chip kind="hold">HBL missing</Chip>} action={hasHbl ? <OdexHblButton shipment={f} primary /> : undefined}>
      <p className="bk-caption">{hasHbl ? 'ODeX\'s own Excel, filled from the HBL with one row per container. Check it, type what the HBL does not print, then download and upload it on ODeX.' : 'Upload the HBL first. The Excel is filled from it.'}</p>
      {hasHbl && !can && <p className="bk-caption mt-1">Documentation or an Admin makes the Excel.</p>}
    </BkCard>
  )
}

const GROUPS = ['BLs and ports', 'Cargo', 'Consignor', 'Consignee', 'Notify party'] as const
const WHY: Record<Gap['why'], string> = { empty: 'Not on the HBL', long: 'Too long for ODeX', wrong: 'Not valid' }

function OdexHblDialog({ shipment: f, onClose }: { shipment: FfShipment; onClose: () => void }) {
  const [data, setData] = useState<OdexBooking | null>(null)
  const [typed, setTyped] = useState<Typed>({})
  const [kept, setKept] = useState('{}')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState('')
  const id = f.dbId!
  const load = useCallback(() => { setData(null); setErr(''); void loadOdex(id).then((d) => { setData(d); setTyped(d.typed); setKept(JSON.stringify(d.typed)) }, () => setData({ sheet: null, typed: {}, why: 'The sheet could not be read. Try again.' })) }, [id])
  useEffect(load, [load])
  const read = data?.sheet ?? null
  const sheet = useMemo(() => (read ? withTyped(read, typed) : null), [read, typed])
  const gaps = useMemo(() => (sheet ? gapsOf(sheet) : []), [sheet])
  const gap = useMemo(() => new Map(gaps.map((g) => [g.key, g.why])), [gaps])

  const printed = (key: string) => { const at = key.match(/^([A-Z]{4}\d{7})\.(\w+)$/); return (at ? read?.boxes.find((b) => b.no === at[1])?.values[at[2]] : read?.head[key]) ?? '' }
  // a value put back to what the HBL prints is no longer "typed", so a corrected HBL shows through
  const put = (keys: string[], v: string) => { setDone(''); setTyped((t) => { const n = { ...t }; for (const k of keys) { if (v === printed(k)) delete n[k]; else n[k] = v } return n }) }
  const save = async () => { const now = JSON.stringify(typed); if (now === kept) return null; const e = await saveOdexTyped(id, typed); if (!e) setKept(now); return e }
  const close = async () => { if (busy) return; if (!sheet || err) { onClose(); return } setBusy(true); const e = await save(); setBusy(false); if (e) setErr(`What you typed was not saved: ${e}`); else onClose() }
  const download = async () => {
    if (!sheet || busy) return
    setBusy(true); setErr(''); setDone('')
    try {
      const e = await save()
      if (e) { setErr(`What you typed was not saved: ${e}`); return }
      const name = `ODeX HBL ${sheet.head.hbl || f.ref}.xls`.replace(/[\\/:*?"<>|]+/g, '-')
      downloadBlob(await odexFile(sheet), name)
      logExport('xlsx', `ODeX HBL sheet ${f.ref}`, sheet.boxes.length)
      setDone(`${name} downloaded, ${sheet.boxes.length} ${sheet.boxes.length === 1 ? 'container' : 'containers'}.`)
    } catch (x) { setErr(x instanceof Error ? x.message : 'The Excel was not made. Try again.') } finally { setBusy(false) }
  }

  const box = (fl: Omit<Field, 'group'>, key: string, label: string, value: string, table = false) => {
    const why = gap.get(key), look = `${table ? '!px-2' : ''} !py-1.5 text-[13px] ${why ? '!border-amber-500' : ''}`, id2 = `odex-${key}`
    if (fl.kind === 'pick') return <Select id={id2} aria-label={label} aria-invalid={!!why} className={look} value={value} onChange={(e) => put([key], e.target.value)}><option value="">Choose</option>{value && !fl.pick!.some(([v]) => v === value) && <option value={value}>{value}</option>}{fl.pick!.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</Select>
    if (fl.kind === 'date') return <DateInput id={id2} aria-label={label} value={value} onChange={(v) => put([key], v)} />
    return <TextInput id={id2} aria-label={label} aria-invalid={!!why} className={`${look} ${fl.kind === 'num' ? 'text-right tabular-nums' : ''}`} inputMode={fl.kind === 'num' ? 'decimal' : undefined} value={value} onChange={(e) => put([key], fl.kind === 'code' ? e.target.value.toUpperCase() : e.target.value)} />
  }
  const under = (key: string, value: string, max?: number) => {
    const why = gap.get(key), was = printed(key)
    if (why) return <span className="mt-0.5 block text-[11px] text-amber-800 dark:text-amber-200">{why === 'long' ? `${value.length} letters, ODeX takes ${max}` : WHY[why]}</span>
    return key in typed && was ? <span className="mt-0.5 block text-[11px] text-muted">The HBL says {was}. <button type="button" className="font-semibold underline" onClick={() => put([key], was)}>Use it</button></span> : null
  }

  return (
    <OverlayDialog title={`HBL manifestation for ODeX, ${f.ref}`} width="max-w-[1100px]" onClose={() => void close()}>
      {!data ? <p className="text-[13px] text-muted" role="status">Reading the HBL</p> : !sheet ? (
        <><p className="bk-note bk-note-warn" role="alert">{data.why}</p><div className="mt-4 flex justify-end"><button type="button" className="bk-btn" onClick={onClose}>Close</button></div></>
      ) : (
        <div data-testid="odex-hbl">
        <div className="-mx-6 max-h-[calc(100dvh-190px)] max-sm:max-h-[calc(100dvh-290px)] space-y-5 overflow-y-auto px-6 pb-4">
          <div className={`bk-note ${gaps.length ? 'bk-note-warn' : 'bk-note-ok'}`} role="status">
            <p className="font-semibold">{gaps.length ? `${gaps.length} ${gaps.length === 1 ? 'box needs' : 'boxes need'} you. Everything else is from the HBL.` : 'Every box is filled.'}</p>
            {data.sheet!.notes.map((n) => <p key={n} className="mt-1">{n}</p>)}
          </div>
          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-[14px] font-semibold">Containers, {sheet.boxes.length}</h4>
              <label className="flex items-center gap-2 text-[12px] text-muted">Seal type for all
                <Select className="!w-auto !py-1.5 text-[13px]" value="" data-testid="odex-seal-all" onChange={(e) => e.target.value && put(sheet.boxes.map((b) => `${b.no}.sealtype`), e.target.value)}><option value="">Choose</option>{BOX.find((x) => x.key === 'sealtype')!.pick!.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</Select>
              </label>
            </div>
            <div className="overflow-x-auto rounded-chip border border-border">
              <table className="w-full min-w-[1040px] text-[12px]">
                <thead><tr className="border-b border-border text-left text-muted"><th className="px-2 py-2 font-medium">Container</th>{BOX.map((b) => <th key={b.key} className={`px-1 py-2 font-medium ${b.kind === 'num' ? 'text-right' : ''}`}>{b.label}</th>)}</tr></thead>
                <tbody>{sheet.boxes.map((b) => (
                  <tr key={b.no} className="border-b border-border last:border-0"><td className="whitespace-nowrap px-2 py-1 font-mono">{b.no}</td>
                    {BOX.map((x) => <td key={x.key} className={`px-1 py-1 ${x.kind === 'pick' ? 'w-[150px]' : x.key === 'seal' ? 'w-[130px]' : 'w-[78px]'}`}>{box(x, `${b.no}.${x.key}`, `${x.label} of ${b.no}`, b.values[x.key] ?? '', true)}</td>)}</tr>
                ))}</tbody>
              </table>
            </div>
          </section>
          {GROUPS.map((g) => (
            <section key={g}>
              <h4 className="mb-2 text-[14px] font-semibold">{g}</h4>
              <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
                {HEAD.filter((x) => x.group === g).map((x) => {
                  const v = sheet.head[x.key] ?? ''
                  return <div key={x.key} className={x.key === 'desc' || /\.name$/.test(x.key) ? 'sm:col-span-2' : ''}><label htmlFor={`odex-${x.key}`} className="mb-0.5 block text-[11px] text-muted">{x.label}{x.hint ? `, ${x.hint.charAt(0).toLowerCase()}${x.hint.slice(1)}` : ''}</label>{box(x, x.key, `${g}: ${x.label}`, v)}{under(x.key, v, x.max)}</div>
                })}
              </div>
            </section>
          ))}
        </div>
          {err && <p className="bk-note bk-note-warn mt-2" role="alert">{err}</p>}
          <div className="-mx-6 -mb-6 flex flex-wrap max-sm:mx-0 max-sm:mb-0 max-sm:px-0 items-center justify-end gap-2 rounded-b-[16px] border-t border-border bg-surface px-6 py-3">
            <p className="mr-auto text-[12px] text-muted" role="status">{done || (gaps.length ? `${gaps.length} still empty or wrong. You can download it and finish in Excel.` : 'Ready for ODeX.')}</p>
            <button type="button" className="bk-btn" disabled={busy} onClick={() => void close()}>Close</button>
            <button type="button" className="bk-btn bk-btn-primary" disabled={busy} onClick={() => void download()} data-testid="odex-hbl-download"><Download size={14} aria-hidden="true" />Download Excel</button>
          </div>
        </div>
      )}
    </OverlayDialog>
  )
}
