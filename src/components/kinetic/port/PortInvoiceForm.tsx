import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { useAuthStore } from '../../../store/useAuthStore'
import { PageHeader } from '../../ui/PageHeader'
import { Card, CardHeader } from '../../ui/Card'
import { Button } from '../../ui/Button'
import { DateInput } from '../../ui/DateInput'
import { UploadButton } from '../../ui/UploadButton'
import { field, fieldBox, fieldLabel } from '../../agents/AgreementEditor'
import { containerNoProblem } from '../../../lib/containerNo'
import { fmtDate } from '../../../lib/dates'
import { linesOfFile } from '../../../lib/lineInvoiceRead'
import { ourShare, pastePortRows, readPortInvoice, splitLump, type PortRow, type SplitMethod } from '../../../lib/portInvoiceRead'
import { klRpc } from '../../../pages/kinetic/klRelease'
import { costWord, matchBoxes, money, type PortMatch, type SplitCost } from '../../../pages/kinetic/klPort'
import { NV_COST_TYPES } from '../../../lib/nvCostType'
import { useFeature } from '../../../lib/features'

/** A row while typing. who: '' = follow the match (ours when a booking is found), 'other' = another party's, else the booking chosen. */
interface Row { key: number; no: string; size: string; charge: string; amount: string; who: string }
const TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const tight = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')
const n = (v: string) => { const t = v.replace(/[,\s₹$]/g, ''); return t === '' ? null : Number(t) }
const tap = 'max-md:min-h-[40px]'

export async function uploadPortFile(f: File): Promise<{ path: string; error: string | null }> {
  if (!TYPES.includes(f.type)) return { path: '', error: 'Only a PDF, JPG or PNG can be uploaded.' }
  if (f.size > 15 * 1024 * 1024) return { path: '', error: 'A file can be at most 15 MB.' }
  const path = `${useAuthStore.getState().activeCompanyId}/purchase-bills/${Date.now()}-${f.name.replace(/[^A-Za-z0-9._-]+/g, '-')}`
  const { error } = await supabase.storage.from('ff-doc-files').upload(path, f, { contentType: f.type, upsert: false })
  return { path, error: error ? `The file could not be uploaded: ${error.message}` : null }
}

/**
 * Adding a surveyor's port invoice (D9): the file is read, each container is matched to our booking, and the person checks the split before saving.
 * An amount printed per container is kept as it is. A lump sum is asked every time: by TEU (suggested) or equally per container. All of it can be typed by
 * hand or pasted from Excel. What belongs to other parties stays on the list, marked, and is not booked.
 */
