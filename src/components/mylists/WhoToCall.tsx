import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Mail, MessageSquare, Phone, PhoneCall, UserPlus } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { DateBox } from '../ui/DateInput'
import { toastOk } from '../ui/Toast'
import { fmtDay } from '../ui/format'
import { addCustomer, addList, addRemark, setNextCall, today, type Customer, type Kind, type MyList, type Theirs } from '../../lib/myLists'
import { between, plus, type Rhythm, type Turn, type Why } from '../../lib/whoToCall'
import { useBackState } from '../../lib/backState'

export type Who = Turn<Customer>
const WORD: Record<Why, string> = { call: 'Planned call', quiet: 'Gone quiet', due: 'Due to book', once: 'Not back yet' }
const TONE: Record<Why, string> = { call: 'mls-c0', quiet: 'mls-c1', due: 'mls-c4', once: 'mls-c2' }
/** The list that customers from the bookings go to when they are not in any Sales list yet. */
const OURS = 'Our customers'
const FIRST = 5
const letters = (s: string) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
const days = (n: number) => (n === 1 ? '1 day' : n < 60 ? `${n} days` : `${Math.round(n / 30)} months`)
const contact = (w: Who) => ({ name: w.customer?.people[0]?.name || w.shipper?.person || '', phone: w.customer?.people.find((p) => p.phone)?.phone || w.shipper?.phone || '', email: w.customer?.people.find((p) => p.email)?.email || w.shipper?.email || '' })

function reason(w: Who) {
  const r = w.r, plan = w.why === 'call' && w.customer?.next_call ? (w.customer.next_call === today() ? 'You planned this call for today.' : `You planned this call for ${fmtDay(w.customer.next_call)}.`) : ''
  if (!r) return plan
  const last = r.since <= 0 ? `Next sailing ${fmtDay(r.last)}.` : `Last sailed ${fmtDay(r.last)}, ${days(r.since)} ago.`
  const often = r.usual ? `Usually ships every ${days(r.usual)}.` : r.sailings.length === 1 ? 'Shipped once.' : 'Shipped twice.'
  return [plan, often, last].filter(Boolean).join(' ')
}

