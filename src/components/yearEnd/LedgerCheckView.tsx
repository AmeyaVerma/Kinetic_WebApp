import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, Download, FileText, Upload } from 'lucide-react'
import { useAuthStore } from '../../store/useAuthStore'
import { drCr } from '../../lib/partyLedger'
import { openInTab } from '../../lib/openFile'
import { downloadBlob, writeWorkbook } from '../../lib/xlsxBook'
import { checkLedger, fyLabel, type CheckRow, type TheirLine } from '../../lib/yearLedger'
import { closeYear, ledgerFileUrl, readLedgerFile, readOne, reopenYear, saveLedger, uploadLedger, zohoYear, type YearList, type YearOne, type YearRow } from '../../lib/yearLedgerApi'
import { fmtDay } from '../ui/format'
import { Button } from '../ui/Button'
import { askText } from '../ui/askText'
import { toastError, toastOk } from '../ui/Toast'

const OPEN = '#opening'
/** Their opening balance is kept as the first line. */
const pack = (lines: TheirLine[], opening: number): TheirLine[] => [{ date: '', text: OPEN, ref: '', debit: opening > 0 ? opening : 0, credit: opening < 0 ? -opening : 0 }, ...lines]
const unpack = (l: TheirLine[] | null | undefined) => { const o = l?.[0]?.text === OPEN ? l[0] : null; return { opening: o ? o.debit - o.credit : 0, lines: o ? l!.slice(1) : l ?? [] } }
const STATUS: Record<CheckRow['status'], string> = { same: 'Matches', amount: 'Amount differs', ours: 'Only with us', theirs: 'Only with them' }
const num = (n: number | null) => (n == null ? '' : drCr(n))

