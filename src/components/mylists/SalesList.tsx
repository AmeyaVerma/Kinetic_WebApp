import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Mail, Pencil, Phone, PhoneCall, Plus, Search, StickyNote, X } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { DateBox } from '../ui/DateInput'
import { DeleteButton } from '../ui/DeleteButton'
import { Select, TextInput } from '../ui/Field'
import { useUndo } from '../ui/UndoBar'
import { fmtDay } from '../ui/format'
import { MasterExcelButton } from '../masters/MasterExcelButton'
import { addCustomer, addRemark, ago, callDue, dropRemark, hide, loadRemarks, quiet, saveCustomer, today, type Customer, type CustomerForm, type MyList, type Remark } from '../../lib/myLists'

type Show = 'all' | 'due' | 'quiet'
const letters = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()

/** One Sales list: its customers on the left, the chosen customer with the history of calls and remarks beside it. */
export function SalesList({ list, lists, customers, picked, pick, reload, onRename, onDelete }: {
  list: MyList; lists: MyList[]; customers: Customer[]; picked: string; pick: (id: string) => void; reload: () => Promise<void>; onRename: () => void; onDelete: () => Promise<string | null>
}) {
  const [q, setQ] = useState(''), [show, setShow] = useState<Show>('all')
  const one = customers.find((c) => c.id === picked), adding = picked === 'new'
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return customers.filter((c) => (show === 'due' ? callDue(c) : show === 'quiet' ? quiet(c) : true) && words.every((w) => [c.company, c.person, c.phone, c.email, c.last_remark, ...c.lanes].join(' ').toLowerCase().includes(w)))
  }, [customers, q, show])
  const tabs: [Show, string, number][] = [['all', 'All', customers.length], ['due', 'To call', customers.filter(callDue).length], ['quiet', 'Not called for 30 days', customers.filter(quiet).length]]
  const side = adding || !!one
  return (
    <div className={`mls-c${list.colour} grid items-start gap-4 ${side ? 'lg:grid-cols-[minmax(0,1fr)_minmax(340px,430px)]' : ''}`} data-testid="sales-list">
      <Card className={`overflow-hidden ${side ? 'max-lg:hidden' : ''}`}>
        <div className="flex flex-wrap items-center gap-2 px-5 pb-3 pt-4">
          <span className="mls-dot h-3 w-3 rounded-full" aria-hidden="true" /><h2 className="mr-1 text-[16px] font-semibold text-text">{list.name}</h2>
          <button type="button" onClick={onRename} aria-label={`Rename ${list.name}`} title="Rename or change the colour" className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head hover:text-text"><Pencil size={15} aria-hidden="true" /></button>
          <DeleteButton what={list.name} onConfirm={onDelete} />
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {!!customers.length && <MasterExcelButton title={list.name} label="Excel" headers={['Customer', 'Contact', 'Phone', 'Mail', 'Important lanes', 'Last called', 'Next call', 'Latest remark']} rows={() => rows.map((c) => [c.company, c.person, c.phone, c.email, c.lanes.join(', '), fmtDay(c.last_called), fmtDay(c.next_call), c.last_remark])} />}
            <Button size="sm" onClick={() => pick('new')}><Plus size={15} aria-hidden="true" /> Add customer</Button>
          </span>
        </div>
        {!!customers.length && <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
          <span className="relative min-w-[200px] flex-1"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 z-[1] -translate-y-1/2 text-text-muted" aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find in this list" placeholder="Name, lane, phone, remark" className="w-full rounded-btn border border-line bg-surface py-2 pl-9 pr-3 text-fs-body text-text" /></span>
          {tabs.map(([k, w, n]) => <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={`min-h-8 rounded-full border px-3 text-fs-table font-medium ${show === k ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:border-accent'}`}>{w} {n}</button>)}
        </div>}
        <ul className="divide-y divide-row-line border-t border-border">
          {rows.map((c) => (
            <li key={c.id}><button type="button" aria-current={c.id === picked} onClick={() => pick(c.id === picked ? '' : c.id)} data-testid="customer-row" className="mls-row flex w-full items-start gap-3.5 px-5 py-3.5 text-left hover:bg-surface-head">
              <span className="mls-badge flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold" aria-hidden="true">{letters(c.company)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2.5"><span className="break-words text-[14px] font-semibold text-text">{c.company}</span>{c.person && <span className="text-fs-table text-text-muted">{c.person}</span>}</span>
                {!!c.lanes.length && <span className="mt-1.5 flex flex-wrap gap-1.5">{c.lanes.slice(0, side ? 2 : 5).map((l) => <span key={l} className="mls-lane rounded-md px-2 py-0.5 text-[12px]">{l}</span>)}{c.lanes.length > (side ? 2 : 5) && <span className="text-[12px] text-text-muted">+{c.lanes.length - (side ? 2 : 5)}</span>}</span>}
                {c.last_remark && <span className="mt-1.5 line-clamp-2 break-words text-fs-table text-text">{c.last_remark}</span>}
              </span>
              <span className="shrink-0 text-right text-fs-table text-text-muted">
                <span className="block">{c.last_called ? `Called ${ago(c.last_called)}` : 'Not called yet'}</span>
                {c.next_call && <span className={`mt-0.5 block font-medium ${callDue(c) ? (c.next_call < today() ? 'text-danger' : 'text-accent') : ''}`}>{c.next_call === today() ? 'Call today' : `Call on ${fmtDay(c.next_call)}`}</span>}
                {!side && c.phone && <span className="mt-0.5 block text-text max-sm:hidden">{c.phone}</span>}
              </span>
            </button></li>
          ))}
          {!rows.length && <li className="px-5 py-8 text-center text-fs-body text-text-muted">{customers.length ? 'Nobody matches.' : 'Nobody in this list yet. Add the first customer.'}</li>}
        </ul>
      </Card>
      {side && <Side key={picked} list={list} lists={lists} one={one} close={() => pick('')} pick={pick} reload={reload} />}
    </div>
  )
}