/** Six months of sailings as dots, a ring where the next one was expected, and today at the right edge. */
function Strip({ r, label }: { r: Rhythm; label: string }) {
  const now = today(), from = plus(now, -180), x = (d: string) => 4 + (Math.min(180, Math.max(0, between(from, d))) / 180) * 152
  const seen = r.sailings.filter((d) => d >= from && d <= now), next = r.usual && r.since > 0 ? plus(r.last, r.usual) : null
  return (
    <svg viewBox="0 0 160 20" width="220" preserveAspectRatio="xMinYMid meet" height="27" role="img" aria-label={label} className="shrink-0" data-testid="rhythm">
      <line x1="4" x2="156" y1="10" y2="10" stroke="var(--border)" strokeWidth="2" strokeLinecap="round" />
      {!!seen.length && r.since > 0 && <line x1={x(r.last)} x2="156" y1="10" y2="10" stroke="var(--ml)" strokeWidth="2" strokeDasharray="1 5" strokeLinecap="round" />}
      {seen.map((d) => <circle key={d} cx={x(d)} cy="10" r="4" fill="var(--ml-ink, var(--ml))"><title>{fmtDay(d)}</title></circle>)}
      {next && next >= from && next <= now && <circle cx={x(next)} cy="10" r="4" fill="var(--surface)" stroke="var(--ml-ink, var(--ml))" strokeWidth="1.75"><title>Expected about {fmtDay(next)}</title></circle>}
      <line x1="156" x2="156" y1="4" y2="16" stroke="var(--text-muted)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

/** "Who to call today": customers later than their own booking rhythm, and the calls the person planned. */
export function WhoToCall({ who, sales, theirs, open, reload }: { who: Who[]; sales: MyList[]; theirs: Theirs; open: (list: string, customer: string) => void; reload: () => Promise<void> }) {
  const [all, setAll] = useBackState('who-to-call.all', false), [only, setOnly] = useBackState<Why | ''>('who-to-call.only', ''), [at, setAt] = useState<Who | null>(null)
  const tabs = (['call', 'quiet', 'due', 'once'] as const).map((k) => [k, who.filter((w) => w.why === k).length] as const).filter(([, n]) => n)
  const rows = useMemo(() => who.filter((w) => !only || w.why === only), [who, only]), shown = all ? rows : rows.slice(0, FIRST)
  return (
    <Card className="mb-4 overflow-hidden" data-testid="who-to-call">
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3 pt-4">
        <PhoneCall size={17} className="text-accent" aria-hidden="true" /><h2 className="mr-auto text-[16px] font-semibold text-text">Who to call today</h2>
        {tabs.length > 1 && <span className="flex flex-wrap gap-2 max-sm:basis-full">{tabs.map(([k, n]) => <button key={k} type="button" aria-pressed={only === k} onClick={() => { setOnly(only === k ? '' : k); setAll(false) }} className={`min-h-8 rounded-full border px-3 text-fs-table font-medium ${only === k ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:border-accent'}`}>{WORD[k]} {n}</button>)}</span>}
      </div>
      <ul className="divide-y divide-row-line border-t border-border">
        {shown.map((w) => {
          const c = contact(w), said = w.customer?.last_remark || (w.customer && theirs[w.customer.id]?.[0]?.body) || '', lanes = w.shipper?.lanes.length ? w.shipper.lanes : (w.customer?.lanes ?? [])
          const title = <span className="break-words text-[14px] font-semibold text-text">{w.name}</span>
          return (
            <li key={w.key} className={`${TONE[w.why]} flex flex-wrap items-start gap-x-3.5 gap-y-2 px-5 py-3.5`} data-testid="call-row">
              <span className="mls-badge flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold" aria-hidden="true">{letters(w.name)}</span>
              <div className="min-w-0 flex-1 basis-[260px]">
                <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {w.customer ? <button type="button" onClick={() => open(w.customer!.list_id, w.customer!.id)} className="text-left hover:underline">{title}</button> : w.shipper?.party_id ? <Link to={`/customers/${w.shipper.party_id}`} className="hover:underline">{title}</Link> : title}
                  <span className="mls-badge rounded-full px-2 py-0.5 text-[12px] font-semibold">{WORD[w.why]}</span>
                </p>
                <p className="mt-1 text-fs-table text-text">{reason(w)}</p>
                {!!lanes.length && <p className="mt-1.5 flex flex-wrap gap-1.5">{lanes.slice(0, 3).map((l) => <span key={l} className="mls-lane rounded-md px-2 py-0.5 text-[12px]">{l.replace(/\bIcd\b/g, 'ICD')}</span>)}</p>}
                {said && <p className="mt-1.5 line-clamp-2 break-words text-fs-table text-text-muted">Last remark: {said}</p>}
              </div>
              <div className="flex min-w-0 flex-col gap-1 max-sm:basis-full max-sm:pl-[54px] sm:w-[230px]">
                {w.r && <Strip r={w.r} label={`Sailings in the last six months. ${reason(w)}`} />}
                {c.name && <span className="break-words text-fs-table font-medium text-text">{c.name}</span>}
                {c.phone && <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-7 items-center gap-1.5 text-fs-table font-medium text-text hover:underline"><Phone size={13} className="mls-ink shrink-0" aria-hidden="true" />{c.phone}</a>}
                {!c.phone && c.email && <a href={`mailto:${c.email}`} className="inline-flex min-h-7 min-w-0 items-center gap-1.5 text-fs-table font-medium text-text hover:underline"><Mail size={13} className="mls-ink shrink-0" aria-hidden="true" /><span className="break-all">{c.email}</span></a>}
                {!c.phone && !c.email && <span className="text-fs-table text-text-muted">No phone number in the ERP yet</span>}
              </div>
              <Button size="sm" variant="secondary" className="max-sm:ml-[54px]" onClick={() => setAt(w)}><Check size={14} aria-hidden="true" /> Done or later</Button>
            </li>)
        })}
        {!who.length && <li className="px-5 py-6 text-fs-body text-text-muted">Nobody to call today. Every customer is within their usual rhythm.</li>}
      </ul>
      {rows.length > FIRST && <button type="button" onClick={() => setAll(!all)} className="w-full border-t border-border px-5 py-2.5 text-center text-fs-table font-semibold text-accent hover:bg-surface-head">{all ? 'Show the first 5' : `Show all ${rows.length}`}</button>}
      {at && <Outcome w={at} sales={sales} close={() => setAt(null)} done={async () => { setAt(null); await reload() }} />}
    </Card>
  )
}

const MARK: [Kind | 'Later', string, typeof Phone][] = [['Call', 'I called', PhoneCall], ['Text', 'I texted', MessageSquare], ['Later', 'Not today', Phone]]
/** What came of it: a call or a text with a remark, or another day. A customer who is in no Sales list yet is added to one. */
function Outcome({ w, sales, close, done }: { w: Who; sales: MyList[]; close: () => void; done: () => Promise<void> }) {
  const [kind, setKind] = useState<Kind | 'Later'>('Call'), [body, setBody] = useState(''), [next, setNext] = useState(''), [list, setList] = useState(() => (sales.find((l) => l.name === OURS) ?? null)?.id ?? 'new'), [bad, setBad] = useState('')
  const added = useRef('') // a second press after a failed save does not add the customer twice
  const soon: [string, number][] = [['In a week', 7], ['In a month', 30], ['In 3 months', 90]]
  // checked before the save begins, so the button shows no tick for something that was not saved
  const press = () => {
    if (kind === 'Later' && !next) { setBad('Choose the day to call.'); return }
    if (next && next <= today()) { setBad('The next call has to be after today.'); return }
    return save()
  }
  const save = async () => {
    let id = w.customer?.id ?? added.current
    if (!id) {
      let to = list
      if (to === 'new') { const r = await addList('Sales', OURS, sales.length % 6, sales.length + 1); if (r.error || !r.list) { setBad(r.error ?? 'The list could not be made.'); return } to = r.list.id; setList(to) }
      const s = w.shipper!, r = await addCustomer({ company: w.name, people: s.person || s.phone || s.email ? [{ name: s.person ?? '', designation: '', phone: (s.phone ?? '').slice(0, 60), email: (s.email ?? '').slice(0, 200), state: '' }] : [], offices: [], details: [], lanes: s.lanes, next_call: '', last_called: '', remark: '', list_id: to })
      if (r.error || !r.id) { setBad(r.error ?? 'The customer could not be added.'); return }
      id = added.current = r.id
    }
    const e = kind === 'Later' ? ((body.trim() ? await addRemark(id, 'Note', today(), body, next) : await setNextCall(id, next))) : await addRemark(id, kind, today(), body, next || null)
    if (e) { setBad(e); return }
    toastOk(kind === 'Later' ? `${w.name}: call on ${fmtDay(next)}.` : `${w.name}: ${kind.toLowerCase()} saved.`)
    await done()
  }
  return (
    <Modal open onClose={close} title={w.name} footer={<><Button variant="secondary" onClick={close}>Cancel</Button><Button onClick={press}>Save</Button></>}>
      <div className="flex flex-wrap gap-2" role="group" aria-label="What happened">{MARK.map(([k, word, Icon]) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setBad('') }} className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-fs-table font-semibold ${kind === k ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:border-accent'}`}>{k !== 'Later' && <Icon size={14} aria-hidden="true" />}{word}</button>)}</div>
      <label className="mt-4 block text-fs-table font-medium text-text">Remark<textarea value={body} onChange={(e) => { setBody(e.target.value); setBad('') }} rows={3} maxLength={4000} placeholder={kind === 'Call' ? 'What did they say?' : ''} className="mt-1 w-full rounded-btn border border-line bg-surface px-3.5 py-2.5 text-sm text-text" /></label>
      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="text-fs-table font-medium text-text">Next call{kind !== 'Later' && ' (optional)'}<DateBox value={next} onChange={(e) => { setNext(e.target.value); setBad('') }} className="mt-1 block w-[150px] rounded-btn border border-line bg-surface px-3 py-2 text-fs-body text-text" /></label>
        {soon.map(([word, n]) => <button key={n} type="button" aria-pressed={next === plus(today(), n)} onClick={() => { setNext(plus(today(), n)); setBad('') }} className={`min-h-9 rounded-full border px-3 text-fs-table font-medium ${next === plus(today(), n) ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:border-accent'}`}>{word}</button>)}
      </div>
      {!w.customer && <label className="mt-4 flex flex-wrap items-center gap-2 text-fs-table text-text-muted"><UserPlus size={15} aria-hidden="true" />Not in your Sales lists yet. Saving adds them to
        <select value={list} onChange={(e) => setList(e.target.value)} aria-label="Sales list" className="rounded-btn border border-line bg-surface px-2 py-1.5 text-fs-table text-text">{!sales.some((l) => l.name === OURS) && <option value="new">{OURS} (new list)</option>}{sales.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
      {bad && <p role="alert" className="mt-3 text-fs-table text-danger">{bad}</p>}
    </Modal>
  )
}
