import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Bell, Paperclip, X } from 'lucide-react'
import { shortName } from './names'
import type { CompanyKind } from '../../lib/company'
import { noticeGroup } from '../../lib/portalStatus'
import { Loading } from '../ui/Loading'
import { Chip } from '../ui/Chip'
import { PageHead, PCard, Banner, TabBar, Empty, Pager, PAGE_SIZE, MONO, ROWS, BTN, BTN_MAIN, FIELD, LABEL } from './PortalShell'
import { TdsFormatBox } from './TdsFormatBox'
import {
  loadThreads, loadThreadMessages, loadDocAsks, newThread, replyThread, openRequestFile, loadNotices, markNoticesRead,
  REQUEST_FILES_PER_MESSAGE, REQUEST_FILE_TYPES, requestFileProblem,
  type PortalThread, type PortalThreadMessage, type PortalFile, type PortalNotice,
} from './portalApi'

/**
 * Requests and messages (pack R08, KC10, KA11; SQL 1203) and Notifications (R10) for every portal. The company decides
 * the name shown; refs are the shipments or bookings the login may pick; shipmentHref links a ref to its page.
 */
export interface RequestRef { ref: string; note?: string | null }

const day = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function RequestsPage({ company, tenantId, refs, canWrite, shipmentHref, title = 'Requests', agent = false }: {
  /** The agent portal: a booking, not a shipment, and no invoices. */ agent?: boolean
  company: CompanyKind; tenantId: string | null; refs: RequestRef[]; canWrite: boolean; shipmentHref?: (ref: string) => string | null; title?: string
}) {
  const short = shortName(company)
  const [params] = useSearchParams()
  const [threads, setThreads] = useState<PortalThread[] | null>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<'Open' | 'Closed'>('Open')
  // ?thread=<id> opens one request (a document asked from Documents); ?ref= (and ?topic=) starts a new one.
  const [openId, setOpenId] = useState<string | null>(params.get('thread'))
  const [composing, setComposing] = useState(canWrite && !params.get('thread') && !!(params.get('ref') || params.get('topic')))
  const reload = () => void loadThreads().then((t) => { setThreads(t); setErr('') }).catch((e: unknown) => { setThreads([]); setErr(e instanceof Error ? e.message : 'Could not load requests.') })
  useEffect(reload, [])
  // A linked request that is already closed shows under Closed.
  const linked = params.get('thread')
  useEffect(() => {
    const t = linked ? threads?.find((x) => x.id === linked) : null
    if (t) setTab(t.status)
  }, [threads, linked])
  if (!threads) return <Loading />
  const shown = threads.filter((t) => t.status === tab)
  const current = threads.find((t) => t.id === openId) ?? null
  return (
    <>
      <PageHead title={title} note={`Ask ${short} anything about ${agent ? 'a booking, a container or your SOA' : 'a shipment, document or invoice'}.`}
        actions={canWrite ? <button type="button" onClick={() => { setComposing(true); setOpenId(null) }} className={BTN_MAIN}>{agent ? 'New message' : 'New request'}</button> : undefined} />
      {err && <Banner tone="bad">{err}</Banner>}
      {!canWrite && <Banner>Your login can read {agent ? 'messages' : 'requests'} but not send them. Ask your company Admin.</Banner>}
      <TabBar value={tab} onChange={(k) => { setTab(k); setOpenId(null) }}
        tabs={[{ key: 'Open', label: 'Open', count: threads.filter((t) => t.status === 'Open').length }, { key: 'Closed', label: 'Closed', count: threads.filter((t) => t.status === 'Closed').length }]} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <PCard pad={false}>
          {shown.length === 0 ? <Empty>No {tab.toLowerCase()} {agent ? 'messages' : 'requests'}.</Empty> : (
            <ul className={ROWS}>
              {shown.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => { setOpenId(t.id); setComposing(false) }} className={`block w-full px-5 py-3 text-left hover:bg-surface-head ${t.id === openId ? 'bg-accent-tint' : ''}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-semibold">{t.topic}</span>
                      <span className="shrink-0 text-fs-caption text-text-muted">{day(t.updatedAt)}</span>
                    </div>
                    <p className="mt-0.5 text-[13px] text-text-muted">{t.bookingRef ? <span className={MONO}>{t.bookingRef}</span> : 'General'} · {t.status === 'Closed' ? 'Closed' : t.lastFromPortal ? `With ${short}` : `Reply from ${short}`}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PCard>
        <div>
          {composing && tenantId ? <NewRequest noun={agent ? 'booking' : 'shipment'} tenantId={tenantId} refs={refs} initialRef={params.get('ref') ?? ''} initialTopic={params.get('topic') ?? ''} onCancel={() => setComposing(false)}
            onSent={(id) => { setComposing(false); setTab('Open'); setOpenId(id); reload() }} />
            : current ? <ThreadView thread={current} tenantId={tenantId} canWrite={canWrite} shipmentHref={shipmentHref} onSent={reload} />
            : <PCard><Empty>Pick a {agent ? 'message' : 'request'} to read it{canWrite ? ', or start a new one' : ''}.</Empty></PCard>}
        </div>
      </div>
    </>
  )
}

/** File picker for up to 5 files, with the reason a file cannot go shown at once. */
export function AttachFiles({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState('')
  const add = (list: FileList | null) => {
    const picked = Array.from(list ?? [])
    const bad = picked.map(requestFileProblem).find(Boolean)
    if (bad) { setProblem(bad); return }
    const next = [...files, ...picked]
    if (next.length > REQUEST_FILES_PER_MESSAGE) { setProblem(`Attach up to ${REQUEST_FILES_PER_MESSAGE} files to one message.`); return }
    setProblem(''); onChange(next)
  }
  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2">
        {files.map((f, i) => (
          <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-head px-2 py-0.5 text-fs-caption">
            {f.name}
            <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><X size={11} aria-hidden /></button>
          </span>
        ))}
        {files.length < REQUEST_FILES_PER_MESSAGE && (
          <button type="button" onClick={() => input.current?.click()} className="inline-flex items-center gap-1 text-[13px] font-medium text-text-2">
            <Paperclip size={13} aria-hidden /> Attach a file
          </button>
        )}
        <input ref={input} type="file" multiple hidden accept={REQUEST_FILE_TYPES.join(',')} onChange={(e) => { add(e.target.files); e.target.value = '' }} />
      </div>
      {problem && <p className="mt-1 text-[13px] text-danger" role="alert">{problem}</p>}
    </div>
  )
}

export function FileLinks({ files }: { files: PortalFile[] }) {
  const [err, setErr] = useState('')
  if (files.length === 0) return null
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {files.map((f) => (
        <button key={f.path} type="button" onClick={() => void openRequestFile(f.path).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not open the file.'))}
          className="inline-flex items-center gap-1 rounded-btn border border-border bg-surface px-2 py-0.5 text-fs-caption font-medium">
          <Paperclip size={11} aria-hidden /> {f.name}
        </button>
      ))}
      {err && <span className="text-fs-caption text-danger" role="alert">{err}</span>}
    </div>
  )
}

function NewRequest({ noun, tenantId, refs, initialRef, initialTopic = '', onCancel, onSent }: { noun: 'shipment' | 'booking'; tenantId: string; refs: RequestRef[]; initialRef: string; initialTopic?: string; onCancel: () => void; onSent: (id: string) => void }) {
  // The booking the person came from. An older closed one is not in the list, so it gets its own line; the database checks it is theirs.
  const [ref, setRef] = useState(initialRef)
  const known = !initialRef || refs.some((r) => r.ref === initialRef)
  const [topic, setTopic] = useState(initialTopic.slice(0, 120))
  const [body, setBody] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const input = `mt-1 ${FIELD}`
  const send = async () => {
    setBusy(true); setErr('')
    try { onSent(await newThread(tenantId, ref, topic, body, files)) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  return (
    <PCard title={noun === 'booking' ? 'New message' : 'New request'}>
      <label className={LABEL}>{noun === 'booking' ? 'Booking' : 'Shipment'}
        <select value={ref} onChange={(e) => setRef(e.target.value)} className={input}>
          <option value="">General question, no {noun}</option>
          {!known && <option value={initialRef}>{initialRef}</option>}
          {refs.map((r) => <option key={r.ref} value={r.ref}>{r.ref}{r.note ? ` · ${r.note}` : ''}</option>)}
        </select>
      </label>
      <label className={`mt-3 ${LABEL}`}>Topic<input value={topic} maxLength={120} onChange={(e) => setTopic(e.target.value)} className={input} placeholder="For example: delivery date" /></label>
      <label className={`mt-3 ${LABEL}`}>Message<textarea value={body} maxLength={4000} rows={5} onChange={(e) => setBody(e.target.value)} className={input} /></label>
      <AttachFiles files={files} onChange={setFiles} />
      {err && <p className="mt-3 text-[13px] text-danger" role="alert">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={BTN}>Cancel</button>
        <button type="button" disabled={busy || topic.trim().length < 2 || !body.trim()} onClick={() => void send()} className={BTN_MAIN}>{busy ? 'Sending…' : 'Send'}</button>
      </div>
    </PCard>
  )
}

function ThreadView({ thread, tenantId, canWrite, shipmentHref, onSent }: {
  thread: PortalThread; tenantId: string | null; canWrite: boolean; shipmentHref?: (ref: string) => string | null; onSent: () => void
}) {
  const [msgs, setMsgs] = useState<PortalThreadMessage[] | null>(null)
  const [body, setBody] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = () => void loadThreadMessages(thread.id).then(setMsgs).catch((e: unknown) => { setMsgs([]); setErr(e instanceof Error ? e.message : 'Could not load messages.') })
  useEffect(load, [thread.id])
  const send = async () => {
    if (!tenantId) return
    setBusy(true); setErr('')
    try { await replyThread(tenantId, thread.id, body, files); setBody(''); setFiles([]); load(); onSent() } catch (e) { setErr(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  // 28 Dec: asked for the TDS declaration: the format is here, ready with their invoice
  const [tds, setTds] = useState(false)
  useEffect(() => { if (/TDS/i.test(thread.topic)) void loadDocAsks().then((a) => setTds(a.some((x) => x.threadId === thread.id && x.status === 'Open' && /^TDS (declaration|letter)/i.test(x.docType)))).catch(() => undefined) }, [thread.id, thread.topic])
  const href = thread.bookingRef && shipmentHref ? shipmentHref(thread.bookingRef) : null
  return (
    <PCard title={thread.topic} actions={thread.bookingRef ? (href ? <Link to={href} className={`${MONO} text-[13px]`}>{thread.bookingRef}</Link> : <span className={`${MONO} text-[13px]`}>{thread.bookingRef}</span>) : undefined}>
      {!msgs ? <Loading /> : (
        <ul className="flex flex-col gap-3">
          {msgs.map((m) => (
            <li key={m.id} className={`max-w-[85%] rounded-card px-3 py-2 ${m.fromPortal ? 'self-end bg-accent-tint' : 'self-start border border-border bg-surface'}`}>
              <p className="text-fs-caption text-text-muted">{m.authorName} · {day(m.createdAt)}</p>
              <p className="whitespace-pre-wrap text-[13px]">{m.body}</p>
              <FileLinks files={m.files} />
            </li>
          ))}
        </ul>
      )}
      {canWrite && tenantId && (
        <div className="mt-4 border-t border-row-line pt-3">
          {tds && <div className="mb-3"><TdsFormatBox shipment={thread.bookingRef} /></div>}
          <textarea value={body} maxLength={4000} rows={3} onChange={(e) => setBody(e.target.value)} aria-label="Your reply" placeholder="Write a reply"
            className={FIELD} />
          <AttachFiles files={files} onChange={setFiles} />
          {err && <p className="mt-2 text-[13px] text-danger" role="alert">{err}</p>}
          <div className="mt-2 flex justify-end">
            <button type="button" disabled={busy || (!body.trim() && files.length === 0)} onClick={() => void send()} className={BTN_MAIN}>{busy ? 'Sending…' : 'Send reply'}</button>
          </div>
        </div>
      )}
      {(!canWrite || !tenantId) && err && <p className="mt-2 text-[13px] text-danger" role="alert">{err}</p>}
    </PCard>
  )
}

// R10 Notifications ---------------------------------------------------------------------------------------------------
type NoticeTab = 'all' | 'unread' | 'shipments' | 'documents' | 'invoices'
export function NotificationsPage({ note = 'Updates about your own shipments.', agent = false }: { note?: string; /** the agent portal: bookings, and no invoices */ agent?: boolean }) {
  const navigate = useNavigate()
  const [list, setList] = useState<PortalNotice[] | null>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<NoticeTab>('all')
  const [page, setPage] = useState(0)
  const reload = () => void loadNotices().then(setList).catch((e: unknown) => { setList([]); setErr(e instanceof Error ? e.message : 'Could not load notifications.') })
  useEffect(reload, [])
  if (!list) return <Loading />
  const inTab = (n: PortalNotice, t: NoticeTab) => t === 'all' || (t === 'unread' ? !n.readAt : noticeGroup(n) === t)
  const shown = list.filter((n) => inTab(n, tab))
  const unread = list.filter((n) => !n.readAt)
  const open = (n: PortalNotice) => {
    if (!n.readAt) void markNoticesRead([n.id]).then(reload).catch(() => undefined)
    if (n.link && n.link.startsWith('/') && !n.link.startsWith('//')) navigate(n.link)
  }
  const markAll = () => void markNoticesRead(unread.map((n) => n.id)).then(reload).catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Could not mark as read.'))
  const tabs: { key: NoticeTab; label: string; count?: number }[] = [
    { key: 'all', label: 'All' }, { key: 'unread', label: 'Unread', count: unread.length },
    { key: 'shipments', label: agent ? 'Bookings' : 'Shipments' }, { key: 'documents', label: 'Documents' }, ...(agent ? [] : [{ key: 'invoices' as const, label: 'Invoices' }]),
  ]
  return (
    <>
      <PageHead title="Notifications" note={note}
        actions={unread.length > 0 ? <button type="button" onClick={markAll} className={BTN}>Mark all as read</button> : undefined} />
      {err && <Banner tone="bad">{err}</Banner>}
      <TabBar value={tab} onChange={(k) => { setTab(k); setPage(0) }} tabs={tabs} />
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>Nothing here.</Empty> : (
          <>
            <ul className={ROWS}>
              {shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => open(n)} className="flex w-full items-start gap-3 px-5 py-3 text-left hover:bg-surface-head">
                    <Bell size={15} aria-hidden className="mt-0.5 shrink-0 text-accent" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold">{n.title}{!n.readAt && <Chip variant="transit" className="ml-2">New</Chip>}</span>
                      {n.body && <span className="block truncate text-[13px] text-text-muted">{n.body}</span>}
                    </span>
                    <span className="shrink-0 text-fs-caption text-text-muted">{day(n.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager page={page} total={shown.length} onPage={setPage} />
          </>
        )}
      </PCard>
    </>
  )
}
