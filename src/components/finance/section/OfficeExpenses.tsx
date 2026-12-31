import { setPageActions } from '../../../lib/pageActions'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Plus, Download } from 'lucide-react'
import { InHero } from '../../ui/heroSlot'
import { HeroFigures } from '../../ui/rksCards'
import { FxHeroFigures } from '../../cfs/FxCards'
import { Stat } from '../../ops/ui'
import { isFx } from './fxFinance'
import { Card } from '../../ui/Card'
import { toastError, toastOk } from '../../ui/Toast'
import { openInTab } from '../../../lib/openFile'
import { slideTo } from '../../../lib/slideRow'
import { useUrlParam } from '../../../lib/useUrlState'
import { useAuthStore } from '../../../store/useAuthStore'
import { useCompanyKind } from '../../../lib/company'
import { useFeature } from '../../../lib/features'
import { useCompanyBrand } from '../../../lib/useCompanyBrand'
import { downloadXlsx, sheetBrand } from '../../../lib/dsrDownload'
import { billUrl, bringBack, readOffice, uploadBill } from '../../../lib/officeApi'
import { billStatus, dmy, inr2, inrFull, monthTabs, monthWord, officeSheet, renewalStatus, tilesOf, totalsOf, type OfficeBill, type OfficeMonth, type OfficeRemoved, type OfficeRenewal } from '../../../lib/officeExpenses'
import { BillDialog, RenewalDialog, TdsDialog } from './OfficeDialogs'
import './office.css'

/**
 * Finance > Office expenses, RKS and Kinetic (the owner's approved page, 26 Dec; SQL 3580): the company's own monthly bills, the TDS cut on them and the
 * yearly renewals. Monthly bills come back by themselves; only the date and the amount are typed. Admins and the accounts person.
 */
type Open = { kind: 'bill'; bill: OfficeBill | null } | { kind: 'renewal'; row: OfficeRenewal | null; renew?: boolean } | { kind: 'tds' } | null
const Pill = ({ s }: { s: { word: string; tone: string } }) => <span className={`oex-pill oex-${s.tone}`}>{s.word}</span>
const none = (t = 'None') => <span className="oex-mut">{t}</span>
const thisMonth = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7)

