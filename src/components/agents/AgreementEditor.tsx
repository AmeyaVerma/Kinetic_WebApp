import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { MasterPicker } from '../masters/MasterPicker'
import { Button } from '../ui/Button'
import { DateInput } from '../ui/DateInput'
import { Modal } from '../ui/Modal'
import { DialogFocus } from '../kinetic/DialogFocus'
import { useOwnPorts } from '../kinetic/useOwnPorts'
import { ownPortIn, portIs } from '../../lib/klOwnPorts'
import { chargeRow, loadPorts, saveAgreement, type AgentLite, type Agreement, type AgreementDraft } from '../../pages/kinetic/klAgency'
import { blankCharge, chargeProblem, copyDirection, isBlank, nextCell, pasteCharges, shareSum, type ChargeRow, type Dir } from '../../pages/kinetic/klAgreementRules'

/**
 * Typing an agent's agreement (SQL 3540, D6): charges for exports and imports on their own, a rate per 20', 40' or BL, who collects, and the three shares
 * that must make 100. Made to be typed fast: Enter or the arrow keys move down a column, a table can be pasted from Excel, one direction can be copied to
 * the other, and the charges of another agent's agreement can be taken over.
 */
export const fieldBox = 'min-w-0 rounded-input border border-border bg-surface px-3 py-1.5 text-fs-body text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent max-md:min-h-[40px]'
export const field = `w-full ${fieldBox}`
export const fieldLabel = 'block text-fs-caption font-medium text-text-2'
const COMMON = ['THC', 'BL fee', 'DO fee', 'Seal charge', 'Container cleaning', 'Lift on / lift off', 'Documentation fee', 'Port charges', 'Customs manifest', 'Handling']
type Col = 'chargeName' | 'rate20' | 'rate40' | 'rateBl' | 'currency' | 'collectedBy' | 'us' | 'agent' | 'port' | 'rateText'
const COLS: { key: Col; label: string; w: string; num?: boolean }[] = [
  { key: 'chargeName', label: 'Charge', w: 'min-w-[150px]' }, { key: 'rate20', label: "20'", w: 'w-[84px]', num: true }, { key: 'rate40', label: "40'", w: 'w-[84px]', num: true }, { key: 'rateBl', label: 'Per BL', w: 'w-[84px]', num: true },
  { key: 'currency', label: 'Currency', w: 'w-[74px]' }, { key: 'collectedBy', label: 'Collected by', w: 'w-[104px]' }, { key: 'us', label: 'Us %', w: 'w-[66px]', num: true }, { key: 'agent', label: 'Agent %', w: 'w-[66px]', num: true }, { key: 'port', label: 'Port %', w: 'w-[66px]', num: true },
  { key: 'rateText', label: 'Note', w: 'w-[120px]' }]

