import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Card, CardHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { PageHeader } from '../../components/ui/PageHeader'
import { Loading } from '../../components/ui/Loading'
import { AttachFiles, FileLinks } from '../../components/portalShell/PortalRequests'
import { FileOnBooking } from '../../components/portalShell/FileOnBooking'
import { uploadRequestFiles } from '../../components/portalShell/portalApi'
import { parseFiles } from '../../lib/portalFiles'
import { StaffDocAsks } from './StaffDocAsks'

/**
 * Staff side of portal Requests and agent Messages (SQL 1203, pack R08, KC10, KA11): read what customers and agents asked,
 * reply with files, add an internal note they never see, and close or reopen. Row-level security limits reading to staff
 * of the signed-in company; replies go through staff_portal_reply, which checks the files.
 */
interface StaffThread {
  id: string; tenant_id: string; topic: string; status: 'Open' | 'Closed'; portal_kind: 'customer' | 'agent'; updated_at: string
  party: { display_name: string | null; legal_name: string | null } | null; agent: { name: string | null } | null; ship: { id: string; ref: string } | null; booking: { id: string; booking_ref: string } | null
}
interface StaffMessage { id: string; from_portal: boolean; internal: boolean; author_name: string | null; body: string; files: unknown; created_at: string }

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
const NOT_ON = 'Portal requests are not switched on yet (SQL 1203).'