export function PortInvoiceForm({ onClose, onSaved, start = 'port' }: { onClose: () => void; onSaved: (msg: string) => Promise<void>; start?: SplitCost }) {
  const more = useFeature('purchase_once') // SQL 3661: slot, haulage and other bills over several bookings, too
  const [chosen, setCost] = useState<SplitCost>(start)
  const cost: SplitCost = more ? chosen : 'port'
  const [ref, setRef] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [reading, setReading] = useState(false)
  const [said, setSaid] = useState('')
  const [h, setH] = useState({ vendor: '', no: '', date: '', due: '', currency: 'INR', taxable: '', gst: '', note: '' })
  const [rows, setRows] = useState<Row[]>([])
  const [mode, setMode] = useState<'container' | 'lump'>('container')
  const [how, setHow] = useState<'teu' | 'equal' | ''>('')
  const [typed, setTyped] = useState(false) // amounts changed by hand after a split
  const [matches, setMatches] = useState<Map<string, PortMatch[]>>(new Map())
  const [check, setCheck] = useState<{ stop: string | null; warn: string[] }>({ stop: null, warn: [] })
  const [checked, setChecked] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [paste, setPaste] = useState<string | null>(null)
  const [others, setOthers] = useState({ q20: '', q40: '' })
  const key = useRef(1)
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => { back.current?.focus({ preventScroll: true }) }, [])
  const row = (r: Partial<PortRow> = {}, who = ''): Row => ({ key: key.current++, no: r.containerNo ?? '', size: r.size ?? '', charge: r.charge ?? '', amount: r.amount == null ? '' : String(r.amount), who })
  const set = (k: keyof typeof h) => (v: string) => setH((x) => ({ ...x, [k]: v }))
  // the containers of a booking, for a bill that names bookings and not containers
  const addBooking = async () => {
    setErr('')
    const named = ref.trim().toUpperCase() // the booking the person typed, also when a container was on another booking nearer the invoice date
    const r = await klRpc('kl_booking_boxes', { p_ref: named }), found = (r.data as { container_no: string; size: string | null }[] | null) ?? []
    if (r.error) { setErr(r.error); return }
    if (!found.length) { setErr(`${ref.trim().toUpperCase()} has no containers yet.`); return }
    setRows((x) => { const have = new Set(x.map((y) => tight(y.no))); return [...x.filter((y) => y.no.trim() || y.amount.trim()), ...found.filter((b) => !have.has(b.container_no)).map((b) => row({ containerNo: b.container_no, size: b.size ?? '', charge: x.at(-1)?.charge || (cost === 'port' ? '' : costWord(cost)) }, named))] })
    setRef(''); setHow(''); setChecked(false)
  }
  const patch = (k: number, p: Partial<Row>) => { setChecked(false); setRows((x) => x.map((r) => (r.key === k ? { ...r, ...p } : r))) }

  const read = async (f: File) => {
    setErr(''); setSaid('')
    if (!TYPES.includes(f.type) || f.size > 15 * 1024 * 1024) { setErr(f.size > 15 * 1024 * 1024 ? 'A file can be at most 15 MB.' : 'Only a PDF, JPG or PNG can be uploaded.'); return }
    setFile(f); setReading(true)
    const lines = await linesOfFile(f, f.name)
    setReading(false)
    const r = lines ? readPortInvoice(lines) : null
    if (!r || (!r.no && !r.rows.length && r.total === null)) { setSaid('Nothing could be read from this file. Type the invoice below; the file is kept with it.'); if (!rows.length) setRows([row()]); return }
    setH((x) => ({ ...x, vendor: x.vendor || r.vendor || '', no: r.no ?? x.no, date: r.date ?? x.date, due: r.due ?? x.due, currency: r.currency ?? x.currency, taxable: r.taxable?.toString() ?? x.taxable, gst: r.gst?.toString() ?? x.gst }))
    setRows(r.rows.length ? r.rows.map((y) => row(y)) : [row()]); setMode(r.perContainer ? 'container' : 'lump'); setHow(''); setTyped(false); setChecked(false)
    const boxes = new Set(r.rows.map((y) => y.containerNo)).size
    setSaid(`Read ${boxes} container${boxes === 1 ? '' : 's'}${r.perContainer ? ' with an amount for each' : boxes ? '. No amount per container was found, so choose how to split the amount' : ''}. Check everything against the paper.`)
  }

  // our bookings of the containers typed so far
  const boxes = useMemo(() => [...new Set(rows.map((r) => tight(r.no)).filter((x) => /^[A-Z]{4}\d{7}$/.test(x)))].sort(), [rows])
  const boxKey = boxes.join(',')
  useEffect(() => { let live = true; const t = setTimeout(() => { void matchBoxes(boxKey ? boxKey.split(',') : [], h.date).then((r) => { if (live) { setMatches((old) => { if (JSON.stringify([...old]) !== JSON.stringify([...r.map])) setChecked(false); return r.map }); if (r.error) setErr(r.error) } }) }, 250); return () => { live = false; clearTimeout(t) } }, [boxKey, h.date])
  const bookingOf = (r: Row): PortMatch | null => (r.who === 'other' ? null : (matches.get(tight(r.no)) ?? []).find((m) => !r.who || m.booking_id === r.who || m.booking_ref.toUpperCase() === r.who) ?? null)
  // the lump sum shared over the rows the person has listed
  const taxable = n(h.taxable) ?? 0, gst = n(h.gst) ?? 0
  const applySplit = (m: 'teu' | 'equal', list = rows) => {
    const s = splitLump(taxable, list, m)
    if (!s) { setErr(!(taxable > 0) ? 'Type the amount before tax first.' : m === 'teu' ? 'Type the size (20 or 40) of every container to split by TEU.' : 'Add the containers first.'); setHow(''); return }
    setErr(''); setHow(m); setTyped(false); setChecked(false); setRows(list.map((r, i) => ({ ...r, amount: String(s[i]) })))
  }
  const share = ourShare(rows.map((r) => ({ amount: n(r.amount), ours: !!bookingOf(r) })), taxable, gst)
  const mine = rows.filter((r) => bookingOf(r))
  const perBooking = useMemo(() => { const m = new Map<string, { ref: string; boxes: Set<string>; sum: number }>(); for (const r of rows) { const b = bookingOf(r); if (!b) continue; const x = m.get(b.booking_id) ?? { ref: b.booking_ref, boxes: new Set(), sum: 0 }; x.boxes.add(tight(r.no)); x.sum += n(r.amount) ?? 0; m.set(b.booking_id, x) } return [...m.values()] }, [rows, matches]) // eslint-disable-line react-hooks/exhaustive-deps
  const linesOut = () => rows.map((r) => ({ container_no: tight(r.no), size: r.size.trim(), charge: r.charge.trim(), amount: String(n(r.amount) ?? ''), booking_id: bookingOf(r)?.booking_id ?? '' }))
  // the same invoice again, or a container charged before, is said while typing
  const lineKey = JSON.stringify(linesOut().map((l) => [l.container_no, l.charge, l.booking_id]))
  useEffect(() => {
    if (!h.no.trim() || !h.vendor.trim()) { setCheck({ stop: null, warn: [] }); return }
    let live = true
    const t = setTimeout(() => { void klRpc('kl_port_invoice_check', { p_vendor: h.vendor, p_no: h.no, p_lines: linesOut(), p_except: null }).then((r) => { if (live && r.data) setCheck(r.data as { stop: string | null; warn: string[] }) }) }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [h.no, h.vendor, lineKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const problem = (): string => {
    if (!h.vendor.trim()) return 'Type who sent the invoice.'
    if (!h.no.trim()) return 'Type the invoice number.'
    if (!h.date) return 'Type the invoice date.'
    if (!(taxable > 0)) return 'Type the amount before tax.'
    if (Number.isNaN(gst) || gst < 0) return 'The tax is not a number.'
    if (check.stop) return check.stop
    if (!rows.length) return 'Add the containers of the invoice.'
    if (mode === 'lump' && !how && !typed) return 'Choose how the lump sum is split: by TEU or equally per container.'
    const bad = rows.find((r) => n(r.amount) === null || Number.isNaN(n(r.amount)) || (n(r.amount) ?? 0) < 0)
    if (bad) return `${tight(bad.no) || 'A row'} has no amount.`
    if (!mine.length) return 'None of the containers is ours, so there is nothing to book.'
    if (Math.abs(share.left) > 1) return `The rows make ${money(h.currency, share.sum)}, the invoice ${money(h.currency, taxable)} before tax. ${share.left > 0 ? `${money(h.currency, share.left)} is missing: correct a row or add it as another party's.` : 'Correct a row.'}`
    if (!checked) return 'Tick that you checked the split against the paper.'
    return ''
  }
  const save = async () => {
    const p = problem(); if (p) { setErr(p); return }
    setBusy(true); setErr('')
    let path = ''
    if (file) { const up = await uploadPortFile(file); if (up.error) { setBusy(false); setErr(up.error); return } path = up.path }
    const split: SplitMethod = mode === 'container' ? 'container' : typed ? 'typed' : how || 'typed'
    const r = await klRpc('kl_port_invoice_save', { p: { vendor: h.vendor, invoice_no: h.no, inv_date: h.date, due_date: h.due, currency: h.currency, taxable: String(taxable), gst: String(gst), split_method: split, ...(more ? { cost_type: cost } : {}), note: h.note, path, file_name: file?.name ?? '', lines: linesOut() } })
    setBusy(false)
    if (r.error || r.missing) { setErr(r.error ?? 'Port invoices are not switched on yet.'); return }
    await onSaved(`Saved. ${money(h.currency, share.total)} of ${h.no.trim()} is booked on ${perBooking.map((b) => b.ref).join(', ')}.${file ? '' : ' Add its file later from the list, so it can be paid.'}`)
  }

  // going back must not lose a typed invoice
  const leave = () => { if (!(file || h.vendor || h.no || rows.length) || window.confirm('Leave without saving? What you typed here will be lost.')) onClose() }

  const cell = `${field} px-2`
  const other = rows.length - mine.length
  return (
    <div className="space-y-5" data-testid="port-form">
      <button ref={back} type="button" className={`text-fs-body font-semibold text-link hover:underline ${tap}`} onClick={leave}>← Port invoices</button>
      <PageHeader title={cost === 'port' ? 'Add a port invoice' : 'Split an invoice over bookings'} subtitle="Our containers are found by their numbers. Containers of other parties stay on the list and are left out" />

      <Card className="flex flex-wrap items-center gap-3 px-5 py-4">
        <UploadButton busy={reading} onFile={(f) => void read(f)} testId="port-file">{file ? 'Choose another file' : 'Choose the invoice (PDF or photo)'}</UploadButton>
        <p className="min-w-0 flex-1 text-fs-body text-text-2">{reading ? 'Reading the file…' : file ? file.name : 'Or type it below. Without its file it cannot be paid from Invoicing yet.'}</p>
        {said && <p role="status" className="w-full text-fs-body text-text">{said}</p>}
      </Card>

      <Card><CardHeader title="Invoice" /><div className="grid gap-3 border-t border-border px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
        {more && <label className={`${fieldLabel} sm:col-span-2 lg:col-span-4`}>What it is for<select className={`${field} max-w-xs`} value={cost} onChange={(e) => setCost(e.target.value as SplitCost)} data-testid="port-cost">{(['port', ...NV_COST_TYPES] as SplitCost[]).map((c) => <option key={c} value={c}>{costWord(c)}</option>)}</select></label>}
        <label className={`${fieldLabel} lg:col-span-2`}>{cost === 'port' ? 'From (surveyor or agency)' : 'From (who sent it)'}<input className={field} value={h.vendor} onChange={(e) => set('vendor')(e.target.value)} /></label>
        <label className={fieldLabel}>Invoice number<input className={field} value={h.no} aria-invalid={!!check.stop || undefined} aria-describedby={check.stop ? 'port-stop' : undefined} onChange={(e) => set('no')(e.target.value)} /></label>
        <label className={fieldLabel}>Currency<select className={field} value={h.currency} onChange={(e) => set('currency')(e.target.value)}>{['INR', 'USD', 'EUR', 'AED'].map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className={fieldLabel}>Invoice date<DateInput value={h.date} onChange={set('date')} aria-label="Invoice date" /></label><label className={fieldLabel}>Due date<DateInput value={h.due} onChange={set('due')} aria-label="Due date" /></label>
        <label className={fieldLabel}>Whole invoice before tax<input className={`${field} text-right tabular-nums`} inputMode="decimal" value={h.taxable} onChange={(e) => { set('taxable')(e.target.value); if (how) { setHow(''); setChecked(false) } }} /></label>
        <label className={fieldLabel}>Tax on it<input className={`${field} text-right tabular-nums`} inputMode="decimal" value={h.gst} onChange={(e) => set('gst')(e.target.value)} /></label>
        {check.stop && <p id="port-stop" role="alert" className="text-fs-body font-semibold text-danger sm:col-span-2 lg:col-span-4">{check.stop}</p>}
      </div></Card>

      <Card>
        <CardHeader title="Containers" action={<span className="text-fs-body text-text-2">{new Set(mine.map((r) => tight(r.no))).size} of our containers, {other} row{other === 1 ? '' : 's'} left out</span>} />
        <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border px-5 py-3 text-fs-body text-text"><legend className="sr-only">How the invoice is priced</legend>
          <label className={`inline-flex items-center gap-2 ${tap}`}><input type="radio" name="port-mode" checked={mode === 'container'} onChange={() => { setMode('container'); setHow(''); setChecked(false) }} /> An amount for each container</label>
          <label className={`inline-flex items-center gap-2 ${tap}`}><input type="radio" name="port-mode" checked={mode === 'lump'} onChange={() => { setMode('lump'); setChecked(false) }} /> One lump sum</label>
          {mode === 'lump' && <div role="group" aria-label="Split the lump sum" className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface-head px-3 py-2"><span className="font-semibold">Split {money(h.currency, taxable)}:</span>
            {([['teu', "By TEU, 40' counts twice (suggested)"], ['equal', 'Equally per container']] as const).map(([k, w]) => <button key={k} type="button" aria-pressed={how === k && !typed} onClick={() => applySplit(k)} className={`rounded-btn border px-3 py-1.5 font-medium ${tap} ${how === k && !typed ? 'border-accent bg-accent-tint' : 'border-border bg-surface hover:bg-surface-head'}`}>{w}</button>)}{typed && <span className="text-text-2">Changed by hand</span>}</div>}
        </fieldset>
        {rows.length > 0 && <div className="border-t border-border px-5 py-3 md:overflow-x-auto">
          <table className="w-full text-fs-body max-md:block"><caption className="sr-only">Containers of the invoice</caption>
            <thead className="max-md:sr-only"><tr className="text-left text-fs-caption font-semibold text-text-2"><th scope="col" className="w-[150px] pb-1 pr-2">Container</th><th scope="col" className="w-[84px] pb-1 pr-2">Size</th><th scope="col" className="pb-1 pr-2">Charge</th><th scope="col" className="w-[130px] pb-1 pr-2 text-right">Amount</th><th scope="col" className="min-w-[230px] pb-1 pr-2">Whose</th><th scope="col" className="w-9"><span className="sr-only">Remove</span></th></tr></thead>
            <tbody className="max-md:block max-md:space-y-3">{rows.map((r, i) => {
              const all = matches.get(tight(r.no)) ?? [], b = bookingOf(r), odd = r.no.trim() ? containerNoProblem(r.no) : null, name = tight(r.no) || `row ${i + 1}`
              return <tr key={r.key} className="align-top max-md:grid max-md:grid-cols-2 max-md:gap-2 max-md:rounded-card max-md:border max-md:border-border max-md:p-3">
                <td className="py-1 pr-2 max-md:p-0"><input aria-label={`Container ${i + 1}`} className={`${cell} uppercase`} value={r.no} placeholder="ABCD1234567" onChange={(e) => patch(r.key, { no: e.target.value, who: '' }) /* another number is matched afresh */} />{odd && <span className="mt-0.5 block text-fs-caption text-warning">{odd}</span>}</td>
                <td className="py-1 pr-2 max-md:p-0"><input aria-label={`Size of ${name}`} className={cell} value={r.size} placeholder={b?.size ?? '20GP'} onChange={(e) => { patch(r.key, { size: e.target.value.toUpperCase() }); if (how === 'teu') setHow('') }} /></td>
                <td className="py-1 pr-2 max-md:p-0"><input aria-label={`Charge of ${name}`} className={cell} value={r.charge} placeholder={costWord(cost)} onChange={(e) => patch(r.key, { charge: e.target.value })} /></td>
                <td className="py-1 pr-2 max-md:p-0"><input aria-label={`Amount of ${name}`} className={`${cell} text-right tabular-nums`} inputMode="decimal" value={r.amount} placeholder="Amount" onChange={(e) => { patch(r.key, { amount: e.target.value }); if (mode === 'lump') setTyped(true) }} /></td>
                <td className="py-1 pr-2 max-md:col-span-2 max-md:p-0"><select aria-label={`Whose is ${name}`} className={`${cell} ${b ? 'font-semibold' : 'text-text-2'}`} value={b ? b.booking_id : 'other'} onChange={(e) => patch(r.key, { who: e.target.value })}>
                  {all.map((m) => <option key={m.booking_id} value={m.booking_id}>Ours: {m.booking_ref}, {m.direction.toLowerCase()}, {fmtDate(m.day)}</option>)}<option value="other">Other party, left out</option></select>
                  {all.length > 1 && b && !r.who && <span className="mt-0.5 block text-fs-caption text-text-2">It was on {all.length} of our bookings. The one closest to the invoice date is chosen.</span>}{b && b.away > 60 && <span className="mt-0.5 block text-fs-caption text-warning">That booking is {b.away} days away from the invoice date. Check it.</span>}</td>
                <td className="py-1 max-md:col-span-2 max-md:p-0 max-md:text-right"><button type="button" aria-label={`Remove ${name}`} title="Remove" className="inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-btn text-text-2 hover:bg-surface-head hover:text-danger max-md:h-10 max-md:px-3" onClick={() => { setRows((x) => x.filter((y) => y.key !== r.key)); setHow(''); setChecked(false) }}><X size={15} aria-hidden="true" /><span className="md:hidden">Remove</span></button></td></tr>
            })}</tbody></table></div>}
        <div className="flex flex-wrap items-end gap-3 border-t border-border px-5 py-3">
          <Button size="sm" variant="secondary" className={tap} onClick={() => { setRows((x) => [...x, row({ charge: x.at(-1)?.charge })]); setHow('') }}>+ Add a container</Button>
          <Button size="sm" variant="secondary" className={tap} onClick={() => setPaste(paste === null ? '' : null)}>Paste from Excel</Button>
          {more && <span className="flex flex-wrap items-end gap-2"><label className={fieldLabel}>All containers of a booking<input className={`${fieldBox} block w-44 uppercase`} value={ref} placeholder="Booking number" onChange={(e) => setRef(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && ref.trim()) { e.preventDefault(); void addBooking() } }} data-testid="port-booking" /></label>
            <Button size="sm" variant="secondary" className={tap} disabled={!ref.trim()} why="Type the booking number" onClick={() => void addBooking()}>Add them</Button></span>}
          <span className="flex flex-wrap items-end gap-2"><label className={fieldLabel}>Other parties: 20'<input className={`${fieldBox} block w-16`} inputMode="numeric" value={others.q20} onChange={(e) => setOthers({ ...others, q20: e.target.value })} /></label><label className={fieldLabel}>40'<input className={`${fieldBox} block w-16`} inputMode="numeric" value={others.q40} onChange={(e) => setOthers({ ...others, q40: e.target.value })} /></label>
            <Button size="sm" variant="secondary" className={tap} disabled={!(Number(others.q20) + Number(others.q40) > 0)} why="Type how many" onClick={() => { const add = [...Array(Math.min(200, Number(others.q20) || 0)).fill('20'), ...Array(Math.min(200, Number(others.q40) || 0)).fill('40')].map((z) => row({ size: z, charge: '' }, 'other')); setRows((x) => [...x, ...add]); setOthers({ q20: '', q40: '' }); setHow(''); setChecked(false) }}>Add them</Button></span>
        </div>
        {paste !== null && <div className="space-y-2 border-t border-border px-5 py-3"><label className={fieldLabel}>Paste rows with the container number, size, charge and amount, in any order<textarea autoFocus rows={4} className={`${field} mt-1 font-mono`} value={paste} onChange={(e) => setPaste(e.target.value)} /></label>
          <Button size="sm" className={tap} disabled={!paste.trim()} onClick={() => { const p = pastePortRows(paste); if (!p.length) { setErr('Nothing could be read from what was pasted.'); return } setErr(''); setRows((x) => [...x.filter((r) => r.no.trim() || r.amount.trim()), ...p.map((y) => row(y))]); setPaste(null); setHow(''); setChecked(false); if (p.every((y) => y.amount !== null)) setMode('container') }}>Add the rows</Button></div>}
      </Card>

      <Card className="px-5 py-4 text-fs-body text-text" aria-live="polite">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1"><h3 className="text-fs-section font-semibold">What is booked</h3>
            {perBooking.length === 0 ? <p className="text-text-2">Nothing yet. None of the containers is found on our bookings.</p> : <ul className="space-y-0.5">{perBooking.map((b) => <li key={b.ref} className="flex flex-wrap justify-between gap-x-4"><span><b className="font-semibold">{b.ref}</b>, {b.boxes.size} container{b.boxes.size === 1 ? '' : 's'}</span><span className="tabular-nums">{money(h.currency, b.sum)}</span></li>)}</ul>}
            {other > 0 && <p className="text-text-2">Other parties, left out: {money(h.currency, share.sum - share.ours)}</p>}
            {Math.abs(share.left) > 0.005 && taxable > 0 && rows.length > 0 && <p className="font-semibold text-danger">{share.left > 0 ? `${money(h.currency, share.left)} of the invoice is not on a row yet.` : `The rows are ${money(h.currency, -share.left)} more than the invoice.`}</p>}
            {check.warn.map((w) => <p key={w} className="font-semibold text-warning">{w}</p>)}</div>
          <dl className="min-w-[220px] max-sm:w-full"><div className="flex justify-between gap-6"><dt className="text-text-2">Our share before tax</dt><dd className="tabular-nums">{money(h.currency, share.ours)}</dd></div><div className="flex justify-between gap-6"><dt className="text-text-2">Our part of the tax</dt><dd className="tabular-nums">{money(h.currency, share.tax)}</dd></div><div className="mt-1 flex justify-between gap-6 border-t border-border pt-1 text-fs-section font-semibold"><dt>We pay</dt><dd className="tabular-nums" data-testid="port-pay">{money(h.currency, share.total)}</dd></div></dl>
        </div>
        <label className={`${fieldLabel} mt-3`}>Note<input className={field} value={h.note} onChange={(e) => set('note')(e.target.value)} /></label>
        <label className={`mt-3 flex items-center gap-2 ${tap}`}><input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => { setChecked(e.target.checked); setErr('') }} /> I checked the containers and the split against the paper</label>
        <div className="mt-3 flex flex-wrap items-center gap-3"><Button className={tap} disabled={busy || reading} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button><Button variant="ghost" className={tap} onClick={leave}>Cancel</Button>{err && <p role="alert" className="text-danger">{err}</p>}</div>
      </Card>
    </div>
  )
}
