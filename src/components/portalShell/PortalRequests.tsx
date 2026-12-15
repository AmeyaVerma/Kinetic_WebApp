import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Bell, Paperclip, X } from 'lucide-react'
import { PORTAL_SITES } from '../../lib/portalHost'
import type { CompanyKind } from '../../lib/company'
import { noticeGroup } from '../../lib/portalStatus'
import { Loading } from '../ui/Loading'
import { PageHead, PCard, Banner, TabBar, Empty, Pager, PAGE_SIZE, MONO } from './PortalShell'
import {
  loadThreads, loadThreadMessages, newThread, replyThread, openRequestFile, loadNotices, markNoticesRead,
  REQUEST_FILES_PER_MESSAGE, REQUEST_FILE_TYPES, requestFileProblem,
  type PortalThread, type PortalThreadMessage, type PortalFile, type PortalNotice,
} from './portalApi'

/**
 * Requests and messages (pack R08, KC10, KA11; SQL 1203) and Notifications (R10) for every portal. The company decides
 * the colour and the name; refs are the shipments or bookings the login may pick; shipmentHref links a ref to its page.
 */
export interface RequestRef { ref: string; note?: string | null }

const day = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
const shortName = (company: CompanyKind) => (company === 'rks' ? 'RKS' : company === 'kinetic' ? 'Kinetic' : PORTAL_SITES[company].name)

export function RequestsPage({ company, tenantId, refs, canWrite, shipmentHref, title = 'Requests' }: {
  company: CompanyKind; tenantId: string | null; refs: RequestRef[]; canWrite: boolean; shipmentHref?: (ref: string) => string | null; title?: string
}) {
  const site = PORTAL_SITES[company]
  const short = shortName(company)
  const [params] = useSearchParams()
  const [threads, setThreads] = useState<PortalThread[] | null>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<'Open' | 'Closed'>('Open')
  // ?thread=<id> opens one request (a document asked from Documents); ?ref= (and ?topic=) starts a new one.
  const [openId, setOpenId] = useState<string | null>(params.get('thread'))
  const [composing, setComposing] = useState(canWrite && !params.get('thread') && !!params.get('ref'))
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
      <PageHead title={title} note={`Ask ${short} anything about a shipment, document or invoice.`}
        actions={canWrite ? <button type="button" onClick={() => { setComposing(true); setOpenId(null) }} className="rounded-[6px] px-3 py-1.5 text-[12px] font-semibold text-white" style={{ background: site.colour }}>New request</button> : undefined} />
      {err && <Banner colour="#B91C1C" light="#FEE2E2">{err}</Banner>}
      {!canWrite && <Banner colour="#475569" light="#F1F5F9">Your login can read requests but not send them. Ask your company Admin.</Banner>}
      <TabBar colour={site.colour} value={tab} onChange={(k) => { setTab(k); setOpenId(null) }}
        tabs={[{ key: 'Open', label: 'Open', count: threads.filter((t) => t.status === 'Open').length }, { key: 'Closed', label: 'Closed', count: threads.filter((t) => t.status === 'Closed').length }]} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <PCard pad={false}>
          {shown.length === 0 ? <Empty>No {tab.toLowerCase()} requests.</Empty> : (
            <ul className="divide-y divide-[#EEF2F6]">
              {shown.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => { setOpenId(t.id); setComposing(false) }} className="block w-full px-4 py-3 text-left hover:bg-[#F8FAFC]" style={t.id === openId ? { background: site.colourLight } : undefined}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-semibold">{t.topic}</span>
                      <span className="shrink-0 text-[11px] text-[#64748B]">{day(t.updatedAt)}</span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-[#64748B]">{t.bookingRef ? <span className={MONO}>{t.bookingRef}</span> : 'General'} · {t.status === 'Closed' ? 'Closed' : t.lastFromPortal ? `With ${short}` : `Reply from ${short}`}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </PCard>
        <div>
          {composing && tenantId ? <NewRequest tenantId={tenantId} refs={refs} colour={site.colour} initialRef={params.get('ref') ?? ''} initialTopic={params.get('topic') ?? ''} onCancel={() => setComposing(false)}
            onSent={(id) => { setComposing(false); setTab('Open'); setOpenId(id); reload() }} />
            : current ? <ThreadView thread={current} tenantId={tenantId} colour={site.colour} canWrite={canWrite} shipmentHref={shipmentHref} onSent={reload} />
            : <PCard><Empty>Pick a request to read it{canWrite ? ', or start a new one' : ''}.</Empty></PCard>}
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
          <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px]">
            {f.name}
            <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}><X size={11} aria-hidden /></button>
          </span>
        ))}
        {files.length < REQUEST_FILES_PER_MESSAGE && (
          <button type="button" onClick={() => input.current?.click()} className="inline-flex items-center gap-1 text-[12px] font-medium text-[#475569]">
            <Paperclip size={13} aria-hidden /> Attach a file
          </button>
        )}
        <input ref={input} type="file" multiple hidden accept={REQUEST_FILE_TYPES.join(',')} onChange={(e) => { add(e.target.files); e.target.value = '' }} />
      </div>
      {problem && <p className="mt-1 text-[12px] text-[#B91C1C]" role="alert">{problem}</p>}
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
          className="inline-flex items-center gap-1 rounded-[6px] border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] font-medium">
          <Paperclip size={11} aria-hidden /> {f.name}
        </button>
      ))}
      {err && <span className="text-[11px] text-[#B91C1C]" role="alert">{err}</span>}
    </div>
  )
}

