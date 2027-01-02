import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Mail, MapPin, MessageSquare, Pencil, Phone, PhoneCall, Plus, Search, StickyNote, X } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { DateBox } from '../ui/DateInput'
import { DeleteButton } from '../ui/DeleteButton'
import { Select, TextInput } from '../ui/Field'
import { useUndo } from '../ui/UndoBar'
import { fmtDay } from '../ui/format'
import { MasterExcelButton } from '../masters/MasterExcelButton'
import { useStatesOf } from '../../lib/geo'
import { addCustomer, addRemark, ago, callDue, dropRemark, hide, loadRemarks, loadTheirs, quiet, saveCustomer, today, type Customer, type CustomerForm, type Kind, type MyList, type Person, type Remark, type Shared, type Theirs } from '../../lib/myLists'
import { useBackState } from '../../lib/backState'

type Show = 'all' | 'due' | 'quiet'
const letters = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
const NOBODY: Person = { name: '', designation: '', phone: '', email: '', state: '' }
const MARK: Record<Kind, [string, typeof Phone]> = { Call: ['I called', PhoneCall], Text: ['I texted', MessageSquare], Note: ['Remark only', StickyNote] }
/** "a@x.in / b@x.in" is two. */
const parted = (s: string) => [...new Set(s.split(/\s*[/;]\s*/).filter(Boolean))]
const lines = (c: Customer, k: keyof Person) => c.people.map((p) => p[k]).join('\n')