/** title: RKS opens this from Inbox on the menu, so its page says Inbox too (Siddharth, 23 Dec); elsewhere the menu says Portal requests. */
export function PortalRequestsPage({ title = 'Portal requests' }: { title?: string }) {
  const [threads, setThreads] = useState<StaffThread[] | null>(null)
  const [status, setStatus] = useState<'Open' | 'Closed'>('Open')
  const [asking, setAsking] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('portal_threads')
      .select('id, tenant_id, topic, status, portal_kind, updated_at, party:parties(display_name, legal_name), agent:agents(name), ship:ff_shipments(id, ref), booking:bookings(id, booking_ref)')
      .eq('status', status).order('updated_at', { ascending: false }).limit(200)
    if (error) { setErr(/does not exist|PGRST20/.test(error.message) ? NOT_ON : error.message); setThreads([]); return }
    setErr(''); setThreads((data ?? []) as unknown as StaffThread[])
  }, [status])
  useEffect(() => { void load() }, [load])
  const current = threads?.find((t) => t.id === openId) ?? null
  return (
    <div className="space-y-5">
      <PageHeader title={title} subtitle="Questions customers and agents sent from the portals. Internal notes never reach them."
        actions={<div className="flex gap-1">{(['Open', 'Closed'] as const).map((s) => (
          <Button key={s} variant={!asking && status === s ? 'primary' : 'secondary'} aria-pressed={!asking && status === s} onClick={() => { setAsking(false); setStatus(s); setOpenId(null) }}>{s}</Button>
        ))}<Button variant={asking ? 'primary' : 'secondary'} aria-pressed={asking} onClick={() => setAsking(true)}>Documents asked</Button></div>} />
      {err && <p className="text-fs-body text-danger" role="alert">{err}</p>}
      {asking ? <StaffDocAsks onOpenThread={(id, closed) => { setAsking(false); setStatus(closed ? 'Closed' : 'Open'); setOpenId(id) }} />
        : !threads ? <Loading /> : !threads.length ? (
        <Card><EmptyState art="tray" title={`No ${status.toLowerCase()} requests`} hint={status === 'Open' ? 'New questions from customers and agents will appear here.' : undefined} /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card className="overflow-hidden">
            {threads.length === 0 ? <p className="px-5 py-8 text-center text-fs-body text-text-muted">No {status.toLowerCase()} requests.</p> : (
              <ul className="divide-y divide-border">
                {threads.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => setOpenId(t.id)} className={`block w-full px-4 py-3 text-left hover:bg-surface-head ${t.id === openId ? 'bg-surface-head' : ''}`}>
                      <p className="truncate text-fs-body font-semibold text-text">{t.topic}</p>
                      <p className="text-fs-caption text-text-muted">{t.party?.display_name ?? t.party?.legal_name ?? t.agent?.name ?? ''}{t.portal_kind === 'agent' ? ' (agent)' : ''} · {t.ship?.ref ?? t.booking?.booking_ref ?? 'General'} · {when(t.updated_at)}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {/* RKS animation 48: the opened request slides in from the right, each time another one is opened */}
          {current ? <div key={current.id} className="m-slide-r min-w-0"><StaffThreadView thread={current} onChanged={() => void load()} /></div> : <Card className="p-5 text-fs-body text-text-muted">Pick a request.</Card>}
        </div>
      )}
    </div>
  )
}

function StaffThreadView({ thread, onChanged }: { thread: StaffThread; onChanged: () => void }) {
  const [msgs, setMsgs] = useState<StaffMessage[] | null>(null)
  const [body, setBody] = useState('')
  const [internal, setInternal] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('portal_thread_messages').select('id, from_portal, internal, author_name, body, files, created_at')
      .eq('thread_id', thread.id).order('created_at')
    if (error) setErr(error.message)
    setMsgs((data ?? []) as StaffMessage[])
  }, [thread.id])
  useEffect(() => { void load() }, [load])
  const send = async () => {
    setBusy(true); setErr('')
    try {
      const uploaded = files.length ? await uploadRequestFiles(thread.tenant_id, thread.id, files, internal) : []
      const { error } = await supabase.rpc('staff_portal_reply', { p_thread: thread.id, p_body: body.trim(), p_internal: internal, p_files: uploaded })
      if (error) throw new Error(error.message)
      setBody(''); setFiles([]); setInternal(false); void load(); onChanged()
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not send.') } finally { setBusy(false) }
  }
  const setStatus = async (s: 'Open' | 'Closed') => {
    const { error } = await supabase.from('portal_threads').update({ status: s, updated_at: new Date().toISOString() }).eq('id', thread.id)
    if (error) setErr(error.message); else onChanged()
  }
  return (
    <Card className="p-4">
      <CardHeader title={thread.topic}
        action={<div className="flex items-center gap-2">
          {thread.ship && <Link to={`/freight/${thread.ship.id}`} className="font-mono text-fs-caption text-accent">{thread.ship.ref}</Link>}
          {thread.booking && <Link to={`/nvocc/${encodeURIComponent(thread.booking.booking_ref)}`} className="font-mono text-fs-caption text-accent">{thread.booking.booking_ref}</Link>}
          <Button variant="secondary" onClick={() => void setStatus(thread.status === 'Open' ? 'Closed' : 'Open')}>{thread.status === 'Open' ? 'Close' : 'Reopen'}</Button>
        </div>} />
      {!msgs ? <Loading /> : (
        <ul className="mt-3 flex flex-col gap-3">
          {msgs.map((m) => (
            <li key={m.id} className={`max-w-[85%] rounded-card px-3 py-2 ${m.internal ? 'self-end border border-dashed border-border bg-surface-head' : m.from_portal ? 'self-start border border-border' : 'self-end bg-accent-tint'}`}>
              <p className="text-fs-caption text-text-muted">{m.author_name ?? ''}{m.internal ? ' · internal note' : m.from_portal ? (thread.portal_kind === 'agent' ? ' · agent' : ' · customer') : ''} · {when(m.created_at)}</p>
              <p className="whitespace-pre-wrap text-fs-body text-text">{m.body}</p>
              <FileLinks files={parseFiles(m.files)} />
              {m.from_portal && (thread.ship ?? thread.booking) && <FileOnBooking files={parseFiles(m.files)} refNo={thread.ship?.ref ?? thread.booking!.booking_ref} />}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 border-t border-border pt-3">
        <textarea value={body} maxLength={4000} rows={3} onChange={(e) => setBody(e.target.value)} aria-label="Reply"
          placeholder={internal ? 'Internal note, the portal login does not see it' : 'Reply'}
          className="w-full rounded-btn border border-border bg-surface px-3 py-2 text-fs-body text-text" />
        <AttachFiles files={files} onChange={setFiles} />
        {err && <p className="mt-2 text-fs-caption text-danger" role="alert">{err}</p>}
        <div className="mt-2 flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-fs-caption text-text-2"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note</label>
          <Button disabled={busy || (!body.trim() && files.length === 0)} onClick={() => void send()}>{internal ? 'Add note' : 'Send reply'}</Button>
        </div>
      </div>
    </Card>
  )
}