/** One customer: their ledger beside ours and beside Zoho, what to do for each difference, and closing the year. */
export function LedgerCheckView({ row, list, back, again }: { row: YearRow; list: YearList; back: () => void; again: () => void }) {
  const company = useAuthStore((s) => s.activeCompanyId) ?? ''
  const [one, setOne] = useState<YearOne | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState('')
  const [zoho, setZoho] = useState<{ closing: number; differences: number; rows: CheckRow[] } | { error: string } | null>(null)
  const [tab, setTab] = useState<'them' | 'zoho'>('them'), [all, setAll] = useState(false), [note, setNote] = useState('')
  /** a file that could not be read as a table: its closing balance is typed */
  const [typed, setTyped] = useState<{ file: File; why: string; amount: string; side: 'Dr' | 'Cr' } | null>(null)
  const [off, setOff] = useState<number | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const load = useCallback(async () => { try { setOne(await readOne(row.party_id)) } catch (e) { setErr((e as Error).message) } }, [row.party_id])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!one || !list.zoho || zoho) return; let gone = false; void zohoYear(row.party_id, one, list.from, list.to).then((z) => { if (!gone) setZoho(z) }, () => { if (!gone) setZoho({ error: 'Zoho could not be read just now.' }) }); return () => { gone = true } }, [one, zoho, list, row.party_id])
  const saved = one?.saved ?? null, has = !!saved?.file_path, kept = useMemo(() => unpack(saved?.lines), [saved])
  const check = useMemo(() => (one ? checkLedger(one.docs, one.opening, kept, list.from, list.to) : null), [one, kept, list])
  const z = zoho && !('error' in zoho) ? zoho : null, byHand = has && !kept.lines.length
  const theirs = !check || !has ? null : byHand ? Number(saved!.their_closing) : check.theirs.closing, ours = check?.ours.closing ?? 0
  const zDiff = z?.differences ?? 0
  const differences = !check || theirs == null ? 0 : (byHand ? (Math.abs(theirs - ours) > 1 ? 1 : 0) : check.differences) + zDiff
  const closed = row.state === 'closed', use = list.may_use && !closed
  // our books changed since the last check (an invoice entered, a payment added): keep the new result
  const stale = use && has && check && theirs != null && (!list.zoho || zoho) && (Math.abs(Number(saved!.our_closing) - ours) > 0.004 || saved!.differences !== differences || (z ? Math.abs(Number(saved!.zoho_closing ?? NaN) - z.closing) > 0.004 || saved!.zoho_closing == null : false))
  const did = useRef('')
  useEffect(() => {
    if (!stale || !check || theirs == null) return
    const k = `${saved!.file_path} ${ours} ${differences} ${z?.closing}`; if (did.current === k) return; did.current = k
    void saveLedger(row.party_id, { path: saved!.file_path!, name: saved!.file_name ?? '', lines: saved!.lines ?? [], theirs, flipped: check.flipped, ours, zoho: z?.closing ?? null, differences }).then((why) => { if (!why) again() })
  }, [stale, check, theirs, ours, differences, z, saved, row.party_id, again])

  const keep = async (file: File, lines: TheirLine[], opening: number, closing: number | null) => {
    if (!one) return
    setBusy('Uploading…')
    const up = await uploadLedger(company, list.fy, row.party_id, file)
    if ('error' in up) { setBusy(''); toastError(up.error); return }
    const c = checkLedger(one.docs, one.opening, { lines, opening }, list.from, list.to), end = closing ?? c.theirs.closing
    const why = await saveLedger(row.party_id, { path: up.path, name: file.name, lines: lines.length ? pack(lines, opening) : [], theirs: end, flipped: c.flipped, ours: c.ours.closing, zoho: z?.closing ?? null, differences: (lines.length ? c.differences : Math.abs(end - c.ours.closing) > 1 ? 1 : 0) + zDiff })
    setBusy('')
    if (why) { toastError(why); return }
    setTyped(null); setAll(false); toastOk('Ledger saved and checked'); await load(); again()
  }
  const take = async (file: File) => {
    setBusy('Reading their ledger…'); setTyped(null); setOff(null)
    try { const t = await readLedgerFile(file); if (t.off) setOff(t.printed); await keep(file, t.lines, t.opening, null) } catch (e) { setTyped({ file, why: (e as Error).message, amount: '', side: 'Dr' }) }
    setBusy('')
  }
  const finish = async (without: boolean) => {
    let n = note
    if (without) { const w = await askText(`${row.name}: close without their ledger`, { label: 'Why no ledger is needed', okLabel: 'Close the year' }); if (!w?.trim()) return; n = w }
    const why = await closeYear(row.party_id, n, without)
    if (why) { toastError(why); return }
    toastOk(`${row.name} is closed for ${fyLabel(list.fy)}`); again(); back()
  }
  const rows = tab === 'zoho' ? z?.rows ?? [] : check?.rows ?? [], shown = all ? rows : rows.filter((r) => r.status !== 'same'), who = tab === 'zoho' ? 'Zoho' : 'Their books'
  const excel = async () => downloadBlob(await writeWorkbook([{ name: 'Ledger check', columns: ['Date', 'Type', 'Reference', 'Details', 'Our books', who, 'Difference', 'Status', 'What to do'], rows: rows.map((r) => ({ level: 0, cells: [fmtDay(r.date), r.kind, r.ref, r.note, r.ours == null ? '' : String(r.ours), r.theirs == null ? '' : String(r.theirs), String(r.diff), STATUS[r.status], r.todo] })) }]), `ledger-check-${row.name.replace(/[^A-Za-z0-9]+/g, '-')}-${fyLabel(list.fy)}.xlsx`)
  const tile = (label: string, n: number | null, sub: string, bad = false) => <div className="rounded-[12px] border border-line px-4 py-3"><p className="text-[12.5px] text-muted">{label}</p><p className={`text-[18px] font-semibold tabular-nums ${bad ? 'text-danger' : 'text-heading'}`}>{n == null ? 'None' : drCr(n)}</p><p className="text-[12px] text-muted">{sub}</p></div>
  const gap = (n: number | null) => (n == null ? '' : Math.abs(n - ours) <= 1 ? 'Same as ours' : `${drCr(n - ours).replace(/ (Dr|Cr)$/, '')} apart from ours`)
  const tabBtn = (k: 'them' | 'zoho', label: string) => <button type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-full border px-3 py-1.5 text-[12.5px] font-medium ${tab === k ? 'border-primary bg-primary text-primary-ink' : 'border-line text-body hover:bg-surface-2'}`}>{label}</button>
  if (err) return <p className="text-sm text-danger">{err}</p>
  return (
    <div className="space-y-4" data-testid="ledger-check">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={back} className="inline-flex min-h-9 items-center gap-1.5 rounded-btn border border-line px-3 text-[12.5px] font-medium hover:bg-surface-2"><ArrowLeft size={14} />All customers</button>
        <b className="min-w-0 flex-1 text-[15px] text-heading">{row.name}</b>
        {has && <button type="button" onClick={() => void openInTab(() => ledgerFileUrl(saved!.file_path!))} className="inline-flex min-h-9 items-center gap-1.5 text-[12.5px] font-medium text-link hover:underline"><FileText size={14} />{saved!.file_name || 'Their ledger'}</button>}
        {use && <Button variant={has ? 'secondary' : 'primary'} disabled={!one || !!busy} onClick={() => pick.current?.click()}><span className="inline-flex items-center gap-2"><Upload size={15} />{busy || (has ? 'Upload a newer one' : 'Upload their ledger')}</span></Button>}
        <input ref={pick} type="file" accept=".xlsx,.xls,.csv,.pdf,.jpg,.jpeg,.png" className="hidden" aria-label="Their ledger" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void take(f) }} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {tile('Closing balance here', check ? ours : null, `on ${fmtDay(list.to)}`)}
        {tile('In the customer’s books', theirs, has ? gap(theirs) : 'No ledger yet', theirs != null && Math.abs(theirs - ours) > 1)}
        {tile('In Zoho', z?.closing ?? null, !list.zoho ? 'Zoho is not connected' : !zoho ? 'Reading Zoho…' : 'error' in zoho ? zoho.error : gap(z!.closing), !!z && Math.abs(z.closing - ours) > 1)}
      </div>
      {typed && (
        <form className="space-y-3 rounded-[12px] border border-line p-4" onSubmit={(e) => { e.preventDefault(); const n = Number(typed.amount.replace(/,/g, '')); if (!typed.amount.trim() || !Number.isFinite(n)) { toastError('Type the closing balance of their ledger.'); return } void keep(typed.file, [], 0, typed.side === 'Dr' ? Math.abs(n) : -Math.abs(n)) }}>
          <p className="text-sm">{typed.why} Type the closing balance it shows, and the file is kept with it.</p>
          <div className="flex flex-wrap items-center gap-2">
            <input inputMode="decimal" autoFocus value={typed.amount} onChange={(e) => setTyped({ ...typed, amount: e.target.value })} aria-label="Closing balance" placeholder="Closing balance ₹" className="min-h-10 w-44 rounded-btn border border-line bg-surface px-3 text-sm" />
            <select value={typed.side} onChange={(e) => setTyped({ ...typed, side: e.target.value as 'Dr' | 'Cr' })} aria-label="Who owes" className="min-h-10 rounded-btn border border-line bg-surface px-3 text-sm"><option value="Dr">They owe us</option><option value="Cr">We owe them</option></select>
            <Button type="submit" disabled={!!busy}>Save ledger</Button><Button type="button" variant="secondary" onClick={() => setTyped(null)}>Cancel</Button>
          </div>
        </form>
      )}
      {off != null && <p role="alert" className="flex items-start gap-2 rounded-[12px] border border-line px-4 py-3 text-sm"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" />Their file prints a closing balance of ₹{off.toLocaleString('en-IN')}, but its lines do not add up to that. A page may be missing: ask them for the full ledger.</p>}
      {(has || z) && <>
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Compared with">
          {tabBtn('them', `Customer’s books${has ? ` (${byHand ? (Math.abs((theirs ?? 0) - ours) > 1 ? 1 : 0) : check!.differences})` : ''}`)}{list.zoho && tabBtn('zoho', `Zoho${z ? ` (${zDiff})` : ''}`)}
          <label className="ml-auto flex min-h-9 items-center gap-2 text-[12.5px]"><input type="checkbox" className="h-4 w-4 accent-primary" checked={all} onChange={(e) => setAll(e.target.checked)} />Show matching lines too</label>
          {rows.length > 0 && <button type="button" onClick={() => void excel()} className="inline-flex min-h-9 items-center gap-1.5 rounded-btn border border-line px-3 text-[12.5px] font-medium hover:bg-surface-2"><Download size={14} />Excel</button>}
        </div>
        {tab === 'them' && !has ? <p className="text-sm text-muted">Upload their ledger to compare.</p> : tab === 'them' && byHand ? <p className="text-sm text-muted">Only the closing balance was typed, so there are no lines to compare. Ask for an Excel or a PDF from their accounts program to see every line.</p>
          : tab === 'zoho' && !z ? <p className="text-sm text-muted">{zoho && 'error' in zoho ? zoho.error : 'Reading Zoho…'}</p>
          : !shown.length ? <p className="rounded-[12px] border border-line px-4 py-5 text-center text-sm">{all ? 'No lines in this year.' : `Every line matches${rows.length ? ` (${rows.length})` : ''}.`}</p> : (
            <div className="overflow-x-auto rounded-[12px] border border-line">
              <table className="w-full min-w-[760px] text-[13px]">
                <thead><tr className="bg-surface-2 text-left text-[12px] text-muted">{['Date', 'Entry', 'Our books', who, 'Difference', 'What to do'].map((h, i) => <th key={h} className={`px-3 py-2 font-semibold ${i > 1 && i < 5 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                <tbody>{shown.map((r, i) => <tr key={i} className="border-t border-line align-top" data-testid={`row-${r.status}`}>
                  <td className="whitespace-nowrap px-3 py-2">{fmtDay(r.date)}</td>
                  <td className="px-3 py-2"><b className="text-heading">{r.kind === r.ref ? r.kind : `${r.kind} ${r.ref}`}</b>{r.note && <span className="block text-[12px] text-muted">{r.note}</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(r.ours)}</td><td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(r.theirs)}</td>
                  <td className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${r.status === 'same' ? 'text-muted' : 'font-semibold text-danger'}`}>{r.status === 'same' ? '' : drCr(r.diff)}</td>
                  <td className="min-w-[200px] px-3 py-2">{r.todo || 'Matches'}</td></tr>)}</tbody>
              </table>
            </div>
          )}
      </>}
      {closed ? (
        <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line px-4 py-3 text-sm"><span className="min-w-0 flex-1">Closed by {row.closed_by} on {fmtDay(row.closed_at)}.{row.close_note ? ` ${row.close_note}` : ''}</span>
          {list.admin && list.may_use && <Button variant="secondary" size="sm" onClick={async () => { const why = await reopenYear(row.party_id); if (why) toastError(why); else { toastOk('Open again'); again() } }}>Open again</Button>}</div>
      ) : use && (
        <div className="flex flex-wrap items-end gap-3 border-t border-line pt-4">
          {has && differences > 0 && <label className="min-w-[240px] flex-1 text-[12.5px] text-muted">What the difference is<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Example: TST2627004 reaches them in April" className="mt-1 block min-h-10 w-full rounded-btn border border-line bg-surface px-3 text-sm text-body" /></label>}
          <span className="flex flex-wrap gap-2 sm:ml-auto">
            {!has && list.admin && <Button variant="secondary" onClick={() => finish(true)}>No ledger needed</Button>}
            <Button disabled={!has || (differences > 0 && !note.trim())} why={!has ? 'Upload their ledger first' : 'Type what the difference is'} onClick={() => finish(false)}>Close this customer’s year</Button>
          </span>
        </div>
      )}
    </div>
  )
}