function NewRequest({ tenantId, refs, colour, initialRef, initialTopic = '', onCancel, onSent }: { tenantId: string; refs: RequestRef[]; colour: string; initialRef: string; initialTopic?: string; onCancel: () => void; onSent: (id: string) => void }) {
  const [ref, setRef] = useState(refs.some((r) => r.ref === initialRef) ? initialRef : '')
  // The bookings list loads after the page opens; pick the linked booking once it is there.
  const known = refs.some((r) => r.ref === initialRef)
  useEffect(() => { if (known) setRef((r) => r || initialRef) }, [known, initialRef])
  const [topic, setTopic] = useState(initialTopic.slice(0, 120))
  const [body, setBody] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const input = 'mt-1 w-full rounded-[6px] border border-[#CBD5E1] bg-white px-3 py-2 text-[13px]'
  const send = async () => {
    setBusy(true); setErr('')
    try { onSent(await newThread(tenantId, ref, topic, body, files)) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  return (
    <PCard title="New request">
      <label className="block text-[12px] font-medium">Shipment
        <select value={ref} onChange={(e) => setRef(e.target.value)} className={input}>
          <option value="">General question, no shipment</option>
          {refs.map((r) => <option key={r.ref} value={r.ref}>{r.ref}{r.note ? ` · ${r.note}` : ''}</option>)}
        </select>
      </label>
      <label className="mt-3 block text-[12px] font-medium">Topic<input value={topic} maxLength={120} onChange={(e) => setTopic(e.target.value)} className={input} placeholder="For example: delivery date" /></label>
      <label className="mt-3 block text-[12px] font-medium">Message<textarea value={body} maxLength={4000} rows={5} onChange={(e) => setBody(e.target.value)} className={input} /></label>
      <AttachFiles files={files} onChange={setFiles} />
      {err && <p className="mt-3 text-[12px] text-[#B91C1C]" role="alert">{err}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-[6px] border border-[#E2E8F0] px-3 py-1.5 text-[13px]">Cancel</button>
        <button type="button" disabled={busy || topic.trim().length < 2 || !body.trim()} onClick={() => void send()} className="rounded-[6px] px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50" style={{ background: colour }}>{busy ? 'Sending…' : 'Send'}</button>
      </div>
    </PCard>
  )
}

function ThreadView({ thread, tenantId, colour, canWrite, shipmentHref, onSent }: {
  thread: PortalThread; tenantId: string | null; colour: string; canWrite: boolean; shipmentHref?: (ref: string) => string | null; onSent: () => void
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
  const href = thread.bookingRef && shipmentHref ? shipmentHref(thread.bookingRef) : null
  return (
    <PCard title={thread.topic} actions={thread.bookingRef ? (href ? <Link to={href} className={`${MONO} text-[12px]`}>{thread.bookingRef}</Link> : <span className={`${MONO} text-[12px]`}>{thread.bookingRef}</span>) : undefined}>
      {!msgs ? <Loading /> : (
        <ul className="flex flex-col gap-3">
          {msgs.map((m) => (
            <li key={m.id} className={`max-w-[85%] rounded-[8px] px-3 py-2 ${m.fromPortal ? 'self-end bg-[#F1F5F9]' : 'self-start border border-[#E2E8F0] bg-white'}`}>
              <p className="text-[11px] text-[#64748B]">{m.authorName} · {day(m.createdAt)}</p>
              <p className="whitespace-pre-wrap text-[13px]">{m.body}</p>
              <FileLinks files={m.files} />
            </li>
          ))}
        </ul>
      )}
      {canWrite && tenantId && (
        <div className="mt-4 border-t border-[#EEF2F6] pt-3">
          <textarea value={body} maxLength={4000} rows={3} onChange={(e) => setBody(e.target.value)} aria-label="Your reply" placeholder="Write a reply"
            className="w-full rounded-[6px] border border-[#CBD5E1] bg-white px-3 py-2 text-[13px]" />
          <AttachFiles files={files} onChange={setFiles} />
          {err && <p className="mt-2 text-[12px] text-[#B91C1C]" role="alert">{err}</p>}
          <div className="mt-2 flex justify-end">
            <button type="button" disabled={busy || (!body.trim() && files.length === 0)} onClick={() => void send()} className="rounded-[6px] px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50" style={{ background: colour }}>{busy ? 'Sending…' : 'Send reply'}</button>
          </div>
        </div>
      )}
      {(!canWrite || !tenantId) && err && <p className="mt-2 text-[12px] text-[#B91C1C]" role="alert">{err}</p>}
    </PCard>
  )
}

// R10 Notifications ---------------------------------------------------------------------------------------------------
type NoticeTab = 'all' | 'unread' | 'shipments' | 'documents' | 'invoices'
export function NotificationsPage({ company, note = 'Updates about your own shipments.' }: { company: CompanyKind; note?: string }) {
  const site = PORTAL_SITES[company]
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
    { key: 'shipments', label: 'Shipments' }, { key: 'documents', label: 'Documents' }, { key: 'invoices', label: 'Invoices' },
  ]
  return (
    <>
      <PageHead title="Notifications" note={note}
        actions={unread.length > 0 ? <button type="button" onClick={markAll} className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-[12px] font-semibold">Mark all as read</button> : undefined} />
      {err && <Banner colour="#B91C1C" light="#FEE2E2">{err}</Banner>}
      <TabBar colour={site.colour} value={tab} onChange={(k) => { setTab(k); setPage(0) }} tabs={tabs} />
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>Nothing here.</Empty> : (
          <>
            <ul className="divide-y divide-[#EEF2F6]">
              {shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => open(n)} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-[#F8FAFC]">
                    <Bell size={15} aria-hidden className="mt-0.5 shrink-0" style={{ color: site.colour }} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-semibold">{n.title}{!n.readAt && <span className="ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-white" style={{ background: site.colour }}>New</span>}</span>
                      {n.body && <span className="block truncate text-[12px] text-[#64748B]">{n.body}</span>}
                    </span>
                    <span className="shrink-0 text-[11px] text-[#64748B]">{day(n.createdAt)}</span>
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