export function AgreementEditor({ draft, agents, others, lockAgent = false, onClose, onSaved }: { draft: AgreementDraft; agents: AgentLite[]; /** agreements the charges can be copied from */ others: Agreement[]; lockAgent?: boolean; onClose: () => void; onSaved: (msg: string, id: string) => void | Promise<void> }) {
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null) // an agent just added from the picker
  const [d, setD] = useState<AgreementDraft>(draft)
  const [dir, setDir] = useState<Dir>('Export')
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const [ports, setPorts] = useState<string[]>([])
  const [paste, setPaste] = useState<string | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  useEffect(() => { void loadPorts().then(setPorts) }, [])
  const agent = agents.find((a) => a.id === d.agentId)
  const own = useOwnPorts() // where we are the agent ourselves there is no agreement with anybody (SQL 3545 refuses it too)
  const ours = d.port.trim() && d.validFrom ? ownPortIn(own, d.port, d.validFrom, d.validTo) : undefined
  const set = <K extends keyof AgreementDraft>(k: K, v: AgreementDraft[K]) => setD((x) => ({ ...x, [k]: v }))
  const setRow = (i: number, p: Partial<ChargeRow>) => setD((x) => ({ ...x, charges: x.charges.map((c, j) => (j === i ? { ...c, ...p } : c)) }))
  const mine = useMemo(() => d.charges.map((c, i) => ({ c, i })).filter((x) => x.c.direction === dir), [d.charges, dir])
  const count = (x: Dir) => d.charges.filter((c) => c.direction === x && !isBlank(c)).length
  const names = useMemo(() => [...new Set([...others.flatMap((a) => a.charges.map((c) => c.chargeName)), ...COMMON])], [others])
  const problems = useMemo(() => d.charges.map((c) => chargeProblem(c, d.charges)), [d.charges])

  const addRow = (then?: () => void) => { setD((x) => ({ ...x, charges: [...x.charges, blankCharge(dir, x.charges.filter((c) => c.direction === dir).at(-1)?.currency ?? x.currency ?? 'USD')] })); if (then) setTimeout(then, 0) }
  const focusCell = (r: number, c: number) => { const el = grid.current?.querySelector<HTMLElement>(`[data-cell="${r}:${c}"]`); el?.focus(); if (el instanceof HTMLInputElement) el.select() }
  const keys = (r: number, c: number) => (e: KeyboardEvent<HTMLElement>) => {
    if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key) || (e.target instanceof HTMLSelectElement && e.key !== 'Enter')) return
    if (e.target instanceof HTMLInputElement && e.target.list && e.key !== 'Enter') return // the arrows walk its list of names
    const to = nextCell(e.key, r, c, mine.length)
    e.preventDefault()
    if (to) focusCell(...to); else if (e.key === 'Enter') addRow(() => focusCell(r + 1, 0))
  }
  // a table copied from Excel can be pasted straight into any cell
  const onPaste = (text: string): boolean => {
    if (!/\t|\n.*\S/.test(text.trim())) return false
    const p = pasteCharges(text, dir, d.currency || 'USD')
    if (!p.rows.length) { setNote('Nothing could be read from what was pasted. Copy the rows with the name of the charge.'); return true }
    setD((x) => ({ ...x, charges: [...x.charges.filter((c) => !isBlank(c)), ...p.rows] }))
    setNote(`${p.rows.length} charge${p.rows.length === 1 ? '' : 's'} pasted${p.skipped ? `, ${p.skipped} row${p.skipped === 1 ? '' : 's'} without a name left out` : ''}. Check them below.`)
    return true
  }
  const copyFrom = (id: string) => {
    const a = others.find((x) => x.id === id); if (!a) return
    const have = new Set(d.charges.filter((c) => !isBlank(c)).map((c) => `${c.direction}|${c.chargeName.trim().toLowerCase()}`))
    const add = a.charges.map(chargeRow).filter((c) => !have.has(`${c.direction}|${c.chargeName.trim().toLowerCase()}`))
    setD((x) => ({ ...x, charges: [...x.charges.filter((c) => !isBlank(c)), ...add] }))
    setNote(`${add.length} charge${add.length === 1 ? '' : 's'} copied from ${a.agentName}, ${a.port}. Change what is different here.`)
  }
  const save = async () => {
    setTried(true); setErr(null)
    const bad = problems.findIndex(Boolean)
    if (!d.agentId) { setErr('Choose the agent.'); return }
    if (!d.port.trim()) { setErr('Choose the port.'); return }
    if (!d.validFrom) { setErr('Type the date it starts.'); return }
    if (ours) { setErr(`We are the agent at ${ours.name} ourselves. Choose the port of the outside agent.`); return }
    const odd = ([['Commission', d.commissionBasis ? d.commissionValue : ''], ['Handling', d.ownHandlingPerBox], ['Our share of detention', d.dndKineticSharePct], ['Free days, dry', d.freeDaysDry], ['Free days, reefer and special', d.freeDaysSpecial], ['Days to settle', d.paymentTermsDays]] as const).find(([, v]) => v.trim() !== '' && !(Number(v) >= 0))
    if (odd) { setErr(`${odd[0]}: type a number.`); return }
    if (Number(d.dndKineticSharePct) > 100) { setErr('Our share of detention can be at most 100%.'); return }
    if (!/^[A-Z]{3}$/.test(d.currency)) { setErr('The currency of the SOA has three letters, for example USD.'); return }
    if (bad >= 0) { setDir(d.charges[bad].direction); setErr(`${d.charges[bad].direction}: ${problems[bad]}`); return }
    setBusy(true)
    const r = await saveAgreement(d)
    setBusy(false)
    if (r.error || r.missing) { setErr(r.error ?? 'Agency agreements are not switched on yet.'); return }
    await onSaved(d.id ? 'Draft saved.' : 'Agreement saved as a draft. Add the signed file and make it active.', r.data as string)
  }

  // Escape or a click beside the window must not lose a typed agreement
  const close = () => { if (JSON.stringify(d) === JSON.stringify(draft) || window.confirm('Close without saving? What you typed here will be lost.')) onClose() }

  const cell = (c: ChargeRow, i: number, r: number, k: number) => {
    const { key, label, num } = COLS[k], a11y = { 'data-cell': `${r}:${k}`, 'aria-label': `${label}, ${c.chargeName || `row ${r + 1}`}`, onKeyDown: keys(r, k) }
    if (key === 'collectedBy') return <select {...a11y} className={`${field} px-2`} value={c.collectedBy} onChange={(e) => setRow(i, { collectedBy: e.target.value as ChargeRow['collectedBy'] })}><option value="agent">Agent</option><option value="kinetic">Us</option></select>
    const wrong = tried && (key === 'us' || key === 'agent' || key === 'port') && !isBlank(c) && shareSum(c) !== 100
    return <input {...a11y} className={`${field} px-2 ${num ? 'text-right tabular-nums' : ''} ${wrong ? 'border-danger' : ''}`} inputMode={num ? 'decimal' : undefined} list={key === 'chargeName' ? 'kl-agr-names' : undefined} maxLength={key === 'currency' ? 3 : undefined}
      aria-invalid={wrong || undefined} aria-describedby={wrong ? `agr-p-${i}` : undefined} placeholder={key === 'rateText' ? 'as per tariff' : undefined} value={c[key]}
      onPaste={(e) => { if (onPaste(e.clipboardData.getData('text'))) e.preventDefault() }}
      onChange={(e) => setRow(i, { [key]: key === 'currency' ? e.target.value.toUpperCase() : e.target.value })}
      onBlur={key === 'us' || key === 'agent' || key === 'port' ? () => { // two shares typed: the third is what is left
        const e = (['us', 'agent', 'port'] as const).filter((x) => !c[x].trim()); if (e.length === 1 && shareSum(c) <= 100) setRow(i, { [e[0]]: String(Math.round((100 - shareSum(c)) * 100) / 100) }) } : undefined} />
  }

  return (
    <Modal open onClose={close} wide title={d.id ? 'Change the draft agreement' : 'New agent agreement'} subtitle="Saved as a draft. It counts on the monthly SOA only once it is made active."
      footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">{err && <p className="mr-auto text-fs-body text-danger" role="alert">{err}</p>}<Button variant="ghost" className="max-md:min-h-[40px]" onClick={close}>Cancel</Button><Button className="max-md:min-h-[40px]" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save draft'}</Button></div>}>
      <DialogFocus />
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className={fieldLabel}>Agent
            <MasterPicker master="agent" value={agent?.name ?? (picked?.id === d.agentId ? picked.name : '')} disabled={lockAgent} placeholder="Search or add an agent"
              onPick={(p) => { if (p.id) { setPicked({ id: p.id, name: p.name }); set('agentId', p.id) } }} onClear={() => set('agentId', '')} />
          </div>
          <label className={fieldLabel}>Port of the agent
            <input className={field} list="kl-agr-ports" value={d.port} onChange={(e) => set('port', e.target.value)} placeholder="Jebel Ali" aria-invalid={!!ours || undefined} aria-describedby={ours ? 'agr-ours' : undefined} />
            <datalist id="kl-agr-ports">{[...new Set([...(agent?.ports ?? []), ...ports])].filter((p) => !own.some((o) => o.live && portIs(p, o))).map((p) => <option key={p} value={p} />)}</datalist>
            {ours && <span id="agr-ours" role="alert" className="mt-1 block text-danger">We are the agent at {ours.name} ourselves, so no agreement is made there. Admins keep the list in Settings, Company.</span>}
            {!ours && !!d.port.trim() && ports.length > 0 && !ports.some((p) => p.toLowerCase() === d.port.trim().toLowerCase()) && <span className="mt-1 block text-warning">No booking has this port written like this. The SOA finds bookings by the name of the port.</span>}
          </label>
          <label className={fieldLabel}>Valid from<DateInput value={d.validFrom} onChange={(v) => set('validFrom', v)} aria-label="Valid from" /></label>
          <label className={fieldLabel}>Valid to (blank: no end)<DateInput value={d.validTo} onChange={(v) => set('validTo', v)} aria-label="Valid to" /></label>
        </div>

        <section aria-label="Local charges" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" aria-label="Charges for" className="flex gap-1 rounded-btn border border-border p-1" onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const t = dir === 'Export' ? 'Import' : 'Export'; setDir(t); (e.currentTarget.querySelector(`[data-dir=${t}]`) as HTMLElement | null)?.focus() } }}>
              {(['Export', 'Import'] as const).map((x) => <button key={x} type="button" role="tab" data-dir={x} aria-selected={dir === x} tabIndex={dir === x ? 0 : -1} onClick={() => setDir(x)}
                className={`rounded-btn px-4 py-1.5 text-fs-body font-semibold max-md:min-h-[40px] ${dir === x ? 'bg-primary text-primary-ink' : 'text-text-2 hover:bg-surface-head'}`}>{x} ({count(x)})</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" className="max-md:min-h-[40px]" onClick={() => setPaste('')}>Paste from Excel</Button>
              <Button size="sm" variant="secondary" className="max-md:min-h-[40px]" disabled={!count(dir)} why={`No ${dir.toLowerCase()} charges yet`} onClick={() => { const t = dir === 'Import' ? 'Export' : 'Import'; set('charges', copyDirection(d.charges, dir)); setDir(t); setNote(`Copied to ${t}. Change what is different.`) }}>Copy to {dir === 'Import' ? 'Export' : 'Import'}</Button>
              {others.length > 0 && <select aria-label="Copy the charges of another agreement" className={`${fieldBox} max-w-[240px]`} value="" onChange={(e) => copyFrom(e.target.value)}><option value="">Copy from another agent…</option>{others.map((a) => <option key={a.id} value={a.id}>{a.agentName}, {a.port} ({a.ref})</option>)}</select>}
            </div>
          </div>
          <p className="text-fs-caption text-text-2">{dir === 'Export' ? 'Charges at the agent’s port on cargo that arrives there: our exports, and cross trades that end there.' : 'Charges at the agent’s port on cargo that leaves there: our imports, and cross trades that start there.'} Rates are per container, or per BL. The shares are ours, the agent’s and the port’s, and make 100. Enter goes down a column.</p>
          {note && <p role="status" className="text-fs-body text-text-2">{note}</p>}
          {paste !== null && (
            <div className="space-y-2 rounded-card border border-border bg-surface-head p-3">
              <label className={fieldLabel}>Paste the rows here. Columns: Charge, 20', 40', Per BL, Currency, Collected by, Us %, Agent %, Port %. With a heading row they can stand in any order.
                <textarea autoFocus rows={4} className={`${field} mt-1 font-mono`} value={paste} onChange={(e) => setPaste(e.target.value)} /></label>
              <div className="flex gap-2"><Button size="sm" className="max-md:min-h-[40px]" disabled={!paste.trim()} onClick={() => { if (!onPaste(`${paste}\n `) && !onPaste(`${paste}\t`)) setNote('Nothing could be read.'); setPaste(null) }}>Add {dir.toLowerCase()} charges</Button><Button size="sm" variant="ghost" className="max-md:min-h-[40px]" onClick={() => setPaste(null)}>Cancel</Button></div>
            </div>
          )}
          <datalist id="kl-agr-names">{names.map((x) => <option key={x} value={x} />)}</datalist>
          <div ref={grid} className="md:overflow-x-auto">
            <table className="w-full text-fs-body max-md:block">
              <caption className="sr-only">{dir} charges of this agreement</caption>
              <thead className="max-md:sr-only"><tr>{COLS.map((c) => <th key={c.key} scope="col" className={`${c.w} pb-1 pr-2 text-fs-caption font-semibold text-text-2 ${c.num ? 'text-right' : 'text-left'}`}>{c.label}</th>)}<th scope="col" className="w-9"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody className="max-md:block max-md:space-y-3">
                {mine.map(({ c, i }, r) => (
                  <tr key={i} className="align-top max-md:grid max-md:grid-cols-6 max-md:gap-2 max-md:rounded-card max-md:border max-md:border-border max-md:p-3">
                    {COLS.map((col, k) => <td key={col.key} className={`py-1 pr-2 max-md:p-0 ${{ chargeName: 'max-md:col-span-6', collectedBy: 'max-md:col-span-3', currency: 'max-md:col-span-3', rateText: 'max-md:col-span-6' }[col.key as string] ?? 'max-md:col-span-2'}`}>
                      <span aria-hidden="true" className="mb-0.5 block text-fs-caption text-text-2 md:hidden">{col.label}</span>{cell(c, i, r, k)}
                      {col.key === 'chargeName' && tried && problems[i] && <span id={`agr-p-${i}`} className="mt-1 block text-fs-caption text-danger">{problems[i]}</span>}
                    </td>)}
                    <td className="py-1 max-md:col-span-6 max-md:p-0 max-md:text-right"><button type="button" aria-label={`Remove ${c.chargeName || `row ${r + 1}`}`} title="Remove" onClick={() => { set('charges', d.charges.filter((_, j) => j !== i)); setTimeout(() => focusCell(Math.max(0, r - 1), 0), 0) }}
                      className="inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-btn text-text-2 hover:bg-surface-head hover:text-danger max-md:h-10 max-md:px-3"><X size={15} aria-hidden="true" /><span className="md:hidden">Remove</span></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!mine.length && <p className="rounded-card border border-dashed border-border px-4 py-5 text-center text-fs-body text-text-2">No {dir.toLowerCase()} charges yet. Add one, paste them from Excel, or copy them.</p>}
          <Button size="sm" variant="secondary" className="max-md:min-h-[40px]" onClick={() => addRow(() => focusCell(mine.length, 0))}>+ Add a charge</Button>
        </section>

        <section aria-label="Commission, detention and terms" className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className={fieldLabel}>Commission
            <select className={field} value={d.commissionBasis} onChange={(e) => set('commissionBasis', e.target.value as AgreementDraft['commissionBasis'])}><option value="">No commission</option><option value="pct_ocean_freight">% of ocean freight</option><option value="per_box">Fixed per container</option><option value="per_bl">Fixed per BL</option></select>
          </label>
          <label className={fieldLabel}>{d.commissionBasis === 'pct_ocean_freight' ? 'Commission %' : `Commission (${d.currency})`}<input className={field} inputMode="decimal" disabled={!d.commissionBasis} value={d.commissionValue} onChange={(e) => set('commissionValue', e.target.value)} /></label>
          <label className={fieldLabel}>Commission on
            <select className={field} disabled={!d.commissionBasis} value={d.commissionScope} onChange={(e) => set('commissionScope', e.target.value as AgreementDraft['commissionScope'])}><option value="canvassed_only">Bookings the agent brings in</option><option value="all_port_bookings">Every booking at this port</option></select>
          </label>
          <label className={fieldLabel}>Handling on our own bookings ({d.currency} per container)<input className={field} inputMode="decimal" value={d.ownHandlingPerBox} onChange={(e) => set('ownHandlingPerBox', e.target.value)} /></label>
          <label className={fieldLabel}>Our share of detention the agent collects (%)<input className={field} inputMode="decimal" value={d.dndKineticSharePct} onChange={(e) => set('dndKineticSharePct', e.target.value)} /></label>
          <label className={fieldLabel}>Free days, 20' and 40' dry<input className={field} inputMode="numeric" value={d.freeDaysDry} onChange={(e) => set('freeDaysDry', e.target.value)} /></label>
          <label className={fieldLabel}>Free days, reefer and special<input className={field} inputMode="numeric" value={d.freeDaysSpecial} onChange={(e) => set('freeDaysSpecial', e.target.value)} /></label>
          <label className={fieldLabel}>Days to settle the SOA<input className={field} inputMode="numeric" value={d.paymentTermsDays} onChange={(e) => set('paymentTermsDays', e.target.value)} /></label>
          <label className={fieldLabel}>Currency of the SOA<input className={field} maxLength={3} value={d.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} /></label>
          <label className={`${fieldLabel} sm:col-span-2 lg:col-span-3`}>Note<input className={field} value={d.note} onChange={(e) => set('note', e.target.value)} /></label>
        </section>
      </div>
    </Modal>
  )
}
