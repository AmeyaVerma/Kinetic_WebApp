import { useEffect, useState, type ReactNode } from 'react'
import { blWords, shortName } from './names'
import { privacyLink } from '../../lib/privacyPage'
import type { CompanyKind } from '../../lib/company'
import { roleCan, roleLabel, roleOptions } from '../../lib/portalRoles'
import type { DataRequest } from '../../lib/dataRequests'
import { expiryState, type PortalProfile } from '../../lib/portalProfile'
import { Loading } from '../ui/Loading'
import { PageHead, PCard, Banner, Empty, P_TH, P_TD, ROWS, BTN, BTN_MAIN, LINK, FIELD, FILE, LABEL } from './PortalShell'
import {
  loadProfile, addKycPaper, openKycPaper, invitePerson, loadEmailPrefs, setEmailPref, newThread, loadDataRequests, askDataRequest,
  loadSavedParties, saveSavedParty, deleteSavedParty, SAVED_PARTY_ROLES, REQUEST_FILE_TYPES,
  type EmailPref, type SavedParty,
} from './portalApi'

/**
 * Company profile and KYC (pack R09, Kinetic customer KC11) and agent Profile and users (KA12), one page for every portal.
 * What the company holds is read only; a change is a request to the company (1203). IEC, GSTIN and PAN arrive masked from
 * the database (1209). Agents see no bank, compliance or KYC. Saved parties are for Kinetic customers (KC11).
 */
const INPUT = `mt-1 ${FIELD}`
const KYC_KINDS = ['GST certificate', 'IEC certificate', 'PAN card', 'Company registration', 'Authority letter', 'Other']
const err = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback)
const day = (iso: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function ProfilePage({ company, tenantId, savedParties = false }: { company: CompanyKind; tenantId: string | null; savedParties?: boolean }) {
  const short = shortName(company)
  const privacy = privacyLink(company)
  const [p, setP] = useState<PortalProfile | null>(null)
  const [problem, setProblem] = useState('')
  const reload = () => void loadProfile().then((x) => { setP(x); setProblem('') }).catch((e: unknown) => setProblem(err(e, 'Could not load your profile.')))
  useEffect(reload, [])
  if (problem && !p) return <><PageHead title="Company profile" /><Banner tone="bad">{problem}</Banner></>
  if (!p) return <Loading />
  const agent = p.kind === 'agent'
  return (
    <>
      <PageHead title={agent ? 'Profile and users' : 'Company profile'}
        note={agent ? `Your office as ${short} holds it, who can sign in, and your email settings.` : `What ${short} holds about your company, your KYC papers, who can sign in, and your email settings.`} />
      {problem && <Banner tone="bad">{problem}</Banner>}
      <div className="grid gap-4 lg:grid-cols-2">
        <CompanyCard company={company} p={p} short={short} tenantId={tenantId} />
        {!agent && <KycCard p={p} short={short} onChanged={reload} />}
        {!agent && savedParties && <SavedPartiesCard canEdit={roleCan(p.role, 'operations')} />}
        <PeopleCard p={p} company={company} short={short} tenantId={tenantId} onChanged={reload} />
        <EmailCard company={company} short={short} />
        {privacy && <DataCard short={short} />}
      </div>
      {privacy && <p className="mt-4 text-[13px]"><a href={privacy} target="_blank" rel="noopener" className={LINK}>Privacy: how {short} keeps your details</a></p>}
    </>
  )
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-2 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-text-muted">{k}</dt>
          <dd className="min-w-0 break-words">{v == null || v === '' ? '—' : v}</dd>
        </div>
      ))}
    </dl>
  )
}

