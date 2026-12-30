import { LiquidBack } from '../ui/Liquid'
import './mylists.css'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, ContactRound, FileSpreadsheet, PhoneCall, Plus, Table2, Users } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { TextInput } from '../ui/Field'
import { Skeleton } from '../ui/Skeleton'
import { useUndo } from '../ui/UndoBar'
import { toastError, toastOk } from '../ui/Toast'
import { addList, ago, callDue, hide, importCustomers, importSheet, loadCustomers, loadLists, loadShared, loadTheirs, saveList, type Customer, type MyList, type Shared, type Theirs } from '../../lib/myLists'
import { readSheets, toCustomers } from '../../lib/myListSheets'
import { SalesList } from './SalesList'
import { TrackerSheet } from './TrackerSheet'
import { TrackerContacts } from './TrackerContacts'
import { rolesOf } from '../../lib/trackerDirectory'
import { useFresh } from './useFresh'

/** The Master Tracker's own first page: every line and agent of its sheets with contacts, offices and ports. */
const CONTACTS = 'contacts'
export type Place = { section: '' | 'sales' | 'tracker'; list: string; customer: string }

/** The person's own lists: Sales (lists of customers) and Master Tracker (the other sheets of an Excel). The same at every company the person opens. */
export function MyLists({ place, go }: { place: Place; go: (p: Partial<Place>) => void }) {
  const [lists, setLists] = useState<MyList[] | null>(null), [customers, setCustomers] = useState<Customer[]>([]), [err, setErr] = useState('')
  const [edit, setEdit] = useState<MyList | 'Sales' | 'Tracker' | null>(null), [busy, setBusy] = useState('')
  const [shared, setShared] = useState<Shared[]>([]), [theirs, setTheirs] = useState<Theirs>({})
  const file = useRef<HTMLInputElement>(null)
  const load = useCallback(async () => {
    const [l, c, s, t] = await Promise.all([loadLists(), loadCustomers(), loadShared(), loadTheirs()])
    const bad = (l.error ?? c.error)?.message ?? ''
    setErr(bad); setShared(s); setTheirs(t)
    if (bad) setLists((x) => x ?? []); else { setLists(l.data); setCustomers(c.data) }
  }, [])
  useEffect(() => { void load() }, [load])
  useFresh(!!shared.length, () => { if (!busy) void load() })

  const sales = (lists ?? []).filter((l) => l.section === 'Sales'), sheets = (lists ?? []).filter((l) => l.section === 'Tracker')
  const people = sheets.some((s) => rolesOf(s.columns ?? [])) // a sheet of lines or agents with their contacts
  const of = (id: string) => customers.filter((c) => c.list_id === id)
  const shown = customers.filter((c) => sales.some((l) => l.id === c.list_id)), due = shown.filter(callDue).sort((a, b) => (a.next_call ?? '').localeCompare(b.next_call ?? ''))
  const open = (lists ?? []).find((l) => l.id === place.list)

  const bring = async (f: File) => {
    setBusy('Reading the file…')
    try {
      const { sheets: got, empty } = await readSheets(f)
      if (!got.length) { toastError('This Excel has nothing in it.'); return }
      let first: Partial<Place> | null = null, done = 0, lists = 0
      for (const s of got) {
        setBusy(`Sheet ${done + 1} of ${got.length}: ${s.name}`)
        const people = toCustomers(s), r = people ? await importCustomers(f.name, s.name, people) : await importSheet(f.name, s)
        if (r.error) { toastError(`${done} of ${got.length} sheets are in. "${s.name}" was not: ${r.error}`); break }
        first ??= { section: people ? 'sales' : 'tracker', list: r.id ?? '' }; if (people) lists++; done++
      }
      await load()
      if (done === got.length) toastOk(`${[lists && `${lists} customer ${lists === 1 ? 'sheet' : 'sheets'} in Sales`, done - lists && `${done - lists} ${done - lists === 1 ? 'sheet' : 'sheets'} in Master Tracker`].filter(Boolean).join(', ')}.${empty.length ? ` Empty, left out: ${empty.join(', ')}.` : ''}`)
      if (first) go({ list: '', customer: '', ...(first as Partial<Place>), ...(lists && lists < done ? { section: '', list: '' } : {}) })
    } catch { toastError('This file could not be read. Save it as .xlsx in Excel and try again.') } finally { setBusy('') }
  }
  const remove = async (l: MyList) => {
    const bad = await hide('my_lists', l.id)
    if (bad) return bad
    go({ list: '', customer: '' }); await load()
    useUndo.getState().offer(`Deleted "${l.name}"`, async () => { const e = await hide('my_lists', l.id, false); await load(); return e })
    return null
  }

  const picker = <input ref={file} type="file" accept=".xlsx" className="hidden" data-testid="tracker-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void bring(f) }} />
  const importButton = (words = 'Import Excel') => <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => file.current?.click()}><FileSpreadsheet size={15} aria-hidden="true" /> {busy || words}</Button>
  const both = shared.length ? <span className="mls-badge mls-c0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[13px] font-semibold" data-testid="shared-with"><Users size={13} aria-hidden="true" />Shared with {shared.map((s) => s.name).join(', ')}</span> : null
  const box = edit && <ListBox at={edit} next={edit === 'Sales' ? sales.length : sheets.length} onClose={() => setEdit(null)} onDone={async (id) => { setEdit(null); await load(); if (id) go({ list: id, customer: '' }) }} />
  if (err && !lists?.length) return <Card className="mb-4 p-5"><p role="alert" className="text-fs-body text-danger">Your lists could not be read: {err}</p><Button size="sm" variant="secondary" className="mt-3" onClick={() => void load()}>Try again</Button></Card>
  if (!lists) return <div className="mb-4 grid gap-4 md:grid-cols-2"><Skeleton className="h-32 w-full" /><Skeleton className="h-32 w-full" /></div>

  if (!place.section) return (
    <section aria-label="My lists" className="mb-5" data-testid="my-lists">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="flex flex-wrap items-center gap-2.5"><h2 className="text-fs-section font-semibold text-text">Lists</h2>{both}</span>{importButton()}</div>
      <div className="grid items-stretch gap-4 md:grid-cols-2">
        <Tile name="Sales" icon={Users} testid="tile-sales" onOpen={() => go({ section: 'sales' })} figures={<><Big n={sales.length} w={sales.length === 1 ? 'list' : 'lists'} /><Big n={shown.length} w={shown.length === 1 ? 'customer' : 'customers'} /><Big n={due.length} w="to call today" /></>}
          items={sales.map((l) => ({ id: l.id, name: l.name, n: of(l.id).length }))} pick={(list) => go({ section: 'sales', list })} empty="No list yet" />
        <Tile name="Master Tracker" icon={Table2} second testid="tile-tracker" onOpen={() => go({ section: 'tracker', list: people ? CONTACTS : (sheets[0]?.id ?? '') })} figures={<Big n={sheets.length} w={sheets.length === 1 ? 'sheet' : 'sheets'} />}
          items={[...(people ? [{ id: CONTACTS, name: 'Contacts and ports' }] : []), ...sheets.map((s) => ({ id: s.id, name: s.name }))]} pick={(list) => go({ section: 'tracker', list })} empty="No sheet yet" />
      </div>
      {picker}
    </section>
  )

  const crumb = (
    <nav aria-label="Where you are" className="mb-3 flex flex-wrap items-center gap-1.5 text-fs-body">
      <button type="button" className="font-medium text-accent hover:underline" onClick={() => go({ section: '', list: '', customer: '' })}>My page</button><ChevronRight size={14} className="text-text-muted" aria-hidden="true" />
      {place.section === 'sales' && open ? <><button type="button" className="font-medium text-accent hover:underline" onClick={() => go({ list: '', customer: '' })}>Sales</button><ChevronRight size={14} className="text-text-muted" aria-hidden="true" /><span aria-current="page" className="font-semibold text-text">{open.name}</span></>
        : <span aria-current="page" className="font-semibold text-text">{place.section === 'sales' ? 'Sales' : 'Master Tracker'}</span>}
      {both && <span className="ml-2">{both}</span>}
    </nav>
  )

  if (place.section === 'tracker') return (
    <section aria-label="Master Tracker" data-testid="my-tracker">
      {crumb}{picker}{box}
      <div className="grid items-start gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          {people && <button type="button" aria-current={place.list === CONTACTS} onClick={() => go({ list: CONTACTS, customer: '' })} data-testid="open-contacts" className={`mls-row mls-c0 flex w-full items-center gap-2.5 border-b border-border px-4 py-3 text-left text-fs-body text-text hover:bg-surface-head ${place.list === CONTACTS ? 'font-semibold' : 'font-medium'}`}><ContactRound size={17} className="mls-ink shrink-0" aria-hidden="true" />Contacts and ports</button>}
          <div className="flex items-center justify-between gap-2 px-4 pb-2 pt-3.5"><h2 className="text-fs-section font-semibold text-text">Sheets</h2><span className="text-fs-caption text-text-muted">{sheets.length}</span></div>
          <ul className="max-h-[26vh] overflow-y-auto lg:max-h-[62vh]">
            {sheets.map((s, i) => <li key={s.id}><button type="button" aria-current={open?.id === s.id} onClick={() => go({ list: s.id, customer: '' })} className={`mls-row mls-c${i % 6} flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-fs-body text-text hover:bg-surface-head`}><span className="mls-dot h-2.5 w-2.5 shrink-0 rounded-full" aria-hidden="true" /><span className={`min-w-0 break-words ${open?.id === s.id ? 'font-semibold' : ''}`}>{s.name}</span></button></li>)}
            {!sheets.length && <li className="px-4 pb-3 text-fs-body text-text-muted">No sheets yet.</li>}
          </ul>
          <div className="flex flex-wrap gap-2 border-t border-border p-3">{importButton()}<Button size="sm" variant="secondary" onClick={() => setEdit('Tracker')}><Plus size={14} aria-hidden="true" /> New sheet</Button></div>
        </Card>
        {people && place.list === CONTACTS ? <TrackerContacts lists={sheets} shared={shared} picked={place.customer} pick={(id) => go({ customer: id })} openSheet={(id) => go({ list: id, customer: '' })} />
          : open?.section === 'Tracker' ? <TrackerSheet key={open.id} list={open} tone={sheets.findIndex((s) => s.id === open.id) % 6} onRename={() => setEdit(open)} onDelete={() => remove(open)} shared={shared} onList={(l) => setLists((x) => (x ?? []).map((y) => (y.id === l.id ? l : y)))} />
          : <Card className="p-6 text-fs-body text-text-muted">{sheets.length ? 'Choose a sheet.' : 'Import an Excel: its customer sheets become lists in Sales, every other sheet comes here.'}</Card>}
      </div>
    </section>
  )

  if (open?.section === 'Sales') return <section aria-label={open.name}>{crumb}{box}<SalesList list={open} lists={sales} customers={of(open.id)} shared={shared} theirs={theirs} picked={place.customer} pick={(id) => go({ customer: id })} reload={load} onRename={() => setEdit(open)} onDelete={() => remove(open)} /></section>

  return (
    <section aria-label="Sales" data-testid="my-sales">
      {crumb}{box}
      {!!due.length && (
        <Card className="mb-4 overflow-hidden" data-testid="call-today">
          <div className="flex items-center gap-2 px-5 pb-2 pt-4"><PhoneCall size={16} className="text-accent" aria-hidden="true" /><h2 className="text-fs-section font-semibold text-text">To call today</h2><span className="rounded-full bg-accent px-2 text-[12px] font-semibold leading-5 text-accent-ink">{due.length}</span></div>
          <ul className="divide-y divide-row-line">
            {due.slice(0, 6).map((c) => { const l = sales.find((x) => x.id === c.list_id)!; return (
              <li key={c.id} className={`mls-c${l.colour}`}><button type="button" onClick={() => go({ list: l.id, customer: c.id })} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-5 py-2.5 text-left hover:bg-surface-head">
                <span className="mls-dot h-2.5 w-2.5 rounded-full" aria-hidden="true" /><span className="font-semibold text-text">{c.company}</span><span className="text-fs-table text-text-muted">{l.name}</span>
                <span className="ml-auto text-fs-table text-text-muted">{c.people[0]?.phone ?? ''}</span><span className={`text-fs-table font-medium ${c.next_call! < new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) ? 'text-danger' : 'text-accent'}`}>{ago(c.next_call!) === 'today' ? 'Today' : `Due ${ago(c.next_call!)}`}</span>
              </button></li>) })}
          </ul>
          {due.length > 6 && <p className="px-5 pb-3 pt-2 text-fs-table text-text-muted">{due.length - 6} more in the lists below.</p>}
        </Card>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {sales.map((l) => { const mine = of(l.id), call = mine.filter(callDue).length, last = mine.map((c) => c.last_called ?? '').sort().at(-1); return (
          <li key={l.id} className={`mls-c${l.colour}`}><Card hover className="mls-card h-full" data-testid="sales-list-card"><button type="button" onClick={() => go({ list: l.id, customer: '' })} className="block h-full w-full p-5 text-left">
            <span className="flex items-start justify-between gap-3"><span className="min-w-0 break-words text-[16px] font-semibold text-text">{l.name}</span><span className="mls-badge shrink-0 rounded-full px-2.5 py-0.5 text-[13px] font-semibold">{mine.length} {mine.length === 1 ? 'customer' : 'customers'}</span></span>
            <span className="mt-2 block truncate text-fs-table text-text-muted">{mine.length ? mine.slice(0, 4).map((c) => c.company).join(', ') : 'Nobody in it yet'}</span>
            <span className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-fs-table text-text-muted"><span className={call ? 'mls-ink font-semibold' : ''}>{call ? `${call} to call today` : 'No calls due'}</span><span>{last ? `Last call ${ago(last)}` : 'No calls yet'}</span></span>
          </button></Card></li>) })}
        <li><button type="button" onClick={() => setEdit('Sales')} data-testid="new-list" className="flex h-full min-h-[120px] w-full flex-col items-center justify-center gap-1.5 rounded-card border-2 border-dashed border-border p-5 text-fs-body font-semibold text-accent hover:border-accent hover:bg-surface-head"><Plus size={20} aria-hidden="true" />New list<span className="text-fs-table font-normal text-text-muted">For example Marble customers</span></button></li>
      </ul>
    </section>
  )
}

/** One of the two tiles: the figures, and every list by name, one press away. */
function Tile({ name, icon: Icon, second, testid, onOpen, figures, items, pick, empty }: { name: string; icon: typeof Users; second?: boolean; testid: string; onOpen: () => void; figures: ReactNode; items: { id: string; name: string; n?: number }[]; pick: (id: string) => void; empty: string }) {
  return (
    <div className={`mls-tile we-band ${second ? 'mls-tile-b' : ''} flex flex-col p-5`}>
      <LiquidBack />
      <Icon className="mls-art" size={120} aria-hidden="true" />
      <button type="button" onClick={onOpen} data-testid={testid} className="mls-open block w-full text-left">
        <span className="flex items-center gap-2 text-[17px] font-semibold">{name} <ChevronRight size={17} aria-hidden="true" /></span>
        <span className="mt-3 flex flex-wrap gap-x-8 gap-y-2">{figures}</span>
      </button>
      <ul className="relative mt-4 flex flex-wrap gap-2">
        {items.slice(0, 12).map((i) => <li key={i.id}><button type="button" onClick={() => pick(i.id)} className="mls-chip inline-flex min-h-8 items-center gap-2 rounded-full px-3 text-[13px] font-medium">{i.name}{i.n !== undefined && <span className="tabular-nums text-white/80">{i.n}</span>}</button></li>)}
        {items.length > 12 && <li className="self-center text-[13px] text-white/85">+{items.length - 12} more</li>}
        {!items.length && <li className="text-[13px] text-white/85">{empty}</li>}
      </ul>
    </div>
  )
}

const Big = ({ n, w }: { n: number; w: string }) => <span className="inline-flex items-baseline gap-1.5"><span className="text-[26px] font-semibold leading-8 tabular-nums">{n}</span><span className="text-[13px] text-white/85">{w}</span></span>

/** Name (and colour) of a list or sheet, new or existing. */
function ListBox({ at, next, onClose, onDone }: { at: MyList | 'Sales' | 'Tracker'; next: number; onClose: () => void; onDone: (id?: string) => Promise<void> }) {
  const old = typeof at === 'string' ? null : at, section = old?.section ?? (at as 'Sales' | 'Tracker'), what = section === 'Sales' ? 'list' : 'sheet'
  const [name, setName] = useState(old?.name ?? ''), [colour, setColour] = useState(old?.colour ?? next % 6), [bad, setBad] = useState('')
  const save = async () => {
    if (!name.trim()) { setBad(`Give the ${what} a name.`); return }
    if (old) { const e = await saveList(old.id, { name: name.trim(), colour }); if (e) { setBad(e); return } await onDone(); return }
    const r = await addList(section, name, colour, next + 1)
    if (r.error) { setBad(r.error); return }
    await onDone(r.list?.id)
  }
  return (
    <Modal open onClose={onClose} title={old ? `Rename ${what}` : `New ${what}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>{old ? 'Save' : 'Create'}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <label className="block text-fs-table font-medium text-text">Name<TextInput autoFocus maxLength={80} value={name} onChange={(e) => { setName(e.target.value); setBad('') }} placeholder={section === 'Sales' ? 'Marble customers' : 'Sheet name'} className="mt-1.5" /></label>
        {bad && <p role="alert" className="mt-1.5 text-fs-table text-danger">{bad}</p>}
        {section === 'Sales' && <fieldset className="mt-4"><legend className="mb-1.5 text-fs-table font-medium text-text">Colour</legend><div className="flex gap-2.5">{[0, 1, 2, 3, 4, 5].map((c) => <button key={c} type="button" aria-label={`Colour ${c + 1}`} aria-pressed={colour === c} onClick={() => setColour(c)} className={`mls-c${c} mls-dot h-8 w-8 rounded-full ${colour === c ? 'ring-2 ring-text ring-offset-2' : ''}`} />)}</div></fieldset>}
      </form>
    </Modal>
  )
}
