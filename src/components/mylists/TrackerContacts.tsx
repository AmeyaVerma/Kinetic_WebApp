import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Mail, MapPin, Pencil, Phone, Plus, Search, X } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { DeleteButton } from '../ui/DeleteButton'
import { Select, TextInput } from '../ui/Field'
import { Skeleton } from '../ui/Skeleton'
import { MasterExcelButton } from '../masters/MasterExcelButton'
import { useFresh } from './useFresh'
import { addRow, dropRow, loadRows, saveCell, type MyList, type Shared } from '../../lib/myLists'
import { directory, heir, mails, phones, portName, rolesOf, unnamed, type Company, type Contact, type DirSheet, type Role } from '../../lib/trackerDirectory'

const letters = (s: string) => (unnamed(s) ? '?' : s.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase())
const FIELDS: [Role, string][] = [['person', 'Name'], ['phone', 'Phone no.'], ['email', 'Mail'], ['office', 'Office at'], ['ports', 'Ports they handle'], ['note', 'Notes']]
const titled = (c: string) => (portName(c) ? `${c} · ${portName(c)}` : c)
const Chip = ({ code, on }: { code: string; on?: boolean }) => <span title={portName(code) || undefined} className={`mls-lane rounded-md px-2 py-0.5 text-[12px] ${on ? 'font-bold ring-1 ring-accent' : ''}`}>{code}</span>
const count = (rows: Company[], k: 'offices' | 'handles') => { const n = new Map<string, number>(); for (const c of rows) for (const x of c[k]) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) }

