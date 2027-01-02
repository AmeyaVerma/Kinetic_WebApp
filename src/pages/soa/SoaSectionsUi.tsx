import { useEffect, useMemo, useState } from 'react'
import { RowOpen } from '../../components/ui/RowOpen'
import { Link } from 'react-router-dom'
import { askText } from '../../components/ui/askText'
import { supabase } from '../../lib/supabaseClient'
import { money } from '../../lib/invoiceCalc'
import { fmtDate } from '../../lib/dates'
import { containerNoProblem } from '../../lib/containerNo'
import type { SoaDdRow, SoaLine, SoaSection } from '../../lib/soa'
import { SECTION_SPECS, checkLabel, sectionRows } from '../../lib/soaSections'

const card = 'rounded-[18px] border border-line bg-surface'
const btn = 'h-[40px] rounded-[10px] border border-line bg-surface px-5 text-[14px] font-medium text-heading disabled:opacity-50'
const primary = 'h-[40px] rounded-[10px] bg-acc px-5 text-[14px] font-bold text-white disabled:opacity-50'
const input = 'h-9 rounded-[8px] border border-line bg-surface px-3 text-sm text-heading'
const link = 'text-xs font-semibold text-acc hover:underline'
const CHECK_COLOUR: Record<string, string> = { OK: 'var(--ok)', OVER: 'var(--er)', UNDER: 'var(--wa)', 'NO RATE': 'var(--wa)', ACCEPTED: 'var(--ok)', 'NOT MATCHED': 'var(--mut)' }

export const Chip = ({ label }: { label: string }) => <span className="rounded-full px-2.5 py-0.5 text-[11px] font-bold" style={{ color: CHECK_COLOUR[label], background: `${CHECK_COLOUR[label]}1A` }}>{label}</span>

export interface RowValues { booking: string; info: Record<string, string>; money: Record<string, string>; kind?: string; amount?: string }