/** One Sales list: its customers on the left, the chosen customer with the history of calls and remarks beside it. */
export function SalesList({ list, lists, customers, shared, theirs, picked, pick, reload, onRename, onDelete }: {
  list: MyList; lists: MyList[]; customers: Customer[]; shared: Shared[]; theirs: Theirs; picked: string; pick: (id: string) => void; reload: () => Promise<void>; onRename: () => void; onDelete: () => Promise<string | null>
}) {
  const [q, setQ] = useBackState('sales-list.q', ''), [show, setShow] = useBackState<Show>('sales-list.show', 'all')
  const one = customers.find((c) => c.id === picked), adding = picked === 'new'
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return customers.filter((c) => (show === 'due' ? callDue(c) : show === 'quiet' ? quiet(c) : true) && words.every((w) => [c.company, ...c.people.flatMap((p) => Object.values(p)), ...c.offices, ...c.details.map((d) => d.value), c.last_remark, theirs[c.id]?.[0]?.body, ...c.lanes].join(' ').toLowerCase().includes(w)))
  }, [customers, theirs, q, show])
  const tabs: [Show, string, number][] = [['all', 'All', customers.length], ['due', 'To call', customers.filter(callDue).length], ['quiet', 'Not called for 30 days', customers.filter(quiet).length]]
  const side = adding || !!one, labels = [...new Set(customers.flatMap((c) => c.details.map((d) => d.label)))]
  return (
    <div className={`mls-c${list.colour} grid items-start gap-4 ${side ? 'lg:grid-cols-[minmax(0,1fr)_minmax(340px,430px)]' : ''}`} data-testid="sales-list">
      <Card className={`overflow-hidden ${side ? 'max-lg:hidden' : ''}`}>
        <div className="flex flex-wrap items-center gap-2 px-5 pb-3 pt-4">
          <span className="mls-dot h-3 w-3 rounded-full" aria-hidden="true" /><h2 className="mr-1 text-[16px] font-semibold text-text">{list.name}</h2>
          <button type="button" onClick={onRename} aria-label={`Rename ${list.name}`} title="Rename or change the colour" className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head hover:text-text"><Pencil size={15} aria-hidden="true" /></button>
          <DeleteButton what={list.name} onConfirm={onDelete} />
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {!!customers.length && <MasterExcelButton title={list.name} label="Excel" headers={['Customer', 'Contact', 'Designation', 'Phone', 'Mail', 'Office state', 'Office address', 'Important lanes', 'Last called', 'Last texted', 'Next call', 'Latest remark', ...labels]} rows={() => rows.map((c) => [c.company, lines(c, 'name'), lines(c, 'designation'), lines(c, 'phone'), lines(c, 'email'), lines(c, 'state'), c.offices.join('\n'), c.lanes.join(', '), fmtDay(c.last_called), fmtDay(c.last_texted), fmtDay(c.next_call), c.last_remark, ...labels.map((l) => c.details.find((d) => d.label === l)?.value ?? '')])} />}
            <Button size="sm" onClick={() => pick('new')}><Plus size={15} aria-hidden="true" /> Add customer</Button>
          </span>
        </div>
        {!!customers.length && <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
          <span className="relative min-w-[200px] flex-1"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 z-[1] -translate-y-1/2 text-text-muted" aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find in this list" placeholder="Name, lane, phone, address, remark" className="w-full rounded-btn border border-line bg-surface py-2 pl-9 pr-3 text-fs-body text-text" /></span>
          {tabs.map(([k, w, n]) => <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={`min-h-8 rounded-full border px-3 text-fs-table font-medium ${show === k ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:border-accent'}`}>{w} {n}</button>)}
        </div>}
        <ul className="divide-y divide-row-line border-t border-border">
          {rows.map((c) => (
            <li key={c.id}><button type="button" aria-current={c.id === picked} onClick={() => pick(c.id === picked ? '' : c.id)} data-testid="customer-row" className="mls-row flex w-full items-start gap-3.5 px-5 py-3.5 text-left hover:bg-surface-head">
              <span className="mls-badge flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold" aria-hidden="true">{letters(c.company)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2.5"><span className="break-words text-[14px] font-semibold text-text">{c.company}</span>{c.people[0]?.name && <span className="text-fs-table text-text-muted">{c.people[0].name}{c.people.length > 1 && ` +${c.people.length - 1} more`}</span>}</span>
                {!!c.lanes.length && <span className="mt-1.5 flex flex-wrap gap-1.5">{c.lanes.slice(0, side ? 2 : 5).map((l) => <span key={l} className="mls-lane rounded-md px-2 py-0.5 text-[12px]">{l}</span>)}{c.lanes.length > (side ? 2 : 5) && <span className="text-[12px] text-text-muted">+{c.lanes.length - (side ? 2 : 5)}</span>}</span>}
                {c.last_remark && <span className="mt-1.5 line-clamp-2 break-words text-fs-table text-text">{c.last_remark}</span>}
                {theirs[c.id]?.[0] && <span className="mt-1 line-clamp-2 break-words text-fs-table text-text-muted"><b className="font-semibold">{theirs[c.id][0].name}:</b> {theirs[c.id][0].body}</span>}
              </span>
              <span className="shrink-0 text-right text-fs-table text-text-muted">
                <span className="block">{c.last_called ? `Called ${ago(c.last_called)}` : 'Not called yet'}</span>
                {c.last_texted && <span className="mt-0.5 block">Texted {ago(c.last_texted)}</span>}
                {c.next_call && <span className={`mt-0.5 block font-medium ${callDue(c) ? (c.next_call < today() ? 'text-danger' : 'text-accent') : ''}`}>{c.next_call === today() ? 'Call today' : `Call on ${fmtDay(c.next_call)}`}</span>}
                {!side && c.people[0]?.phone && <span className="mt-0.5 block text-text max-sm:hidden">{c.people[0].phone}</span>}
              </span>
            </button></li>
          ))}
          {!rows.length && <li className="px-5 py-8 text-center text-fs-body text-text-muted">{customers.length ? 'Nobody matches.' : 'Nobody in this list yet. Add the first customer.'}</li>}
        </ul>
      </Card>
      {side && <Side key={picked} list={list} lists={lists} one={one} shared={shared} close={() => pick('')} pick={pick} reload={reload} />}
    </div>
  )
}