/** Every line, operator and agent of the tracker's sheets: who to call, where they sit, which ports they handle. It reads and writes the sheets themselves. */
export function TrackerContacts({ lists, shared, picked, pick, openSheet }: { lists: MyList[]; shared: Shared[]; picked: string; pick: (key: string) => void; openSheet: (id: string) => void }) {
  const [sheets, setSheets] = useState<DirSheet[] | null>(null), [err, setErr] = useState(''), [q, setQ] = useState(''), [office, setOffice] = useState(''), [port, setPort] = useState(''), [from, setFrom] = useState('')
  const ticket = useRef(0), ids = lists.map((l) => `${l.id}:${l.name}:${(l.columns ?? []).join('|')}`).join('¦')
  const read = useCallback(async () => {
    const t = ++ticket.current, got = await Promise.all(lists.map((l) => loadRows(l.id)))
    if (t !== ticket.current) return
    const bad = got.find((g) => g.error)?.error?.message ?? ''
    setErr(bad); if (!bad) setSheets(lists.map((l, i) => ({ id: l.id, name: l.name, columns: l.columns ?? [], rows: got[i].data })))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids])
  useEffect(() => { const t = ticket; void read(); return () => { t.current++ } }, [read])
  useFresh(!!shared.length, () => void read())
  const all = useMemo(() => directory(sheets ?? []), [sheets])
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return all.filter((c) => {
      if ((office && !c.offices.includes(office)) || (port && !c.handles.includes(port)) || (from && !c.sheets.includes(from))) return false
      const text = [c.name, ...c.contacts.flatMap((p) => [p.person, p.phone, p.phone.replace(/\D/g, ''), p.email, p.office, p.ports, p.note]), ...[...c.offices, ...c.handles].flatMap((x) => [x, portName(x)])].join(' ').toLowerCase()
      return words.every((w) => text.includes(w))
    })
  }, [all, q, office, port, from])
  const one = all.find((c) => c.key === picked), adding = picked === 'new', side = adding || !!one, filtered = !!(q || office || port || from)
  const books = (sheets ?? []).filter((s) => rolesOf(s.columns))
  const line = (c: Company, k: keyof Contact) => c.contacts.map((p) => p[k]).join('\n')
  if (err && !sheets) return <Card className="p-5"><p role="alert" className="text-fs-body text-danger">The contacts could not be read: {err}</p><Button size="sm" variant="secondary" className="mt-3" onClick={() => void read()}>Try again</Button></Card>
  if (!sheets) return <Card className="space-y-2 p-5"><Skeleton className="h-6 w-1/3" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></Card>
  return (
    <div className={`mls-c0 grid min-w-0 items-start gap-4 ${side ? 'xl:grid-cols-[minmax(0,1fr)_minmax(340px,410px)]' : ''}`} data-testid="tracker-contacts">
      <Card className={`min-w-0 overflow-hidden ${side ? 'max-xl:hidden' : ''}`}>
        <div className="flex flex-wrap items-center gap-2 px-5 pb-3 pt-4">
          <h2 className="mr-1 text-[16px] font-semibold text-text">Contacts and ports</h2><span className="text-fs-table text-text-muted">{all.length} lines and agents, {all.reduce((n, c) => n + c.contacts.length, 0)} contacts</span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <MasterExcelButton title="Contacts and ports" label="Excel" headers={['Line or agent', 'Contact', 'Phone', 'Mail', 'Office at', 'Ports they handle', 'Rates', 'Notes', 'Sheets']} rows={() => rows.map((c) => [c.name, line(c, 'person'), line(c, 'phone'), line(c, 'email'), line(c, 'office'), c.handles.map((h) => titled(h)).join(', '), c.lanes.map((l) => `${l.from} to ${l.to}${l.rates.length ? `: ${l.rates.map((r) => `${r.size} ${r.rate}`).join(', ')}` : ''}`).join('\n'), line(c, 'note'), c.sheets.join(', ')])} />
            <Button size="sm" onClick={() => pick('new')}><Plus size={15} aria-hidden="true" /> Add line or agent</Button>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
          <span className="relative min-w-[200px] flex-1"><Search size={15} className="pointer-events-none absolute left-3 top-1/2 z-[1] -translate-y-1/2 text-text-muted" aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a line, agent or contact" placeholder="Line, person, port, phone, mail" className="w-full rounded-btn border border-line bg-surface py-2 pl-9 pr-3 text-fs-body text-text" /></span>
          <Select aria-label="Handles port" value={port} onChange={(e) => setPort(e.target.value)} className="!w-auto max-w-[210px]"><option value="">Handles: any port</option>{count(all, 'handles').map(([c, n]) => <option key={c} value={c}>{titled(c)} ({n})</option>)}</Select>
          <Select aria-label="Office at" value={office} onChange={(e) => setOffice(e.target.value)} className="!w-auto max-w-[210px]"><option value="">Office: anywhere</option>{count(all, 'offices').map(([c, n]) => <option key={c} value={c}>{titled(c)} ({n})</option>)}</Select>
          <Select aria-label="From sheet" value={from} onChange={(e) => setFrom(e.target.value)} className="!w-auto max-w-[190px]"><option value="">All sheets</option>{[...new Set(all.flatMap((c) => c.sheets))].map((s) => <option key={s} value={s}>{s}</option>)}</Select>
          {filtered && <button type="button" className="min-h-8 text-fs-table font-medium text-accent hover:underline" onClick={() => { setQ(''); setOffice(''); setPort(''); setFrom('') }}>Clear</button>}
        </div>
        {err && <p role="alert" className="px-5 pb-3 text-fs-table text-danger">Could not be read again: {err}</p>}
        <ul className="max-h-[70vh] divide-y divide-row-line overflow-y-auto border-t border-border">
          {rows.map((c) => (
            <li key={c.key}><button type="button" aria-current={c.key === picked} onClick={() => pick(c.key === picked ? '' : c.key)} data-testid="company-row" className="mls-row flex w-full items-start gap-3.5 px-5 py-3 text-left hover:bg-surface-head">
              <span className="mls-badge flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold" aria-hidden="true">{letters(c.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2.5"><span className="break-words text-[14px] font-semibold text-text">{c.name || 'Name not given'}</span><span className="text-fs-table text-text-muted">{c.contacts[0]?.person || (c.contacts.length ? 'No person named' : 'No contact yet')}{c.contacts.length > 1 && ` +${c.contacts.length - 1} more`}</span></span>
                {!!c.handles.length && <span className="mt-1.5 flex flex-wrap items-center gap-1.5"><span className="text-[12px] text-text-muted">Handles</span>{c.handles.slice(0, side ? 5 : 9).map((h) => <Chip key={h} code={h} on={h === port} />)}{c.handles.length > (side ? 5 : 9) && <span className="text-[12px] text-text-muted">+{c.handles.length - (side ? 5 : 9)}</span>}</span>}
              </span>
              <span className="flex max-w-[38%] shrink-0 flex-wrap items-center justify-end gap-1.5 text-fs-table text-text-muted">{!!c.offices.length && <MapPin size={13} aria-hidden="true" />}{c.offices.map((o) => <span key={o} title={portName(o) || undefined} className={`font-semibold text-text ${o === office ? 'underline' : ''}`}>{o}</span>)}{!c.offices.length && 'Office not given'}</span>
            </button></li>))}
          {!rows.length && <li className="px-5 py-8 text-center text-fs-body text-text-muted">Nobody matches.</li>}
        </ul>
      </Card>
      {side && <Side key={picked} one={one} books={books} reload={read} close={() => pick('')} pick={pick} openSheet={openSheet} lists={lists} />}
    </div>
  )
}

function Side({ one, books, reload, close, pick, openSheet, lists }: { one?: Company; books: DirSheet[]; reload: () => Promise<void>; close: () => void; pick: (key: string) => void; openSheet: (id: string) => void; lists: MyList[] }) {
  const [edit, setEdit] = useState<string>(one ? '' : 'new'), [name, setName] = useState<string | null>(null), [bad, setBad] = useState('')
  const sheetOf = (c: Contact) => books.find((b) => b.id === c.sheet)
  const gone = async (c: Contact) => {
    const s = sheetOf(c), h = s && heir(s, c.row)
    if (h) { const e = await saveCell(h.row, h.col, h.name); if (e) return e } // the contacts under it keep their company
    const e = await dropRow(c.row)
    if (!e) await reload()
    return e
  }
  const rename = async () => {
    if (!one || name === null) return
    const to = name.trim()
    if (unnamed(to)) { setBad('Type the name.'); return }
    const mine = new Set(one.contacts.map((c) => c.row)); let wrote = false
    for (const s of books) { const col = rolesOf(s.columns)!.company!; for (const r of s.rows) if (mine.has(r.id) && (r.cells[col] ?? '').trim() && r.cells[col] !== to) { const e = await saveCell(r.id, col, to); if (e) { setBad(e); await reload(); return } wrote = true } }
    const first = one.contacts[0], s = first && sheetOf(first)
    if (!wrote && s && !one.name) { const e = await saveCell(first.row, rolesOf(s.columns)!.company!, to); if (e) { setBad(e); return } }
    setName(null); close(); await reload()
  }
  const places = one ? [...new Set(one.contacts.map((c) => c.at))].sort((a, b) => Number(!a) - Number(!b)) : []
  return (
    <Card className="min-w-0 overflow-hidden xl:sticky xl:top-4" data-testid="company-card">
      <div className="flex items-start gap-2 px-5 pb-3 pt-4">
        <button type="button" onClick={close} className="-ml-1.5 inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head xl:hidden" aria-label="Back to the list"><ArrowLeft size={17} aria-hidden="true" /></button>
        <div className="min-w-0 flex-1">
          {name !== null ? <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void rename() }}><label className="min-w-0 flex-1 text-fs-table font-medium text-text">Name<TextInput autoFocus maxLength={160} value={name} onChange={(e) => { setName(e.target.value); setBad('') }} className="mt-1" /></label><Button size="sm" onClick={rename}>Save</Button><Button size="sm" variant="ghost" type="button" onClick={() => setName(null)}>Cancel</Button></form>
            : <h2 className="break-words text-[17px] font-semibold text-text">{one ? one.name || 'Name not given' : 'New line or agent'}{!!one?.contacts.length && <button type="button" onClick={() => setName(one.name)} aria-label="Change the name" title="Change the name" className="ml-1 inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn align-middle text-text-muted hover:bg-surface-head hover:text-text"><Pencil size={14} aria-hidden="true" /></button>}</h2>}
          {one && <p className="text-fs-table text-text-muted">In {one.sheets.map((s, i) => { const l = lists.find((x) => x.name === s); return <span key={s}>{i > 0 && ', '}<button type="button" className="font-medium text-accent hover:underline" onClick={() => l && openSheet(l.id)}>{s}</button></span> })}</p>}
        </div>
        <button type="button" onClick={close} aria-label="Close" className="inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head max-xl:hidden"><X size={17} aria-hidden="true" /></button>
      </div>
      {bad && <p role="alert" className="px-5 pb-2 text-fs-table text-danger">{bad}</p>}
      <div className="max-h-[72vh] space-y-4 overflow-y-auto px-5 pb-5">
        {!!one?.handles.length && <div data-testid="handles"><p className="mb-1 text-fs-caption font-medium text-text-muted">Ports they handle</p><div className="flex flex-wrap gap-1.5">{one.handles.map((h) => <span key={h} className="mls-lane rounded-md px-2 py-0.5 text-[13px]">{titled(h)}</span>)}</div></div>}
        {one && places.map((at) => (
          <div key={at || 'none'} data-testid="office">
            <p className="mb-1.5 flex items-center gap-1.5 text-fs-table font-semibold text-text"><MapPin size={14} className="mls-ink" aria-hidden="true" />{at ? `Office at ${titled(at)}` : 'Office not given'}</p>
            <ul className="divide-y divide-row-line rounded-btn border border-border">{one.contacts.filter((c) => c.at === at).map((c) => (
              <li key={c.row} className="px-3.5 py-2.5" data-testid="contact">
                {edit === c.row && sheetOf(c) ? <Form sheet={sheetOf(c)!} at={c} company={one.name} cancel={() => setEdit('')} done={async () => { setEdit(''); await reload() }} /> : <>
                  <p className="flex items-start gap-2 text-fs-body"><span className="min-w-0 flex-1 break-words font-semibold text-text">{c.person || 'No name'}{c.office && c.office.toUpperCase() !== at && <span className="ml-2 font-normal text-text-muted">{c.office}</span>}</span>
                    <button type="button" onClick={() => setEdit(c.row)} aria-label={`Edit ${c.person || 'this contact'}`} title="Edit" className="-my-1 inline-flex min-h-8 min-w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head hover:text-text"><Pencil size={14} aria-hidden="true" /></button><DeleteButton what={c.person || 'this contact'} onConfirm={() => gone(c)} /></p>
                  {(c.phone || c.email) && <p className="flex flex-wrap gap-x-4 gap-y-1 text-fs-body">
                    {phones(c.phone).map((t) => <a key={t} href={`tel:${t.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-7 items-center gap-1.5 font-medium text-text hover:underline"><Phone size={13} className="mls-ink" aria-hidden="true" />{t}</a>)}
                    {(mails(c.email).length ? mails(c.email) : c.email ? [c.email] : []).map((m) => m.includes('@') ? <a key={m} href={`mailto:${m}`} className="inline-flex min-h-7 min-w-0 items-center gap-1.5 font-medium text-text hover:underline"><Mail size={13} className="mls-ink shrink-0" aria-hidden="true" /><span className="break-all">{m}</span></a> : <span key={m} className="break-words text-text">{m}</span>)}
                  </p>}
                  {(c.ports || c.note) && <p className="mt-1 whitespace-pre-wrap break-words text-fs-table text-text-muted">{[c.ports && `Handles: ${c.ports}`, c.note].filter(Boolean).join('\n')}</p>}
                </>}
              </li>))}</ul>
          </div>))}
        {one && !one.contacts.length && <p className="text-fs-body text-text-muted">No contact yet. The name comes from the rates.</p>}
        {one && edit !== 'new' && <Button size="sm" variant="secondary" onClick={() => setEdit('new')}><Plus size={14} aria-hidden="true" /> Add a contact</Button>}
        {edit === 'new' && <div className="rounded-btn border border-border p-3.5"><Adder books={books} company={one?.name} first={one?.contacts[0]?.sheet} cancel={() => (one ? setEdit('') : close())} done={async () => { setEdit(''); await reload(); if (!one) pick('') }} /></div>}
        {!!one?.lanes.length && <div data-testid="rates"><p className="mb-1.5 text-fs-caption font-medium text-text-muted">Rates in the tracker</p>
          <table className="w-full text-fs-table"><tbody className="divide-y divide-row-line">{one.lanes.map((l, i) => <tr key={i}><td className="py-1.5 pr-3 font-semibold text-text" title={`${portName(l.from) || l.from} to ${portName(l.to) || l.to}`}>{l.from} to {l.to}</td><td className="py-1.5 text-right tabular-nums text-text">{l.rates.length ? l.rates.map((r) => <span key={r.size} className="ml-3 inline-block"><span className="text-text-muted">{r.size}</span> {r.rate}</span>) : <span className="text-text-muted">No rate</span>}</td></tr>)}</tbody></table></div>}
      </div>
    </Card>
  )
}

/** A new contact: on the sheet of the company, or on the one chosen here. */
function Adder({ books, company, first, cancel, done }: { books: DirSheet[]; company?: string; first?: string; cancel: () => void; done: () => Promise<void> }) {
  const [on, setOn] = useState(first ?? books[0]?.id ?? ''), sheet = books.find((b) => b.id === on)
  if (!sheet) return null
  return <>{books.length > 1 && !first && <label className="mb-3 block text-fs-table font-medium text-text">Keep it on the sheet<Select value={on} onChange={(e) => setOn(e.target.value)} className="mt-1">{books.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></label>}<Form key={on} sheet={sheet} company={company ?? ''} ask={!company} cancel={cancel} done={done} /></>
}

function Form({ sheet, at, company, ask, cancel, done }: { sheet: DirSheet; at?: Contact; company: string; /** a new company: its name is asked too */ ask?: boolean; cancel: () => void; done: () => Promise<void> }) {
  const roles = rolesOf(sheet.columns)!, fields = FIELDS.filter(([k]) => roles[k] !== undefined), old = (k: Role) => (at ? String(at[k as keyof Contact] ?? '') : '')
  const [v, setV] = useState<Partial<Record<Role, string>>>(() => Object.fromEntries(fields.map(([k]) => [k, old(k)]))), [name, setName] = useState(company), [bad, setBad] = useState(''), busy = useRef(false)
  // the button and Enter both come here: one at a time, so a contact is never added twice
  const save = async () => { if (busy.current) return; busy.current = true; try { await write() } finally { busy.current = false } }
  const write = async () => {
    if (!at && !name.trim()) { setBad('Type the name of the line or agent.'); return }
    if (!fields.some(([k]) => v[k]?.trim())) { setBad('Type at least one detail.'); return }
    if (at) { for (const [k] of fields) if ((v[k] ?? '').trim() !== old(k)) { const e = await saveCell(at.row, roles[k]!, (v[k] ?? '').trim()); if (e) { setBad(e); return } } }
    else {
      const cells = sheet.columns.map(() => ''); cells[roles.company!] = name.trim(); for (const [k] of fields) cells[roles[k]!] = (v[k] ?? '').trim()
      const r = await addRow(sheet.id, Math.max(0, ...sheet.rows.map((x) => x.pos)) + 1, cells)
      if (r.error) { setBad(r.error); return }
    }
    await done()
  }
  const label = 'block text-fs-table font-medium text-text'
  return (
    <form className="grid gap-3 sm:grid-cols-2" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void save() }} data-testid="contact-form">
      {ask && <label className={`${label} sm:col-span-2`}>Line or agent<TextInput autoFocus maxLength={160} value={name} onChange={(e) => { setName(e.target.value); setBad('') }} className="mt-1" /></label>}
      {fields.map(([k, w]) => <label key={k} className={`${label} ${k === 'email' || k === 'ports' || k === 'note' ? 'sm:col-span-2' : ''}`}>{k === 'office' && /country/i.test(sheet.columns[roles.office!]) ? 'Country' : w}<TextInput maxLength={k === 'ports' || k === 'note' ? 400 : 200} value={v[k] ?? ''} placeholder={k === 'office' ? 'NSA, MUN, BND' : k === 'ports' ? 'JEA, SOH, Far East' : undefined} onChange={(e) => { setV((x) => ({ ...x, [k]: e.target.value })); setBad('') }} className="mt-1" /></label>)}
      {bad && <p role="alert" className="text-fs-table text-danger sm:col-span-2">{bad}</p>}
      <div className="flex gap-2 sm:col-span-2"><Button size="sm" onClick={save}>Save</Button><Button size="sm" variant="ghost" type="button" onClick={cancel}>Cancel</Button></div>
    </form>
  )
}