function Side({ list, lists, one, close, pick, reload }: { list: MyList; lists: MyList[]; one?: Customer; close: () => void; pick: (id: string) => void; reload: () => Promise<void> }) {
  const [edit, setEdit] = useState(!one), [log, setLog] = useState<Remark[] | null>(null), [bad, setBad] = useState('')
  const id = one?.id
  const read = async () => { if (!id) return; const r = await loadRemarks(id); setBad(r.error?.message ?? ''); setLog(r.data) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void read() }, [id])
  const gone = async () => {
    if (!one) return null
    const e = await hide('my_list_customers', one.id)
    if (e) return e
    close(); await reload()
    useUndo.getState().offer(`Deleted "${one.company}"`, async () => { const x = await hide('my_list_customers', one.id, false); await reload(); return x })
    return null
  }
  return (
    <Card className="overflow-hidden lg:sticky lg:top-4" data-testid="customer-card">
      <div className="flex items-start gap-2 px-5 pb-3 pt-4">
        <button type="button" onClick={close} className="-ml-1.5 inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head lg:hidden" aria-label="Back to the list"><ArrowLeft size={17} aria-hidden="true" /></button>
        <div className="min-w-0 flex-1"><h2 className="break-words text-[17px] font-semibold text-text">{one ? one.company : 'New customer'}</h2>{one && !edit && <p className="text-fs-table text-text-muted">{one.person || list.name}</p>}</div>
        {one && !edit && <><Button size="sm" variant="secondary" onClick={() => setEdit(true)}>Edit</Button><DeleteButton what={one.company} onConfirm={gone} /></>}
        <button type="button" onClick={close} aria-label="Close" className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head max-lg:hidden"><X size={17} aria-hidden="true" /></button>
      </div>
      {edit ? <Form list={list} lists={lists} one={one} cancel={() => (one ? setEdit(false) : close())} done={async (nid, to) => { setEdit(false); await reload(); if (to !== list.id) close(); else if (nid) pick(nid) }} />
        : one && <>
          <div className="space-y-3 px-5 pb-4">
            <div className="flex flex-wrap gap-2">
              {one.phone && <a href={`tel:${one.phone.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-9 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-fs-body font-medium text-text hover:border-accent"><Phone size={14} className="mls-ink" aria-hidden="true" />{one.phone}</a>}
              {one.email && <a href={`mailto:${one.email}`} className="inline-flex min-h-9 min-w-0 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-fs-body font-medium text-text hover:border-accent"><Mail size={14} className="mls-ink shrink-0" aria-hidden="true" /><span className="truncate">{one.email}</span></a>}
            </div>
            {!!one.lanes.length && <div><p className="mb-1 text-fs-caption font-medium text-text-muted">Important lanes</p><div className="flex flex-wrap gap-1.5">{one.lanes.map((l) => <span key={l} className="mls-lane rounded-md px-2 py-0.5 text-[13px]">{l}</span>)}</div></div>}
            <dl className="grid grid-cols-2 gap-3 text-fs-body"><div><dt className="text-fs-caption font-medium text-text-muted">Last called</dt><dd className="font-semibold text-text">{one.last_called ? `${fmtDay(one.last_called)} (${ago(one.last_called)})` : 'Not yet'}</dd></div><div><dt className="text-fs-caption font-medium text-text-muted">Next call</dt><dd className={`font-semibold ${callDue(one) ? 'text-danger' : 'text-text'}`}>{one.next_call ? fmtDay(one.next_call) : 'Not set'}</dd></div></dl>
          </div>
          <Log one={one} done={async () => { await Promise.all([read(), reload()]) }} />
          <div className="border-t border-border px-5 pb-5 pt-4">
            <h3 className="mb-3 text-fs-section font-semibold text-text">History</h3>
            {bad && <p role="alert" className="text-fs-table text-danger">{bad}</p>}
            {log && !log.length && <p className="text-fs-body text-text-muted">Nothing yet. Save the first call above.</p>}
            <ol className="mls-time max-h-[46vh] overflow-y-auto" data-testid="customer-history">
              {(log ?? []).map((r) => <li key={r.id} className="group">
                <span className="mls-dot absolute left-0 top-0 flex h-5 w-5 items-center justify-center rounded-full text-white" aria-hidden="true">{r.kind === 'Call' ? <PhoneCall size={11} /> : <StickyNote size={11} />}</span>
                <span className="flex items-center gap-2 text-fs-table text-text-muted"><b className="font-semibold text-text">{r.kind}</b>{fmtDay(r.on_date)} · {ago(r.on_date)}<span className="ml-auto"><DeleteButton what={`this ${r.kind.toLowerCase()}`} onConfirm={async () => { const e = await dropRemark(r.id); if (!e) await Promise.all([read(), reload()]); return e }} /></span></span>
                {r.body && <p className="whitespace-pre-wrap break-words text-fs-body text-text">{r.body}</p>}
              </li>)}
            </ol>
          </div>
        </>}
    </Card>
  )
}

/** A call or a note, with the day and when to call again. */
function Log({ one, done }: { one: Customer; done: () => Promise<void> }) {
  const [kind, setKind] = useState<'Call' | 'Note'>('Call'), [on, setOn] = useState(today()), [body, setBody] = useState(''), [next, setNext] = useState(callDue(one) ? '' : (one.next_call ?? '')), [bad, setBad] = useState('')
  const save = async () => {
    if (!body.trim() && kind === 'Note') { setBad('Write the note first.'); return }
    if (!on || on > today()) { setBad('The day cannot be in the future.'); return }
    const e = await addRemark(one.id, kind, on, body, kind === 'Call' ? next : (one.next_call ?? null))
    if (e) { setBad(e); return }
    setBody(''); setBad(''); setOn(today()); await done()
  }
  return (
    <div className="border-t border-border bg-surface-head px-5 py-4">
      <div className="mb-2.5 flex gap-2" role="group" aria-label="What to save">{(['Call', 'Note'] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setBad('') }} className={`min-h-8 rounded-full border px-3.5 text-fs-table font-semibold ${kind === k ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text'}`}>{k === 'Call' ? 'I called' : 'Note'}</button>)}</div>
      <textarea value={body} onChange={(e) => { setBody(e.target.value); setBad('') }} rows={2} maxLength={4000} aria-label="Remark" placeholder={kind === 'Call' ? 'What did they say?' : 'Write a note'} className="w-full rounded-btn border border-line bg-surface px-3 py-2 text-fs-body text-text" />
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="text-fs-caption font-medium text-text-muted">{kind === 'Call' ? 'Called on' : 'Day'}<DateBox value={on} max={today()} onChange={(e) => setOn(e.target.value)} className="mt-1 block w-[136px] rounded-btn border border-line bg-surface px-3 py-2 text-fs-body text-text" /></label>
        {kind === 'Call' && <label className="text-fs-caption font-medium text-text-muted">Call again on<DateBox value={next} onChange={(e) => setNext(e.target.value)} className="mt-1 block w-[136px] rounded-btn border border-line bg-surface px-3 py-2 text-fs-body text-text" /></label>}
        <Button size="sm" className="ml-auto" onClick={save}>{kind === 'Call' ? 'Save call' : 'Save note'}</Button>
      </div>
      {bad && <p role="alert" className="mt-2 text-fs-table text-danger">{bad}</p>}
    </div>
  )
}

function Form({ list, lists, one, cancel, done }: { list: MyList; lists: MyList[]; one?: Customer; cancel: () => void; done: (id: string | null, list: string) => Promise<void> }) {
  const [f, setF] = useState<CustomerForm>({ company: one?.company ?? '', person: one?.person ?? '', phone: one?.phone ?? '', email: one?.email ?? '', lanes: one?.lanes ?? [], next_call: one?.next_call ?? '', last_called: '', remark: '', list_id: list.id })
  const [lane, setLane] = useState(''), [bad, setBad] = useState('')
  const put = (p: Partial<CustomerForm>) => { setF((x) => ({ ...x, ...p })); setBad('') }
  const withLane = (x: CustomerForm) => (lane.trim() && !x.lanes.includes(lane.trim()) ? { ...x, lanes: [...x.lanes, lane.trim()] } : x)
  const save = async () => {
    const x = withLane(f)
    if (!x.company.trim()) { setBad('Type the customer\'s name.'); return }
    if (x.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.email.trim())) { setBad('This mail address is not complete.'); return }
    if (x.last_called > today()) { setBad('The last call cannot be in the future.'); return }
    if (one) { const e = await saveCustomer(one.id, x); if (e) { setBad(e); return } await done(null, x.list_id); return }
    const r = await addCustomer(x)
    if (r.error) { setBad(r.error); return }
    await done(r.id, x.list_id)
  }
  const label = 'block text-fs-table font-medium text-text', day = 'mt-1 w-full rounded-btn border border-line bg-surface px-3.5 py-2.5 text-sm text-text'
  return (
    <form className="space-y-3 px-5 pb-5" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void save() }} data-testid="customer-form">
      <label className={label}>Customer<TextInput autoFocus maxLength={160} value={f.company} onChange={(e) => put({ company: e.target.value })} className="mt-1" /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Contact person<TextInput maxLength={120} value={f.person} onChange={(e) => put({ person: e.target.value })} className="mt-1" /></label>
        <label className={label}>Phone no.<TextInput type="tel" maxLength={60} value={f.phone} onChange={(e) => put({ phone: e.target.value })} className="mt-1" /></label>
      </div>
      <label className={label}>Mail<TextInput maxLength={200} value={f.email} onChange={(e) => put({ email: e.target.value })} className="mt-1" /></label>
      <div><label className={label}>Important lanes<TextInput maxLength={120} value={lane} placeholder="Mersin to Nhava Sheva, then Enter" onChange={(e) => setLane(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && lane.trim()) { e.preventDefault(); setF(withLane); setLane('') } }} className="mt-1" /></label>
        {!!f.lanes.length && <div className="mt-2 flex flex-wrap gap-1.5">{f.lanes.map((l) => <span key={l} className="mls-lane inline-flex items-center gap-1 rounded-md py-0.5 pl-2 pr-1 text-[13px]">{l}<button type="button" aria-label={`Remove ${l}`} onClick={() => put({ lanes: f.lanes.filter((x) => x !== l) })} className="rounded p-1 text-text-muted hover:text-danger"><X size={13} aria-hidden="true" /></button></span>)}</div>}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        {!one && <label className={label}>Last called<DateBox value={f.last_called} max={today()} onChange={(e) => put({ last_called: e.target.value })} className={day} /></label>}
        <label className={label}>Next call<DateBox value={f.next_call} onChange={(e) => put({ next_call: e.target.value })} className={day} /></label>
        {one && <label className={label}>List<Select value={f.list_id} onChange={(e) => put({ list_id: e.target.value })} className="mt-1">{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></label>}
      </div>
      {!one && <label className={label}>Remark<textarea rows={2} maxLength={4000} value={f.remark} onChange={(e) => put({ remark: e.target.value })} className={day} /></label>}
      {bad && <p role="alert" className="text-fs-table text-danger">{bad}</p>}
      <div className="flex gap-2 pt-1"><Button onClick={save}>{one ? 'Save' : 'Add customer'}</Button><Button variant="secondary" onClick={cancel}>Cancel</Button></div>
    </form>
  )
}