/** One section (Exports, Imports, Transhipment, Other bills): its Litco columns, rows added here, and the cross-check of every charge. */
export function SectionTab({ section, lines, editable, refs, dups, busy, onAddRow, onAccept, onDelete }: {
  section: Exclude<SoaSection, 'D'>; lines: SoaLine[]; editable: boolean; refs: Map<string, string>; dups: Map<string, string>; busy: boolean
  onAddRow: (section: Exclude<SoaSection, 'D'>, v: RowValues) => Promise<boolean>
  onAccept: (id: string, reason: string, on: boolean) => Promise<boolean>; onDelete: (id: string) => Promise<boolean>
}) {
  const spec = SECTION_SPECS[section]
  const rows = useMemo(() => sectionRows(section, lines), [section, lines])
  const [open, setOpen] = useState<string | null>(null)
  const [add, setAdd] = useState(false)
  const [v, setV] = useState<RowValues>({ booking: '', info: {}, money: {}, kind: 'expense', amount: '' })
  const [err, setErr] = useState('')
  const cols = spec.money
  const sum = (k: string) => Math.round(rows.reduce((n, r) => n + (r.money[k] ?? 0), 0) * 100) / 100
  const submit = async () => {
    setErr('')
    const cn = v.info.container_no?.trim()
    if (cn) { const p = containerNoProblem(cn); if (p) { setErr(p); return } }
    if (section === 'E' ? !(Number(v.amount) > 0) || !v.info.type?.trim() : !cols.some((c) => Number(v.money[c.key]) > 0)) { setErr(section === 'E' ? 'Enter the name of the charge and the amount.' : 'Enter at least one amount.'); return }
    if (await onAddRow(section, v)) { setAdd(false); setV({ booking: '', info: {}, money: {}, kind: v.kind, amount: '' }) }
  }
  return (
    <div className={`${card} p-6`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{rows.length} row{rows.length === 1 ? '' : 's'} · each charge is checked against the agent's agreed charges</p>
        {editable && <button className={btn} onClick={() => setAdd((a) => !a)}>{add ? 'Close' : '+ Add row'}</button>}
      </div>
      {add && editable && (
        <div className="mb-5 space-y-3 rounded-[12px] bg-surface-2 p-4">
          <div className="flex flex-wrap gap-2">
            <input className={`${input} w-40`} placeholder="Booking no. (optional)" value={v.booking} onChange={(e) => setV({ ...v, booking: e.target.value })} />
            {spec.info.map((c) => c.kind === 'size'
              ? <select key={c.key} className={input} value={v.info[c.key] ?? ''} onChange={(e) => setV({ ...v, info: { ...v.info, [c.key]: e.target.value } })}><option value="">Size</option><option value="20">20'</option><option value="40">40'</option></select>
              : <label key={c.key} className="text-[11px] text-muted">{c.label}<input className={`${input} mt-0.5 block ${c.kind === 'date' ? 'w-36' : 'w-36'}`} type={c.kind === 'date' ? 'date' : 'text'} inputMode={c.kind === 'num' ? 'decimal' : undefined} value={v.info[c.key] ?? ''} onChange={(e) => setV({ ...v, info: { ...v.info, [c.key]: e.target.value } })} /></label>)}
          </div>
          {section === 'E' ? (
            <div className="flex flex-wrap items-end gap-2">
              <select className={input} value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}><option value="collection">Collection</option><option value="expense">Disbursement</option></select>
              <label className="text-[11px] text-muted">Amount (USD)<input className={`${input} mt-0.5 block w-32 text-right`} inputMode="decimal" value={v.amount ?? ''} onChange={(e) => setV({ ...v, amount: e.target.value })} /></label>
            </div>
          ) : (
            <div className="space-y-2">
              {spec.moneyGroups.map(([g, side]) => (
                <div key={g}><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{g}</p>
                  <div className="mt-1 flex flex-wrap gap-2">{cols.filter((c) => c.side === side).map((c) => (
                    <label key={c.key} className="text-[11px] text-muted">{c.label}<input className={`${input} mt-0.5 block w-28 text-right`} inputMode="decimal" placeholder="0.00" value={v.money[c.key] ?? ''} onChange={(e) => setV({ ...v, money: { ...v.money, [c.key]: e.target.value } })} /></label>))}</div></div>))}
            </div>
          )}
          {err && <p className="text-sm text-red-600">{err}</p>}
          <button className={primary} disabled={busy} onClick={() => void submit()}>Save row</button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[60rem] text-left text-[13px]">
          <thead>
            {section !== 'E' && (
              <tr className="text-[11px] uppercase tracking-wide text-muted">
                <th colSpan={spec.info.length + 1} />
                {spec.moneyGroups.map(([g, side]) => <th key={g} colSpan={cols.filter((c) => c.side === side).length} className="border-b border-line pb-1 text-center">{g}</th>)}
                <th colSpan={4} />
              </tr>
            )}
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="py-2 pr-2">Shipment</th>
              {spec.info.map((c) => <th key={c.key} className="py-2 pr-3 whitespace-nowrap">{c.label}</th>)}
              {section === 'E' && <th className="py-2 pr-3 text-right">Amount (USD)</th>}
              {cols.map((c) => <th key={c.key} className="py-2 pr-3 text-right whitespace-nowrap">{c.label}</th>)}
              {section !== 'E' && <th className="py-2 pr-3 text-right">Other</th>}
              {section !== 'E' && <th className="py-2 pr-3 text-right">Total</th>}
              {section !== 'E' && <th className="py-2 pr-3 text-right">Net</th>}
              <th className="py-2">Check</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const l0 = r.lines[0]
              return (
                <>
                  <tr key={r.key} className="cursor-pointer border-b border-line hover:bg-surface-2" onClick={() => setOpen(open === r.key ? null : r.key)}>
                    <td className="py-2 pr-2 font-mono text-xs"><RowOpen expanded={open === r.key}>{refs.get(l0.ff_shipment_id ?? '') ?? '—'}</RowOpen></td>
                    {spec.info.map((c) => <td key={c.key} className="py-2 pr-3 whitespace-nowrap">{r.info[c.key] || '—'}</td>)}
                    {section === 'E' && <td className="py-2 pr-3 text-right font-mono">{money(r.total)}</td>}
                    {cols.map((c) => <td key={c.key} className="py-2 pr-3 text-right font-mono">{r.money[c.key] === undefined ? '' : money(r.money[c.key])}</td>)}
                    {section !== 'E' && <td className="py-2 pr-3 text-right font-mono">{r.other.collection + r.other.expense > 0 ? money(r.other.collection + r.other.expense) : ''}</td>}
                    {section !== 'E' && <td className="py-2 pr-3 text-right font-mono">{money(r.total)}</td>}
                    {section !== 'E' && <td className="py-2 pr-3 text-right font-mono font-semibold">{money(r.net)}</td>}
                    <td className="py-2"><Chip label={checkLabel(r.worst)} />{r.lines.some((l) => dups.has(l.id)) && <span className="ml-1.5 text-[11px] font-semibold text-wa" title="The same charge for this booking or container is on another SOA">DUPLICATE</span>}</td>
                  </tr>
                  {open === r.key && (
                    <tr key={`${r.key}-d`} className="border-b border-line bg-surface-2">
                      <td colSpan={spec.info.length + cols.length + 6} className="px-3 py-3">
                        <table className="w-full max-w-4xl text-xs">
                          <thead><tr className="text-[11px] uppercase text-muted"><th className="py-1 text-left">Charge</th><th className="text-left">Type</th><th className="text-right">Billed</th><th className="text-right">Agreed</th><th className="text-right">Variance</th><th className="pl-4 text-left">Check</th><th /></tr></thead>
                          <tbody>{r.lines.map((l) => {
                            const diff = l.agreed_usd === null ? null : Math.round((l.billed_usd - l.agreed_usd) * 100) / 100
                            return (
                              <tr key={l.id} className="border-t border-line">
                                <td className="py-1.5">{l.charge}</td><td>{l.kind}</td><td className="text-right font-mono">{money(l.billed_usd)}</td><td className="text-right font-mono">{l.agreed_usd === null ? '—' : money(l.agreed_usd)}</td>
                                <td className="text-right font-mono">{diff === null ? '—' : money(diff)}</td>
                                <td className="pl-4"><Chip label={checkLabel(l.status, l.accepted)} />{l.accepted && l.accept_reason ? <span className="ml-2 text-muted">{l.accept_reason}</span> : null}{dups.get(l.id) ? <span className="ml-2 text-wa">also on {dups.get(l.id)}</span> : null}</td>
                                <td className="text-right whitespace-nowrap">
                                  {editable && !l.accepted && ['Above agreed', 'Below agreed', 'No agreed rate'].includes(l.status) && <button className={`${link} mr-3`} onClick={(e) => { e.stopPropagation(); void askText('Reason for accepting this difference (logged)').then((why) => { if (why) void onAccept(l.id, why, true) }) }}>Accept</button>}
                                  {editable && l.accepted && <button className={`${link} mr-3`} onClick={(e) => { e.stopPropagation(); void onAccept(l.id, '', false) }}>Undo accept</button>}
                                  {editable && (l.source === 'typed' || l.source === 'manual') && <button className="text-xs text-red-600 hover:underline" onClick={(e) => { e.stopPropagation(); if (window.confirm('Delete this charge line?')) void onDelete(l.id) }}>Delete</button>}
                                </td>
                              </tr>
                            )
                          })}</tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </>
              )
            })}
            {rows.length === 0 && <tr><td colSpan={spec.info.length + cols.length + 6} className="py-10 text-center text-muted">No rows yet.{editable ? ' Add a row or upload the agent\'s statement.' : ''}</td></tr>}
            {rows.length > 0 && section !== 'E' && (
              <tr className="border-t-2 border-line font-bold"><td className="py-2" colSpan={spec.info.length + 1}>Total</td>
                {cols.map((c) => <td key={c.key} className="py-2 pr-3 text-right font-mono">{money(sum(c.key))}</td>)}
                <td className="py-2 pr-3 text-right font-mono">{money(rows.reduce((n, r) => n + r.other.collection + r.other.expense, 0))}</td>
                <td className="py-2 pr-3 text-right font-mono">{money(rows.reduce((n, r) => n + r.total, 0))}</td>
                <td className="py-2 pr-3 text-right font-mono">{money(rows.reduce((n, r) => n + r.net, 0))}</td><td /></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Detention and demurrage: container, B/L, size, vessel, free days, total days, three slabs, recovery, commission, net payable. */
export function DdTab({ dd, refs, editable, busy, onSave, onRefresh }: {
  dd: SoaDdRow[]; refs: Map<string, string>; editable: boolean; busy: boolean; onSave: (id: string, slabs: { days: number; rate: number }[], commission: number) => Promise<boolean>; onRefresh: () => void
}) {
  return (
    <div className={`${card} p-6`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">One row per container of this month's bookings. Type the slabs (days and rate per day); recovery and net payable follow.</p>
        {editable && <button className={btn} disabled={busy} onClick={onRefresh}>Refresh from bookings</button>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[64rem] text-left text-[13px]">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            <th className="py-2 pr-2">Container</th><th className="pr-2">B/L</th><th className="pr-2">Size</th><th className="pr-2">Vessel</th><th className="pr-2 text-right">Free days</th><th className="pr-2 text-right">Total days</th>
            {[1, 2, 3].map((n) => <th key={n} className="pr-2 text-right">Slab {n} days × rate</th>)}<th className="pr-2 text-right">Recovery</th><th className="pr-2 text-right">Comm. %</th><th className="pr-2 text-right">Net payable</th><th /></tr></thead>
          <tbody>
            {dd.map((d) => <DdRow key={d.id} d={d} refText={refs.get(d.ff_shipment_id) ?? ''} editable={editable} busy={busy} onSave={onSave} />)}
            {dd.length === 0 && <tr><td colSpan={13} className="py-10 text-center text-muted">No containers yet. They appear for the bookings that this month's lines are tied to (press Refresh from bookings).</td></tr>}
            {dd.length > 0 && <tr className="border-t-2 border-line font-bold"><td className="py-2" colSpan={9}>Total (feeds section D)</td><td className="pr-2 text-right font-mono">{money(dd.reduce((n, d) => n + (d.recovery ?? 0), 0))}</td><td /><td className="pr-2 text-right font-mono">{money(dd.reduce((n, d) => n + (d.amount ?? 0), 0))}</td><td /></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
function DdRow({ d, refText, editable, busy, onSave }: { d: SoaDdRow; refText: string; editable: boolean; busy: boolean; onSave: (id: string, slabs: { days: number; rate: number }[], commission: number) => Promise<boolean> }) {
  const init = [0, 1, 2].map((i) => ({ days: d.slabs?.[i]?.days === undefined ? '' : String(d.slabs[i].days), rate: d.slabs?.[i]?.rate === undefined ? '' : String(d.slabs[i].rate) }))
  const [slabs, setSlabs] = useState(init)
  const [comm, setComm] = useState(d.commission_pct === null ? '' : String(d.commission_pct))
  useEffect(() => { setSlabs(init); setComm(d.commission_pct === null ? '' : String(d.commission_pct)) }, [d.slabs, d.commission_pct]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = (d.free_days ?? 0) + slabs.reduce((n, s) => n + (Number(s.days) || 0), 0)
  return (
    <tr className="border-b border-line" title={refText}>
      <td className="py-2 pr-2 font-mono text-xs">{d.container_no}</td><td className="pr-2">{d.bl_no ?? '—'}</td><td className="pr-2">{d.container ? `${d.container}'` : '—'}</td><td className="pr-2">{d.vessel ?? '—'}</td>
      <td className="pr-2 text-right">{d.free_days ?? '—'}</td><td className="pr-2 text-right">{total}</td>
      {slabs.map((s, i) => (
        <td key={i} className="pr-2 text-right whitespace-nowrap">
          {editable ? <><input className={`${input} h-8 w-14 text-right`} inputMode="numeric" value={s.days} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, days: e.target.value } : x)))} /> × <input className={`${input} h-8 w-16 text-right`} inputMode="decimal" value={s.rate} onChange={(e) => setSlabs(slabs.map((x, j) => (j === i ? { ...x, rate: e.target.value } : x)))} /></>
            : (s.days ? `${s.days} × ${money(Number(s.rate))}` : '—')}
        </td>))}
      <td className="pr-2 text-right font-mono">{d.recovery === null ? '—' : money(d.recovery)}</td>
      <td className="pr-2 text-right">{editable ? <input className={`${input} h-8 w-14 text-right`} inputMode="decimal" value={comm} onChange={(e) => setComm(e.target.value)} /> : (d.commission_pct ?? '—')}</td>
      <td className="pr-2 text-right font-mono font-semibold">{d.amount === null ? '—' : money(d.amount)}</td>
      <td className="text-right">{editable && <button className={link} disabled={busy} onClick={() => void onSave(d.id, slabs.filter((s) => s.days.trim() && s.rate.trim()).map((s) => ({ days: Number(s.days), rate: Number(s.rate) })), Number(comm || 0))}>Save</button>}</td>
    </tr>
  )
}

/** Every unmatched line: link it to a booking, or the Admin marks it Overhead with a reason. Finalise is refused while any is left. */
export function UnmatchedTab({ lines, editable, busy, onLink, onOverhead }: { lines: SoaLine[]; editable: boolean; busy: boolean; onLink: (id: string, ref: string) => Promise<boolean>; onOverhead: (id: string, reason: string, on: boolean) => Promise<boolean> }) {
  const open = lines.filter((l) => l.status === 'Not matched' && !l.overhead)
  const over = lines.filter((l) => l.status === 'Not matched' && l.overhead)
  const row = (l: SoaLine) => (
    <tr key={l.id} className="border-b border-line">
      <td className="py-2 pr-3">{l.section}</td><td className="pr-3">{l.charge}</td><td className="pr-3 font-mono text-xs">{l.bl_no ?? '—'}</td><td className="pr-3 font-mono text-xs">{l.container_no ?? '—'}</td>
      <td className="pr-3 text-right font-mono">{money(l.billed_usd)}</td><td className="pr-3 text-xs text-muted">{l.note ?? ''}</td>
      <td className="text-right whitespace-nowrap">
        {editable && !l.overhead && <button className={`${link} mr-3`} disabled={busy} onClick={() => { void askText('Link this line to a booking', { label: 'Booking number' }).then((r) => { if (r) void onLink(l.id, r) }) }}>Link to booking</button>}
        {editable && !l.overhead && <button className={link} disabled={busy} onClick={() => { void askText('Mark this line as an overhead', { label: 'Reason (logged)' }).then((r) => { if (r) void onOverhead(l.id, r, true) }) }}>Mark Overhead</button>}
        {l.overhead && <span className="mr-3 text-xs text-muted">Overhead: {l.overhead_reason}</span>}
        {editable && l.overhead && <button className={link} disabled={busy} onClick={() => void onOverhead(l.id, '', false)}>Undo</button>}
      </td>
    </tr>
  )
  const head = <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="py-2 pr-3 text-left">Sec.</th><th className="pr-3 text-left">Charge</th><th className="pr-3 text-left">B/L</th><th className="pr-3 text-left">Container</th><th className="pr-3 text-right">Billed</th><th className="pr-3 text-left">Note</th><th /></tr></thead>
  return (
    <div className={`${card} space-y-6 p-6`}>
      <div><p className="mb-2 text-sm font-semibold">To resolve ({open.length})</p>
        <table className="w-full text-left text-[13px]">{head}<tbody>{open.map(row)}{open.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-muted">Nothing to resolve. Every line is linked to a booking or marked Overhead.</td></tr>}</tbody></table></div>
      {over.length > 0 && <div><p className="mb-2 text-sm font-semibold">Overhead ({over.length})</p><table className="w-full text-left text-[13px]">{head}<tbody>{over.map(row)}</tbody></table></div>}
    </div>
  )
}

interface Charge { id: string; section: string; charge: string; size: string; direction: string; unit: string; currency: string; rate: number; valid_from: string; valid_to: string | null }
interface AgrFile { id: string; file_name: string; storage_path: string; version: number; valid_from: string | null; valid_to: string | null }
/** Read-only agreement panel: the agent's agreement file and agreed charges, read from the agent's profile (Phase 8). */
export function AgreementPanel({ agentId, monthStart }: { agentId: string; monthStart: string }) {
  const [charges, setCharges] = useState<Charge[] | null>(null)
  const [file, setFile] = useState<AgrFile | null | undefined>(undefined)
  const [url, setUrl] = useState('')
  useEffect(() => {
    void supabase.from('agent_agreed_charges').select('id, section, charge, size, direction, unit, currency, rate, valid_from, valid_to').eq('agent_id', agentId).order('charge').then(({ data }) => setCharges(((data as Charge[]) ?? []).map((c) => ({ ...c, rate: Number(c.rate) }))))
    void supabase.from('agent_doc_files').select('id, file_name, storage_path, version, valid_from, valid_to').eq('agent_id', agentId).eq('slot', 'AGREEMENT').is('deleted_at', null).order('version', { ascending: false }).limit(1).then(({ data }) => setFile(((data as AgrFile[]) ?? [])[0] ?? null))
  }, [agentId])
  const live = (charges ?? []).filter((c) => c.valid_from <= monthStart && (!c.valid_to || c.valid_to >= monthStart))
  const show = async () => { if (url) { setUrl(''); return } if (file) { const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(file.storage_path, 300); if (data) setUrl(data.signedUrl) } }
  return (
    <div className={`${card} space-y-3 p-5 text-sm`}>
      <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">Agreement · read only</p>
      {file === null && <p className="rounded-md bg-was px-3 py-2 text-wa">No agreement on file. Add it on the agent's profile. <Link to="/agents?list=agents" className="font-semibold underline">Open Agents</Link></p>}
      {file && (<div><p className="font-medium">{file.file_name} <span className="text-muted">v{file.version}</span></p><p className="text-xs text-muted">{file.valid_from ? `Valid ${fmtDate(file.valid_from)} to ${file.valid_to ? fmtDate(file.valid_to) : 'open'}` : 'No validity dates set'}</p>
        <button className={`${link} mt-1`} onClick={() => void show()}>{url ? 'Hide agreement' : 'View agreement'}</button>
        {url && <iframe title="Agency agreement" src={url} className="mt-2 h-[28rem] w-full rounded-md border border-line" />}</div>)}
      <div><p className="text-xs font-semibold text-muted">Agreed charges valid this month ({live.length})</p>
        {live.length === 0 ? <p className="mt-1 text-muted">None. Lines show NO RATE until charges are added on the agent's profile.</p> : (
          <table className="mt-1 w-full text-xs"><tbody>{live.map((c) => <tr key={c.id} className="border-t border-line"><td className="py-1">{c.charge}</td><td>{c.size === 'Any' ? '' : `${c.size}'`}</td><td className="text-right font-mono">{c.currency} {money(c.rate)}</td></tr>)}</tbody></table>)}</div>
    </div>
  )
}