function CompanyCard({ company, p, short, tenantId }: { company: CompanyKind; p: PortalProfile; short: string; tenantId: string | null }) {
  const c = p.company
  const text = (k: string) => (typeof c[k] === 'string' || typeof c[k] === 'number' ? String(c[k]) : null)
  const [asking, setAsking] = useState(false)
  const [what, setWhat] = useState('')
  const [body, setBody] = useState('')
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({})
  const canAsk = roleCan(p.role, 'requests') && !!tenantId
  const agent = p.kind === 'agent'
  const fields = agent ? ['Office name', 'Ports', 'Contact person', 'Phone', 'Email'] : ['Legal name', 'Address', 'IEC', 'GSTIN', 'PAN', 'Email', 'Phone']
  const credit = [text('paymentTerms'), text('creditDays') ? `${text('creditDays')} days` : null,
    text('creditLimit') ? `limit ${text('creditCurrency') ?? ''} ${Number(text('creditLimit')).toLocaleString('en-IN')}`.replace('  ', ' ') : null].filter(Boolean).join(', ')
  const rows: [string, ReactNode][] = agent
    ? [['Office', text('name')], ['Code', text('code')], ['Country', text('country')],
       ['Ports', Array.isArray(c.ports) ? c.ports.join(', ') : null], ['Contact', text('contact')], ['Phone', text('phone')], ['Email', text('email')]]
    : [['Legal name', text('legalName')], ['Address', text('address')], ['IEC', text('iec')], ['GSTIN', text('gstin')], ['PAN', text('pan')],
       ['Email', text('email')], ['Phone', text('phone')], ['Credit terms', credit || null], ...(company === 'kinetic' ? [] : [['Sales contact', text('salesContact')] as [string, ReactNode]])]
  const send = async () => {
    if (!tenantId) return
    setState({ busy: true })
    try {
      await newThread(tenantId, '', `Change to ${agent ? 'office' : 'company'} details: ${what}`, body)
      setState({ done: `Sent. ${short} will reply in Requests.` }); setAsking(false); setWhat(''); setBody('')
    } catch (e) { setState({ error: err(e, 'Could not send the request.') }) }
  }
  return (
    <PCard title={agent ? 'Office details' : 'Company and KYC'}
      actions={canAsk && !asking ? <button type="button" onClick={() => setAsking(true)} className={LINK}>Request a change</button> : undefined}>
      <Facts rows={rows} />
      <p className="mt-3 text-[13px] text-text-muted">
        {agent ? `${short} sets these details.` : 'IEC, GSTIN and PAN are shown in part and cannot be changed here.'} To change anything, send a request.
      </p>
      {asking && (
        <div className="mt-3 space-y-2 rounded-btn border border-border p-3">
          <label className={LABEL}>What should change
            <select className={INPUT} value={what} onChange={(e) => setWhat(e.target.value)}>
              <option value="">Pick one</option>
              {fields.map((f) => <option key={f}>{f}</option>)}
            </select>
          </label>
          <label className={LABEL}>The new details
            <textarea className={INPUT} rows={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" disabled={state.busy || !what || body.trim().length < 3} onClick={() => void send()}
              className={BTN_MAIN}>{state.busy ? 'Sending…' : 'Send request'}</button>
            <button type="button" onClick={() => setAsking(false)} className={BTN}>Cancel</button>
          </div>
        </div>
      )}
      {state.done && <p className="mt-2 text-[13px] text-success">{state.done}</p>}
      {state.error && <p className="mt-2 text-[13px] text-danger">{state.error}</p>}
    </PCard>
  )
}

function KycCard({ p, short, onChanged }: { p: PortalProfile; short: string; onChanged: () => void }) {
  const canAdd = roleCan(p.role, 'accounts') && !!p.partyId
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [kind, setKind] = useState('')
  const [expires, setExpires] = useState('')
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: string }>({})
  const upload = async () => {
    if (!file || !p.partyId) return
    setState({ busy: true })
    try {
      await addKycPaper(p.partyId, file, name.trim() || kind || file.name, kind, expires)
      setState({ done: `Sent to ${short} to check.` }); setFile(null); setName(''); setKind(''); setExpires(''); onChanged()
    } catch (e) { setState({ error: err(e, 'Could not add the paper.') }) }
  }
  const tone = (d: PortalProfile['documents'][number]) => {
    const x = expiryState(d.expiresOn)
    return x === 'expired' ? { label: 'Expired', c: 'text-danger' } : x === 'soon' ? { label: 'Expires soon', c: 'text-warning' } : null
  }
  return (
    <PCard title="KYC papers" pad={false}>
      {p.documents.length === 0 ? <Empty>No KYC papers yet.</Empty> : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr><th className={P_TH}>Paper</th><th className={P_TH}>Valid until</th><th className={P_TH}>Status</th></tr></thead>
            <tbody className={ROWS}>
              {p.documents.map((d) => {
                const t = tone(d)
                return (
                  <tr key={d.id}>
                    <td className={P_TD}>
                      {d.path ? <button type="button" className="text-left font-medium underline" onClick={() => void openKycPaper(d.path as string)}>{d.name}</button> : <span className="font-medium">{d.name}</span>}
                      {d.kind && <span className="block text-fs-caption text-text-muted">{d.kind}</span>}
                    </td>
                    <td className={P_TD}>{day(d.expiresOn)}{t && <span className={`ml-1 text-fs-caption font-semibold ${t.c}`}>{t.label}</span>}</td>
                    <td className={P_TD}>
                      {d.status === 'Waiting' ? `With ${short}` : d.status ?? 'On file'}
                      {d.status === 'Rejected' && d.note && <span className="block text-fs-caption text-danger">{d.note}</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {canAdd ? (
        <div className="space-y-2 border-t border-row-line p-5">
          <p className="text-[13px] font-semibold">Add a paper</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className={LABEL}>Kind
              <select className={INPUT} value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Pick one</option>
                {KYC_KINDS.map((k) => <option key={k}>{k}</option>)}
              </select>
            </label>
            <label className={LABEL}>Valid until (if it has a date)
              <input type="date" className={INPUT} value={expires} onChange={(e) => setExpires(e.target.value)} />
            </label>
            <label className={`${LABEL} sm:col-span-2`}>Name (optional)
              <input className={INPUT} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={kind || 'For example GST certificate 2026'} />
            </label>
            <label className={`${LABEL} sm:col-span-2`}>File (PDF, photo, Word or Excel, up to 10 MB)
              <input type="file" accept={REQUEST_FILE_TYPES.join(',')} className={FILE} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </div>
          <button type="button" disabled={!file || !kind || state.busy} onClick={() => void upload()}
            className={BTN_MAIN}>{state.busy ? 'Uploading…' : 'Upload'}</button>
          {state.done && <p className="text-[13px] text-success">{state.done}</p>}
          {state.error && <p className="text-[13px] text-danger">{state.error}</p>}
        </div>
      ) : <p className="border-t border-row-line px-5 py-3 text-[13px] text-text-muted">Your company Admin or Accounts can add papers.</p>}
    </PCard>
  )
}

const BLANK: Omit<SavedParty, 'id'> & { id: string | null } = { id: null, role: 'Shipper', name: '', address: '', contact: '', email: '', phone: '', taxId: '' }

function SavedPartiesCard({ canEdit }: { canEdit: boolean }) {
  const [list, setList] = useState<SavedParty[] | null>(null)
  const [form, setForm] = useState<typeof BLANK | null>(null)
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})
  const reload = () => void loadSavedParties().then(setList).catch((e: unknown) => { setList([]); setState({ error: err(e, 'Could not load saved parties.') }) })
  useEffect(reload, [])
  const save = async () => {
    if (!form) return
    setState({ busy: true })
    try { await saveSavedParty(form); setForm(null); setState({}); reload() } catch (e) { setState({ error: err(e, 'Could not save.') }) }
  }
  const remove = async (id: string) => {
    try { await deleteSavedParty(id); reload() } catch (e) { setState({ error: err(e, 'Could not remove.') }) }
  }
  const set = (k: keyof typeof BLANK, v: string) => setForm((f) => (f ? { ...f, [k]: v } : f))
  return (
    <PCard title="Saved parties" pad={false}
      actions={canEdit && !form ? <button type="button" onClick={() => setForm({ ...BLANK })} className={LINK}>Add a party</button> : undefined}>
      {!list ? <Loading /> : list.length === 0 ? <Empty>Save shippers, consignees and notify parties to fill the SI faster.</Empty> : (
        <ul className={ROWS}>
          {list.map((s) => (
            <li key={s.id} className="flex items-start justify-between gap-3 px-5 py-3 text-[13px]">
              <div className="min-w-0">
                <p className="font-medium">{s.name} <span className="text-fs-caption font-normal text-text-muted">{s.role}</span></p>
                <p className="truncate text-[13px] text-text-muted">{[s.address, s.contact, s.email, s.phone].filter(Boolean).join(' · ') || '—'}</p>
              </div>
              {canEdit && (
                <div className="flex shrink-0 gap-3 text-[13px]">
                  <button type="button" onClick={() => setForm({ ...s })} className={LINK}>Edit</button>
                  <button type="button" onClick={() => void remove(s.id)} className="text-danger">Remove</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {form && (
        <div className="grid gap-2 border-t border-row-line p-5 sm:grid-cols-2">
          <label className={LABEL}>Role
            <select className={INPUT} value={form.role} onChange={(e) => set('role', e.target.value)}>{SAVED_PARTY_ROLES.map((r) => <option key={r}>{r}</option>)}</select>
          </label>
          <label className={LABEL}>Name<input className={INPUT} maxLength={120} value={form.name} onChange={(e) => set('name', e.target.value)} /></label>
          <label className={`${LABEL} sm:col-span-2`}>Address<textarea className={INPUT} rows={2} maxLength={400} value={form.address ?? ''} onChange={(e) => set('address', e.target.value)} /></label>
          <label className={LABEL}>Contact person<input className={INPUT} maxLength={120} value={form.contact ?? ''} onChange={(e) => set('contact', e.target.value)} /></label>
          <label className={LABEL}>Email<input type="email" className={INPUT} value={form.email ?? ''} onChange={(e) => set('email', e.target.value)} /></label>
          <label className={LABEL}>Phone<input className={INPUT} maxLength={40} value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></label>
          <label className={LABEL}>Tax number<input className={INPUT} maxLength={40} value={form.taxId ?? ''} onChange={(e) => set('taxId', e.target.value)} /></label>
          <div className="flex gap-2 sm:col-span-2">
            <button type="button" disabled={state.busy || form.name.trim().length < 2} onClick={() => void save()}
              className={BTN_MAIN}>{state.busy ? 'Saving…' : 'Save'}</button>
            <button type="button" onClick={() => setForm(null)} className={BTN}>Cancel</button>
          </div>
        </div>
      )}
      {state.error && <p className="px-4 pb-3 text-[13px] text-danger">{state.error}</p>}
    </PCard>
  )
}

function PeopleCard({ p, company, short, tenantId, onChanged }: { p: PortalProfile; company: CompanyKind; short: string; tenantId: string | null; onChanged: () => void }) {
  const isAdmin = roleCan(p.role, 'admin') && p.role !== 'Viewer'
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('Operations')
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: string }>({})
  const invite = async () => {
    setState({ busy: true })
    try {
      await invitePerson(name.trim(), email.trim(), role)
      setState({ done: `Sent. ${short} will approve it and set up the login.` }); setName(''); setEmail(''); onChanged()
    } catch (e) { setState({ error: err(e, 'Could not send the invite.') }) }
  }
  // rule 6: the customer's Admin asks, we remove
  const askRemove = async (x: { name: string; email: string }) => {
    if (!tenantId) return
    if (!window.confirm(`Ask ${short} to remove the login of ${x.name}?`)) return
    setState({ busy: true })
    try { await newThread(tenantId, '', `Remove login: ${x.name}`, `Please remove the portal login of ${x.name} (${x.email}).`); setState({ done: `Asked. ${short} will remove it.` }) } catch (e) { setState({ error: err(e, 'Could not ask.') }) }
  }
  const pending = p.requests.filter((r) => r.status === 'Pending')
  return (
    <PCard title="People who can sign in" pad={false}>
      <ul className={ROWS}>
        {p.people.map((x) => (
          <li key={x.email} className="flex items-center justify-between gap-2 px-5 py-3 text-[13px]">
            <span className="min-w-0 truncate"><span className="font-medium">{x.name}</span>{x.me && <span className="text-text-muted"> (you)</span>} <span className="text-[13px] text-text-muted">{x.email}</span></span>
            <span className="shrink-0 text-[13px] text-text-2">{roleLabel(x.role)}{isAdmin && !x.me && <> · <button type="button" className="font-medium text-link hover:underline" disabled={state.busy} onClick={() => void askRemove(x)}>Ask to remove</button></>}</span>
          </li>
        ))}
        {pending.map((r) => (
          <li key={`req-${r.email}`} className="flex items-center justify-between gap-2 px-5 py-3 text-[13px] text-text-muted">
            <span className="min-w-0 truncate">{r.name} <span className="text-[13px]">{r.email}</span></span>
            <span className="shrink-0 text-[13px]">{roleLabel(r.role)} · waiting for {short}</span>
          </li>
        ))}
      </ul>
      {isAdmin ? (
        <div className="grid gap-2 border-t border-row-line p-5 sm:grid-cols-2">
          <p className="text-[13px] font-semibold sm:col-span-2">Invite a colleague</p>
          <label className={LABEL}>Name<input className={INPUT} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className={LABEL}>Email<input type="email" className={INPUT} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className={LABEL}>Role
            <select className={INPUT} value={role} onChange={(e) => setRole(e.target.value)}>
              {roleOptions(p.kind).map((o) => <option key={o.value} value={o.value}>{blWords(company, o.label)}</option>)}
            </select>
          </label>
          <div className="flex items-end">
            <button type="button" disabled={state.busy || name.trim().length < 2 || !email.includes('@')} onClick={() => void invite()}
              className={BTN_MAIN}>{state.busy ? 'Sending…' : 'Send invite'}</button>
          </div>
          {state.done && <p className="text-[13px] text-success sm:col-span-2">{state.done}</p>}
          {state.error && <p className="text-[13px] text-danger sm:col-span-2">{state.error}</p>}
        </div>
      ) : <p className="border-t border-row-line px-5 py-3 text-[13px] text-text-muted">Only your company Admin can invite people. {short} approves every new login.</p>}
    </PCard>
  )
}

/** kr/023: what a person may ask about their own details. Answered by an Admin within 30 days. */
const DATA_ASKS: [DataRequest['kind'], string, string][] = [
  ['See', 'See what you keep about me', 'Which details do you want to see?'], ['Correct', 'Correct my details', 'What is wrong, and what is right?'], ['Delete', 'Delete my details', 'Which details should be deleted?'],
]
function DataCard({ short }: { short: string }) {
  const [rows, setRows] = useState<DataRequest[] | null>(null)
  const [kind, setKind] = useState<DataRequest['kind']>('Correct')
  const [body, setBody] = useState('')
  const [asking, setAsking] = useState(false)
  const [state, setState] = useState<{ busy?: boolean; done?: string; error?: string }>({})
  const load = () => void loadDataRequests().then(setRows)
  useEffect(load, [])
  if (!rows) return null
  const send = async () => {
    setState({ busy: true })
    try { const r = await askDataRequest(kind, body); setState({ done: `Sent as request ${r.no}. ${short} answers by ${day(r.due_on)}.` }); setAsking(false); setBody(''); load() } catch (e) { setState({ error: err(e, 'Could not send the request.') }) }
  }
  return (
    <PCard title="Your personal data" actions={asking ? undefined : <button type="button" onClick={() => { setAsking(true); setState({}) }} className={LINK}>Correct or delete my data</button>}>
      <p className="text-[13px] text-text-muted">Ask {short} to show, correct or delete what it keeps about you. You get an answer within 30 days. Invoices and shipment papers are kept as long as the law asks.</p>
      {asking && (
        <div className="mt-3 space-y-2 rounded-btn border border-border p-3">
          <label className={LABEL}>I want to
            <select className={INPUT} value={kind} onChange={(e) => setKind(e.target.value as DataRequest['kind'])}>{DATA_ASKS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label className={LABEL}>{DATA_ASKS.find(([k]) => k === kind)?.[2]}
            <textarea className={INPUT} rows={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className={BTN_MAIN} disabled={state.busy || body.trim().length < 3} onClick={() => void send()}>{state.busy ? 'Sending…' : 'Send'}</button>
            <button type="button" className={BTN} onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
      {state.done && <p role="status" className="mt-2 text-[13px] font-medium">{state.done}</p>}
      {state.error && <p role="alert" className="mt-2 text-[13px] text-danger">{state.error}</p>}
      {rows.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-border pt-3 text-[13px]">{rows.map((r) => (
          <li key={r.id}><p><b>{r.no}. {DATA_ASKS.find(([k]) => k === r.kind)?.[1]}</b> · {r.status === 'Open' ? `answer by ${day(r.due_on)}` : r.status === 'Done' ? 'answered' : 'refused'}</p>
            <p className="break-words text-text-muted">{r.body}</p>{r.reply && <p className="mt-1 whitespace-pre-wrap break-words">{r.reply}</p>}</li>
        ))}</ul>
      )}
    </PCard>
  )
}

function EmailCard({ company, short }: { company: CompanyKind; short: string }) {
  const [prefs, setPrefs] = useState<EmailPref[] | null>(null)
  const [problem, setProblem] = useState('')
  useEffect(() => { void loadEmailPrefs().then(setPrefs).catch((e: unknown) => { setPrefs([]); setProblem(err(e, 'Could not load email settings.')) }) }, [])
  const flip = async (t: EmailPref) => {
    const next = !t.email
    setPrefs((ps) => ps?.map((x) => (x.type === t.type ? { ...x, email: next } : x)) ?? ps)
    try { await setEmailPref(t.type, next) } catch (e) {
      setPrefs((ps) => ps?.map((x) => (x.type === t.type ? { ...x, email: t.email } : x)) ?? ps)
      setProblem(err(e, 'Could not save.'))
    }
  }
  return (
    <PCard title="Email me about">
      <p className="mb-2 text-[13px] text-text-muted">Everything shows in Notifications. Ticked items also come by email from {short}.</p>
      {!prefs ? <Loading /> : (
        <ul className="space-y-1.5">
          {prefs.map((t) => (
            <li key={t.type}>
              <label className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={t.email} onChange={() => void flip(t)} className="accent-[var(--accent)]" />
                {blWords(company, t.label)}
              </label>
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="mt-2 text-[13px] text-danger">{problem}</p>}
    </PCard>
  )
}