function Side({ list, lists, one, shared, close, pick, reload }: { list: MyList; lists: MyList[]; one?: Customer; shared: Shared[]; close: () => void; pick: (id: string) => void; reload: () => Promise<void> }) {
  const [edit, setEdit] = useState(!one), [log, setLog] = useState<Remark[] | null>(null), [bad, setBad] = useState(''), [them, setThem] = useState<Theirs[string]>([])
  const id = one?.id, reader = shared.find((s) => s.reads_mine), writer = shared.find((s) => s.i_read)
  const read = async () => { if (!id) return; const [r, t] = await Promise.all([loadRemarks(id), writer ? loadTheirs(id) : null]); setThem(t?.[id] ?? []); setBad(r.error?.message ?? ''); setLog(r.data) }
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
        <div className="min-w-0 flex-1"><h2 className="break-words text-[17px] font-semibold text-text">{one ? one.company : 'New customer'}</h2>{one && !edit && <p className="text-fs-table text-text-muted">{list.name}</p>}</div>
        {one && !edit && <><Button size="sm" variant="secondary" onClick={() => setEdit(true)}>Edit</Button><DeleteButton what={one.company} onConfirm={gone} /></>}
        <button type="button" onClick={close} aria-label="Close" className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head max-lg:hidden"><X size={17} aria-hidden="true" /></button>
      </div>
      {edit ? <Form list={list} lists={lists} one={one} cancel={() => (one ? setEdit(false) : close())} done={async (nid, to) => { setEdit(false); await reload(); if (to !== list.id) close(); else if (nid) pick(nid) }} />
        : one && <>
          <div className="space-y-3 px-5 pb-4">
            {!!one.people.length && <ul className="divide-y divide-row-line rounded-btn border border-border" data-testid="people">{one.people.map((p, i) => (
              <li key={i} className="px-3.5 py-2.5">
                {(p.name || p.designation || p.state) && <p className="flex flex-wrap items-baseline gap-x-2 text-fs-body"><span className="font-semibold text-text">{p.name || 'No name'}</span>{p.designation && <span className="text-fs-table text-text-muted">{p.designation}</span>}{p.state && <span className="ml-auto inline-flex items-center gap-1 text-fs-table text-text-muted"><MapPin size={12} aria-hidden="true" />{p.state}</span>}</p>}
                {(p.phone || p.email) && <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-fs-body">
                  {parted(p.phone).map((t) => <a key={t} href={`tel:${t.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-7 items-center gap-1.5 font-medium text-text hover:underline"><Phone size={13} className="mls-ink" aria-hidden="true" />{t}</a>)}
                  {parted(p.email).map((m) => <a key={m} href={`mailto:${m}`} className="inline-flex min-h-7 min-w-0 items-center gap-1.5 font-medium text-text hover:underline"><Mail size={13} className="mls-ink shrink-0" aria-hidden="true" /><span className="break-all">{m}</span></a>)}
                </p>}
              </li>))}</ul>}
            {!!one.offices.length && <div data-testid="offices"><p className="mb-1 text-fs-caption font-medium text-text-muted">{one.offices.length > 1 ? 'Offices' : 'Office'}</p><ul className="space-y-1">{one.offices.map((o, i) => <li key={i} className="flex items-start gap-1.5 text-fs-body text-text"><MapPin size={14} className="mls-ink mt-0.5 shrink-0" aria-hidden="true" /><span className="whitespace-pre-wrap break-words">{o}</span></li>)}</ul></div>}
            {!!one.lanes.length && <div><p className="mb-1 text-fs-caption font-medium text-text-muted">Important lanes</p><div className="flex flex-wrap gap-1.5">{one.lanes.map((l) => <span key={l} className="mls-lane rounded-md px-2 py-0.5 text-[13px]">{l}</span>)}</div></div>}
            <dl className="grid grid-cols-2 gap-3 text-fs-body sm:grid-cols-3"><div><dt className="text-fs-caption font-medium text-text-muted">Last called</dt><dd className="font-semibold text-text">{one.last_called ? `${fmtDay(one.last_called)} (${ago(one.last_called)})` : 'Not yet'}</dd></div><div><dt className="text-fs-caption font-medium text-text-muted">Last texted</dt><dd className="font-semibold text-text">{one.last_texted ? `${fmtDay(one.last_texted)} (${ago(one.last_texted)})` : 'Not yet'}</dd></div><div><dt className="text-fs-caption font-medium text-text-muted">Next call</dt><dd className={`font-semibold ${callDue(one) ? 'text-danger' : 'text-text'}`}>{one.next_call ? fmtDay(one.next_call) : 'Not set'}</dd></div></dl>
            {!!one.details.length && <dl className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-fs-body sm:grid-cols-3" data-testid="details">{one.details.map((d) => <div key={d.label} className={d.value.length > 40 ? 'col-span-full' : ''}><dt className="text-fs-caption font-medium text-text-muted">{d.label}</dt><dd className="break-words text-text">{d.value}</dd></div>)}</dl>}
          </div>
          <Log one={one} reader={reader?.name} done={async () => { await Promise.all([read(), reload()]) }} />
          {!!them.length && <div className="border-t border-border px-5 pb-4 pt-4" data-testid="their-remarks">
            <h3 className="mb-2 text-fs-section font-semibold text-text">Remarks by {writer?.name}</h3>
            <ul className="max-h-[30vh] space-y-2 overflow-y-auto">{them.map((t, i) => <li key={i} className="whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-fs-body text-text">{t.body}</li>)}</ul>
          </div>}
          <div className="border-t border-border px-5 pb-5 pt-4">
            <h3 className="mb-3 text-fs-section font-semibold text-text">{shared.length ? 'My history' : 'History'}</h3>
            {bad && <p role="alert" className="text-fs-table text-danger">{bad}</p>}
            {log && !log.length && <p className="text-fs-body text-text-muted">Nothing yet. Save a remark or a call above.</p>}
            <ol className="mls-time max-h-[46vh] overflow-y-auto" data-testid="customer-history">
              {(log ?? []).map((r) => <li key={r.id} className="group">
                <span className="mls-dot absolute left-0 top-0 flex h-5 w-5 items-center justify-center rounded-full text-white" aria-hidden="true">{r.kind === 'Call' ? <PhoneCall size={11} /> : r.kind === 'Text' ? <MessageSquare size={11} /> : <StickyNote size={11} />}</span>
                <span className="flex items-center gap-2 text-fs-table text-text-muted"><b className="font-semibold text-text">{r.kind === 'Note' ? 'Remark' : r.kind}</b>{fmtDay(r.on_date)} · {ago(r.on_date)}<span className="ml-auto"><DeleteButton what={`this ${r.kind === 'Note' ? 'remark' : r.kind.toLowerCase()}`} onConfirm={async () => { const e = await dropRemark(r.id); if (!e) await Promise.all([read(), reload()]); return e }} /></span></span>
                {r.body && <p className="whitespace-pre-wrap break-words text-fs-body text-text">{r.body}</p>}
              </li>)}
            </ol>
          </div>
        </>}
    </Card>
  )
}

/** A remark alone, or a call or a text with its day and when to call again. */
function Log({ one, reader, done }: { one: Customer; reader?: string; done: () => Promise<void> }) {
  const [kind, setKind] = useState<Kind>('Note'), [on, setOn] = useState(today()), [body, setBody] = useState(''), [next, setNext] = useState(callDue(one) ? '' : (one.next_call ?? '')), [bad, setBad] = useState('')
  const save = async () => {
    if (!body.trim() && kind === 'Note') { setBad('Write the remark first.'); return }
    if (!on || on > today()) { setBad('The day cannot be in the future.'); return }
    const e = await addRemark(one.id, kind, kind === 'Note' ? today() : on, body, kind === 'Note' ? (one.next_call ?? null) : next)
    if (e) { setBad(e); return }
    setBody(''); setBad(''); setOn(today()); await done()
  }
  return (
    <div className="border-t border-border bg-surface-head px-5 py-4">
      <div className="mb-2.5 flex gap-2" role="group" aria-label="What to save">{(['Note', 'Call', 'Text'] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setBad('') }} className={`min-h-8 rounded-full border px-3.5 text-fs-table font-semibold ${kind === k ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text'}`}>{MARK[k][0]}</button>)}</div>
      <textarea value={body} onChange={(e) => { setBody(e.target.value); setBad('') }} rows={2} maxLength={4000} aria-label="Remark" placeholder={kind === 'Call' ? 'What did they say?' : kind === 'Text' ? 'What did you write, or what did they answer?' : 'Write a remark. It does not count as a call.'} className="w-full rounded-btn border border-line bg-surface px-3 py-2 text-fs-body text-text" />
      <div className="mt-2 flex flex-wrap items-end gap-3">
        {kind !== 'Note' && <label className="text-fs-caption font-medium text-text-muted">{kind === 'Call' ? 'Called on' : 'Texted on'}<DateBox value={on} max={today()} onChange={(e) => setOn(e.target.value)} className="mt-1 block w-[136px] rounded-btn border border-line bg-surface px-3 py-2 text-fs-body text-text" /></label>}
        {kind !== 'Note' && <label className="text-fs-caption font-medium text-text-muted">Next call on<DateBox value={next} onChange={(e) => setNext(e.target.value)} className="mt-1 block w-[136px] rounded-btn border border-line bg-surface px-3 py-2 text-fs-body text-text" /></label>}
        <Button size="sm" className="ml-auto" onClick={save}>{`Save ${kind === 'Note' ? 'remark' : kind.toLowerCase()}`}</Button>
      </div>
      {reader && <p className="mt-2 text-fs-caption text-text-muted">{reader} can read your remark, not the day you called or texted.</p>}
      {bad && <p role="alert" className="mt-2 text-fs-table text-danger">{bad}</p>}
    </div>
  )
}

function Form({ list, lists, one, cancel, done }: { list: MyList; lists: MyList[]; one?: Customer; cancel: () => void; done: (id: string | null, list: string) => Promise<void> }) {
  const [f, setF] = useState<CustomerForm>({ company: one?.company ?? '', people: one?.people.length ? one.people : [NOBODY], offices: one?.offices.length ? one.offices : [''], details: one?.details ?? [], lanes: one?.lanes ?? [], next_call: one?.next_call ?? '', last_called: '', remark: '', list_id: list.id })
  const [lane, setLane] = useState(''), [bad, setBad] = useState('')
  const states = useStatesOf('India') ?? []
  const who = (i: number, p: Partial<Person>) => { setF((x) => ({ ...x, people: x.people.map((y, k) => (k === i ? { ...y, ...p } : y)) })); setBad('') }
  const put = (p: Partial<CustomerForm>) => { setF((x) => ({ ...x, ...p })); setBad('') }
  const withLane = (x: CustomerForm) => (lane.trim() && !x.lanes.includes(lane.trim()) ? { ...x, lanes: [...x.lanes, lane.trim()] } : x)
  const save = async () => {
    const l = withLane(f), x = { ...l, offices: l.offices.map((o) => o.trim()).filter(Boolean), details: l.details.map((d) => ({ ...d, value: d.value.trim() })).filter((d) => d.value), people: l.people.map((p) => ({ name: p.name.trim(), designation: p.designation.trim(), phone: p.phone.trim(), email: p.email.trim(), state: p.state.trim() })).filter((p) => Object.values(p).some(Boolean)) }
    if (!x.company.trim()) { setBad('Type the customer\'s name.'); return }
    const wrong = x.people.find((p) => !one?.people.some((o) => o.email.trim() === p.email) && parted(p.email).some((m) => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(m)))
    if (wrong) { setBad(`The mail address ${wrong.email} is not complete.`); return }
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
      <datalist id="mls-states">{states.map((s) => <option key={s} value={s} />)}</datalist>
      {f.people.map((p, i) => (
        <fieldset key={i} className="rounded-btn border border-border px-3.5 pb-3.5 pt-2" data-testid="person">
          <legend className="sr-only">Person {i + 1}</legend>
          <div className="flex min-h-8 items-center justify-between"><span className="text-fs-table font-semibold text-text">Person {i + 1}</span>{f.people.length > 1 && <button type="button" aria-label={`Remove person ${i + 1}`} title="Remove this person" onClick={() => put({ people: f.people.filter((_, k) => k !== i) })} className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head hover:text-danger"><X size={15} aria-hidden="true" /></button>}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>Name<TextInput maxLength={120} value={p.name} onChange={(e) => who(i, { name: e.target.value })} className="mt-1" /></label>
            <label className={label}>Designation<TextInput maxLength={120} value={p.designation} onChange={(e) => who(i, { designation: e.target.value })} className="mt-1" /></label>
            <label className={label}>Phone no.<TextInput type="tel" maxLength={60} value={p.phone} onChange={(e) => who(i, { phone: e.target.value })} className="mt-1" /></label>
            <label className={label}>Office state<TextInput maxLength={80} list="mls-states" value={p.state} onChange={(e) => who(i, { state: e.target.value })} className="mt-1" /></label>
            <label className={`${label} sm:col-span-2`}>Mail<TextInput maxLength={200} value={p.email} onChange={(e) => who(i, { email: e.target.value })} className="mt-1" /></label>
          </div>
        </fieldset>))}
      {f.people.length < 30 && <Button type="button" size="sm" variant="secondary" onClick={() => put({ people: [...f.people, NOBODY] })}><Plus size={14} aria-hidden="true" /> Add another person</Button>}
      <fieldset className="space-y-2" data-testid="offices-form"><legend className="text-fs-table font-medium text-text">Office address</legend>
        {f.offices.map((o, i) => <div key={i} className="flex items-start gap-1.5"><textarea rows={2} maxLength={400} aria-label={`Office address ${i + 1}`} value={o} onChange={(e) => put({ offices: f.offices.map((x, k) => (k === i ? e.target.value : x)) })} className={day} />{f.offices.length > 1 && <button type="button" aria-label={`Remove office ${i + 1}`} title="Remove this office" onClick={() => put({ offices: f.offices.filter((_, k) => k !== i) })} className="mt-1 inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head hover:text-danger"><X size={15} aria-hidden="true" /></button>}</div>)}
        {f.offices.length < 30 && <Button type="button" size="sm" variant="secondary" onClick={() => put({ offices: [...f.offices, ''] })}><Plus size={14} aria-hidden="true" /> Add another office</Button>}
      </fieldset>
      <div><label className={label}>Important lanes<TextInput maxLength={120} value={lane} placeholder="Mersin to Nhava Sheva, then Enter" onChange={(e) => setLane(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && lane.trim()) { e.preventDefault(); setF(withLane); setLane('') } }} className="mt-1" /></label>
        {!!f.lanes.length && <div className="mt-2 flex flex-wrap gap-1.5">{f.lanes.map((l) => <span key={l} className="mls-lane inline-flex items-center gap-1 rounded-md py-0.5 pl-2 pr-1 text-[13px]">{l}<button type="button" aria-label={`Remove ${l}`} onClick={() => put({ lanes: f.lanes.filter((x) => x !== l) })} className="rounded p-1 text-text-muted hover:text-danger"><X size={13} aria-hidden="true" /></button></span>)}</div>}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        {!one && <label className={label}>Last called<DateBox value={f.last_called} max={today()} onChange={(e) => put({ last_called: e.target.value })} className={day} /></label>}
        <label className={label}>Next call<DateBox value={f.next_call} onChange={(e) => put({ next_call: e.target.value })} className={day} /></label>
        {one && <label className={label}>List<Select value={f.list_id} onChange={(e) => put({ list_id: e.target.value })} className="mt-1">{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></label>}
      </div>
      {!!f.details.length && <div className="grid gap-3 sm:grid-cols-2">{f.details.map((d, i) => <label key={d.label} className={label}>{d.label}<TextInput maxLength={1000} value={d.value} onChange={(e) => put({ details: f.details.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)) })} className="mt-1" /></label>)}</div>}
      {!one && <label className={label}>Remark<textarea rows={2} maxLength={4000} value={f.remark} onChange={(e) => put({ remark: e.target.value })} className={day} /></label>}
      {bad && <p role="alert" className="text-fs-table text-danger">{bad}</p>}
      <div className="flex gap-2 pt-1"><Button onClick={save}>{one ? 'Save' : 'Add customer'}</Button><Button variant="secondary" onClick={cancel}>Cancel</Button></div>
    </form>
  )
}