export function OfficeExpenses() {
  const salaryPage = useFeature('salary'), kinetic = useCompanyKind() === 'kinetic' && salaryPage
  const now = thisMonth(), [ym, setYm] = useUrlParam<string>('m', now, (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v) && v <= now)
  const [d, setD] = useState<OfficeMonth | null>(null), [err, setErr] = useState(''), [open, setOpen] = useState<Open>(null), [busy, setBusy] = useState('')
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? ''), logo = useCompanyBrand().logoUrl
  const file = useRef<HTMLInputElement>(null), forRow = useRef<{ kind: 'bill' | 'renewal'; id: string } | null>(null), tabs = useRef<HTMLDivElement>(null), last = useRef(ym)
  const read = useCallback(async () => {
    last.current = ym
    try { const r = await readOffice(ym); if (last.current === ym) { setD(r); setErr('') } } catch (e) { if (last.current === ym) setErr(e instanceof Error ? e.message : 'The expenses could not be read. Reload to try again.') }
  }, [ym])
  useEffect(() => { void read() }, [read])
  useLayoutEffect(() => slideTo(tabs.current, '[aria-pressed="true"]'), [ym, d])
  const shown = d && d.month.slice(0, 7) === ym ? d : null
  useEffect(() => { if (d && window.location.hash === '#renewals') document.getElementById('renewals')?.scrollIntoView() }, [!d]) // eslint-disable-line react-hooks/exhaustive-deps

  const excel = async () => { if (!shown) return; setBusy('excel'); const m = await downloadXlsx(officeSheet(shown, sheetBrand(company, logo)), `Office expenses ${monthWord(ym)}`).catch(() => 'The file could not be made. Try again.'); setBusy(''); if (m) toastError(m) }
  const pickFile = (kind: 'bill' | 'renewal', id: string) => { forRow.current = { kind, id }; file.current?.click() }
  const send = async (f: File) => {
    const to = forRow.current; if (!to) return
    setBusy(to.id); const bad = await uploadBill(to.kind, to.id, f); setBusy('')
    if (bad) toastError(bad); else { toastOk('Bill uploaded'); await read() }
  }
  const view = (path: string) => void openInTab(() => billUrl(path)).then((ok) => { if (!ok) toastError('The file could not be opened.') }, () => toastError('The file could not be opened.'))
  const back = async (r: OfficeRemoved) => { const bad = await bringBack(r.kind, r.id); if (bad) toastError(bad); else { toastOk(`${r.name}: back in the list`); await read() } }
  const go = (where: 'bills' | 'tds' | 'renewals') => { if (where === 'tds') setOpen({ kind: 'tds' }); else { const el = document.getElementById(where); el?.scrollIntoView({ block: 'start' }); el?.focus({ preventScroll: true }) } }
  const can = !!d?.can_use, t = shown ? totalsOf(shown.bills) : null, list = d ? monthTabs(d.months, d.today) : monthTabs([], `${now}-01`)

  // plain functions, not components: the button that opened a pop-up must still be there when it closes
  const billCell = (b: { id: string | null; name: string; file_path?: string | null }) => !b.id ? null
    : b.file_path ? <button type="button" className="oex-link" aria-label={`View the bill of ${b.name}`} onClick={() => view(b.file_path!)}>View</button>
      : can ? <button type="button" className="oex-link" disabled={busy === b.id} aria-label={`Upload the bill of ${b.name}`} onClick={() => pickFile('bill', b.id!)}>{busy === b.id ? 'Uploading' : 'Upload'}</button> : none()
  const nameCell = (text: string, onOpen: () => void, sub?: string) => <>{can ? <button type="button" className="oex-name" onClick={onOpen}>{text}</button> : <span className="oex-name">{text}</span>}{sub && <span className="block text-[12px] oex-mut">{sub}</span>}</>

  const figs = shown ? tilesOf(shown).map((x) => ({ label: x.label, value: x.value, note: x.note, tone: x.bad ? 'danger' as const : undefined, onClick: () => go(x.go) })) : ['Bills', 'Still to pay', 'TDS to deposit', 'Next renewal'].map((label) => ({ label, value: undefined }))
  return (
    <div className="space-y-3.5" data-testid="office-expenses">
      <InHero>
        <div className="page-header flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0"><p>Finance</p><h1>Office expenses</h1></div>
          <div ref={setPageActions} className="flex flex-wrap items-center gap-2">
            <button type="button" data-own-excel className="ops-btn" disabled={!shown || busy === 'excel'} onClick={() => void excel()}><Download size={15} aria-hidden="true" /> Excel</button>
            {can && <button type="button" className="ops-btn ops-btn-primary" onClick={() => setOpen({ kind: 'bill', bill: null })}><Plus size={15} aria-hidden="true" /> Add expense</button>}
          </div>
        </div>
      </InHero>
      {isFx() ? <FxHeroFigures>{figs.map((x) => <Stat key={x.label} {...x} />)}</FxHeroFigures> : <InHero><HeroFigures testId="office-figures" items={figs} /></InHero>}

      <div ref={tabs} role="group" aria-label="Month" className="oex-tabs">{list.map((m) => <button key={m} type="button" aria-pressed={m === ym} className="oex-tab" onClick={() => setYm(m)}>{monthWord(m, m === ym || m.slice(0, 4) !== now.slice(0, 4))}</button>)}</div>
      {err && <p role="alert" className="oex-ask">{err}</p>}

      <Card className="px-[18px] py-4" id="bills" tabIndex={-1} style={{ outline: 'none', scrollMarginTop: 90 }}>
        <h2 className="text-[14.5px] font-semibold text-text">Monthly bills</h2>
        <p className="mb-2 text-[13px] oex-mut">These come back by themselves every month. Only the date and amount are typed.{kinetic && ' Do not type salaries here: they have their own page.'}</p>
        {!shown || !t ? !err && <div className="space-y-3 py-2" aria-busy="true">{[0, 1, 2].map((i) => <span key={i} className="shimmer block h-9 rounded-chip" />)}</div>
          : !shown.bills.length ? <p className="py-5 text-[13px] oex-mut">Nothing is typed for {monthWord(ym)}.{can && ' Press Add expense to start.'}</p> : <>
            <div className="overflow-x-auto max-md:hidden">
              <table className="oex-table">
                <thead><tr><th scope="col">Expense</th><th scope="col">Bill date</th><th scope="col">Due date</th><th scope="col">Payment date</th><th scope="col" className="r">Amount paid</th><th scope="col" className="r">{t.tdsHead}</th><th scope="col">Bill</th><th scope="col">Status</th></tr></thead>
                <tbody>{shown.bills.map((b) => { const s = billStatus(b, shown.today); return (
                  <tr key={b.id ?? b.item_id}>
                    <td>{nameCell(b.name, () => setOpen({ kind: 'bill', bill: b }), b.monthly ? undefined : 'Only this month')}</td>
                    <td>{b.bill_date ? dmy(b.bill_date) : b.id ? none() : ''}</td><td>{b.due_date ? dmy(b.due_date) : b.id ? none() : ''}</td><td>{b.paid_on ? dmy(b.paid_on) : b.id ? none('Not paid') : ''}</td>
                    <td className="r">{b.id ? <>{inr2(Number(b.amount))}{!b.paid_on && <span className="block text-[12px] oex-mut">to pay</span>}</> : can ? <button type="button" className="oex-link" aria-label={`Type it: ${b.name}`} onClick={() => setOpen({ kind: 'bill', bill: b })}>Type it</button> : ''}</td>
                    <td className="r">{Number(b.tds_amt) ? inr2(Number(b.tds_amt)) : ''}</td><td>{billCell(b)}</td>
                    <td><Pill s={s} />{s.note && <span className="mt-[3px] block text-[12px] oex-mut">{s.note}</span>}</td>
                  </tr>) })}</tbody>
                <tfoot><tr><td colSpan={4}>Total</td><td className="r">{inr2(t.amount)}</td><td className="r">{t.tds ? inr2(t.tds) : ''}</td><td colSpan={2} /></tr></tfoot>
              </table>
            </div>
            <ul className="divide-y divide-border md:hidden">{shown.bills.map((b) => { const s = billStatus(b, shown.today), body = <>
              <span className="font-semibold">{b.name}</span><b>{b.id ? `₹${inr2(Number(b.amount))}` : ''}</b>
              <span className="oex-mut">{b.id ? b.paid_on ? `Paid ${dmy(b.paid_on)}` : b.due_date ? `Due ${dmy(b.due_date)}` : 'Not paid' : 'Came back by itself'}{Number(b.tds_amt) ? ` · TDS ₹${inr2(Number(b.tds_amt))}` : ''}{s.note ? `. ${s.note}` : ''}</span><span><Pill s={s} /></span></>
              return <li key={b.id ?? b.item_id}>{can ? <button type="button" className="oex-row" onClick={() => setOpen({ kind: 'bill', bill: b })}>{body}</button> : <div className="oex-row">{body}</div>}</li> })}
              <li className="oex-row"><b>Total</b><b>₹{inr2(t.amount)}</b></li></ul>
          </>}
      </Card>

      <Card className="px-[18px] py-4" id="renewals" tabIndex={-1} style={{ outline: 'none', scrollMarginTop: 90 }}>
        <div className="flex items-start justify-between gap-3"><div><h2 className="text-[14.5px] font-semibold text-text">Yearly renewals</h2><p className="mb-2 text-[13px] oex-mut">You and accounts are reminded 30, 7 and 1 day before.</p></div>
          {can && <button type="button" className="oex-link shrink-0" onClick={() => setOpen({ kind: 'renewal', row: null })}>Add renewal</button>}</div>
        {!d ? <span className="shimmer block h-9 rounded-chip" /> : !d.renewals.length ? <p className="py-4 text-[13px] oex-mut">No renewal is typed yet.</p> : <>
          <div className="overflow-x-auto max-md:hidden">
            <table className="oex-table">
              <thead><tr><th scope="col">Renewal</th><th scope="col">Last renewed</th><th scope="col">Renew by</th><th scope="col" className="r">Amount</th><th scope="col">Status</th>{can && <th scope="col"><span className="sr-only">Renew</span></th>}</tr></thead>
              <tbody>{d.renewals.map((r) => <tr key={r.id}>
                <td>{nameCell(r.name, () => setOpen({ kind: 'renewal', row: r }))}</td><td>{r.last_renewed ? dmy(r.last_renewed) : none('Not typed yet')}</td><td>{dmy(r.renew_by)}</td>
                <td className="r">{r.amount === null ? none('Not typed yet') : inr2(Number(r.amount))}</td><td><Pill s={renewalStatus(r, d.today)} /></td>
                {can && <td className="r"><button type="button" className="oex-link" aria-label={`Renewed: ${r.name}`} onClick={() => setOpen({ kind: 'renewal', row: r, renew: true })}>Renewed</button></td>}
              </tr>)}</tbody>
            </table>
          </div>
          <ul className="divide-y divide-border md:hidden">{d.renewals.map((r) => { const body = <><span className="font-semibold">{r.name}</span><span><Pill s={renewalStatus(r, d.today)} /></span><span className="oex-mut">Renew by {dmy(r.renew_by)}</span><span>{r.amount === null ? '' : `₹${inr2(Number(r.amount))}`}</span></>
            return <li key={r.id}>{can ? <button type="button" className="oex-row" onClick={() => setOpen({ kind: 'renewal', row: r })}>{body}</button> : <div className="oex-row">{body}</div>}</li> })}</ul>
        </>}
      </Card>

      {shown && shown.removed.length > 0 && <Card className="px-[18px] py-2"><details><summary className="oex-sum">Removed ({shown.removed.length})</summary>
        <ul className="divide-y divide-border pb-2">{shown.removed.map((r) => <li key={r.kind + r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 text-[13px] text-text">
          <span className="min-w-0"><b className="font-semibold">{r.name}</b>{r.amount ? ` · ${inrFull(Number(r.amount))}` : ''}<span className="block oex-mut">{r.kind === 'skip' ? 'No bill this month. ' : r.kind === 'item' ? `Does not come back after ${monthWord(r.last_month ?? ym)}. ` : ''}{r.reason}{r.by ? `, ${r.by}` : ''}, {dmy(r.at)}</span></span>
          {can && <button type="button" className="oex-link" aria-label={`Bring back ${r.name}`} onClick={() => void back(r)}>Bring back</button>}</li>)}</ul></details></Card>}

      <input ref={file} type="file" tabIndex={-1} aria-hidden="true" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void send(f) }} />
      {d && <>
        <BillDialog open={open?.kind === 'bill'} bill={open?.kind === 'bill' ? open.bill : null} ym={ym} today={d.today} onClose={() => setOpen(null)} onDone={read} onView={view} />
        <RenewalDialog open={open?.kind === 'renewal'} row={open?.kind === 'renewal' ? open.row : null} renew={open?.kind === 'renewal' && !!open.renew} today={d.today} ym={ym} onClose={() => setOpen(null)} onDone={read} onView={view} />
        <TdsDialog open={open?.kind === 'tds'} d={d} onClose={() => setOpen(null)} onDone={read} />
      </>}
    </div>
  )
}
