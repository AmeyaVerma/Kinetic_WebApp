import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motionOn } from '../../lib/motionKit'
import { Paperclip, X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { staffLabel } from '../../lib/rbac'
import type { FfShipment } from '../../lib/types'
import { BkCard, bkDateTime, initials } from './ui'

interface CFile { path: string; name: string; type?: string | null; size?: number | null }
interface Comment { id: string; author_id: string | null; author_name: string | null; author_role: string | null; body: string; created_at: string; files?: CFile[] | null }
interface Member { user_id: string; name: string }
interface Person { user_id: string; name: string; role: string | null; why: string }

const MENTION_TAIL = /@([\p{L}][\p{L} .'-]*)$/u
const findMentions = (text: string, members: Member[]) => members.filter((m) => text.includes('@' + m.name))

/**
 * 15 Comments (T3). A thread with name, role and time. Typing @ offers colleagues; posting notifies everyone mentioned (the
 * server's add_record_comment). People on this booking: the owner, everyone who acted on it (0810) and Accounts. No sales owner. Roles and people need 0624;
 * until then the thread shows without roles and the people card says so.
 */
/** 15 Dec: the people card no longer shows the "Owner" tag (everyone owns every booking); the other reasons stay. */
const whyShown = (why: string) => why.split('·').map((w) => w.trim()).filter((w) => w && w !== 'Owner').join(' · ')
const MAX_FILES = 5
const MAX_BYTES = 10 * 1024 * 1024
const safeName = (n: string) => n.replace(/[^\w.\-]+/g, '_').slice(-120)

/**
 * Kinetic NVOCC (18 Dec): the same thread on a Kinetic NVOCC booking (public.bookings) with `record`. Its comments are saved under
 * table_name 'bookings' (SQL 1430), read with kl_booking_comments, and the people card lists who has commented. RKS passes `shipment` only, unchanged.
 */
export function CommentsView({ shipment, record, onCount }: { shipment?: FfShipment; record?: { table: 'bookings'; id: string | undefined }; onCount?: (n: number) => void }) {
  const table = record ? record.table : 'ff_shipments'
  const f = { dbId: record ? record.id : shipment?.dbId }
  const [rows, setRows] = useState<Comment[] | null>(null)
  const [people, setPeople] = useState<Person[] | null>(null)
  const [peopleMissing, setPeopleMissing] = useState(false)
  const [members, setMembers] = useState<Member[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  // 15 Dec: a file or screenshot can go with a comment (SQL 1142); pasting a screenshot into the box attaches it too
  const [files, setFiles] = useState<File[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const addFiles = (list: FileList | File[] | null) => {
    const add = Array.from(list ?? [])
    const big = add.filter((x) => x.size > MAX_BYTES)
    if (big.length) setMsg(`${big.map((x) => x.name).join(', ')} ${big.length === 1 ? 'is' : 'are'} over 10 MB and ${big.length === 1 ? 'was' : 'were'} left out.`)
    setFiles((cur) => [...cur, ...add.filter((x) => x.size <= MAX_BYTES)].slice(0, MAX_FILES))
  }

  // RKS motion 44: a comment that arrives after the first load (one just posted) rises into place; nothing moves on first load
  const knownIds = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<Set<string>>(() => new Set())
  const take = useCallback((list: Comment[]) => {
    const before = knownIds.current
    knownIds.current = new Set(list.map((c) => c.id))
    setFresh(before && motionOn() ? new Set(list.filter((c) => !before.has(c.id)).map((c) => c.id)) : new Set())
    setRows(list); onCount?.(list.length)
  }, [onCount])
  const load = useCallback(async () => {
    if (!f.dbId) return
    const r = table === 'bookings' ? await supabase.rpc('kl_booking_comments', { p_booking: f.dbId }) : await supabase.rpc('rks_booking_comments', { p_ff: f.dbId })
    if (!r.error) { take((r.data as Comment[]) ?? []); return }
    const cols: string = table === 'bookings' ? 'id, author_id, author_name, body, created_at, files' : 'id, author_id, author_name, body, created_at'
    const { data } = await supabase.from('record_comments').select(cols).eq('table_name', table).eq('record_id', f.dbId).order('created_at')
    take(((data as unknown as Omit<Comment, 'author_role'>[]) ?? []).map((c) => ({ ...c, author_role: null })))
  }, [f.dbId, take, table])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!f.dbId) return
    if (table === 'ff_shipments') void Promise.resolve(supabase.rpc('rks_booking_people', { p_ff: f.dbId })).then(({ data, error }) => { if (error) setPeopleMissing(true); else setPeople((data as Person[]) ?? []) })
    void Promise.resolve(supabase.rpc('mention_members')).then(({ data }) => setMembers((data as Member[]) ?? []), () => undefined)
  }, [f.dbId, table])
  // Kinetic NVOCC: the people card lists everyone who has commented on the booking
  useEffect(() => {
    if (table !== 'bookings' || !rows) return
    const seen = new Map<string, Person>()
    for (const c of rows) { const k = c.author_id ?? c.author_name ?? ''; if (k && !seen.has(k)) seen.set(k, { user_id: k, name: c.author_name ?? 'Staff', role: c.author_role, why: 'Commented' }) }
    setPeople([...seen.values()])
  }, [rows, table])

  const tail = MENTION_TAIL.exec(text)
  const suggestions = useMemo(() => (tail ? members.filter((m) => m.name.toLowerCase().startsWith(tail[1].toLowerCase()) && m.name.toLowerCase() !== tail[1].toLowerCase()).slice(0, 5) : []), [tail, members])
  const pick = (m: Member) => setText(text.replace(MENTION_TAIL, '@' + m.name + ' '))
  const mentioned = findMentions(text, members)

  const post = async () => {
    if ((!text.trim() && !files.length) || !f.dbId) return
    setBusy(true); setMsg('')
    let error: { message: string } | null = null
    if (files.length) {
      const tenant = (await supabase.rpc('auth_tenant_id')).data as string | null
      const stored: CFile[] = []
      for (const x of files) {
        const path = `${tenant}/${table}/${f.dbId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName(x.name)}`
        const up = await supabase.storage.from('comment-files').upload(path, x, { contentType: x.type || undefined, upsert: false })
        if (up.error) { error = { message: /bucket|not found/i.test(up.error.message) ? 'Attaching files needs the database update SQL 1142. Post the comment without the file for now.' : up.error.message }; break }
        stored.push({ path, name: x.name, type: x.type, size: x.size })
      }
      if (!error) {
        const r = await supabase.rpc('add_record_comment_files', { p_table: table, p_record: f.dbId, p_body: text.trim(), p_mentions: mentioned.map((m) => m.user_id), p_files: stored })
        if (r.error) error = { message: /add_record_comment_files|schema cache/i.test(r.error.message) ? 'Attaching files needs the database update SQL 1142. Post the comment without the file for now.' : r.error.message }
      }
    } else {
      const r = await supabase.rpc('add_record_comment', { p_table: table, p_record: f.dbId, p_body: text.trim(), p_mentions: mentioned.map((m) => m.user_id) })
      error = r.error && table === 'bookings' && /not available here|table_name_check/i.test(r.error.message) ? { message: 'Comments on NVOCC bookings need the database update SQL 1430. Nothing was posted.' } : r.error
    }
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg(mentioned.length ? `Posted. ${mentioned.map((m) => m.name).join(', ')} ${mentioned.length === 1 ? 'gets' : 'get'} a notification.` : 'Posted.')
    setText(''); setFiles([])
    await load()
  }
  const open = async (file: CFile) => {
    const { data, error } = await supabase.storage.from('comment-files').createSignedUrl(file.path, 120)
    if (error || !data?.signedUrl) { setMsg(error?.message ?? 'Could not open the file.'); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_280px]">
      <BkCard title="Comments" tag={rows && rows.length ? <span className="bk-caption">{rows.length}</span> : undefined}>
        {rows === null ? <p className="bk-caption">Loading</p> : rows.length === 0 ? <p className="bk-muted text-[13px]">No comments yet.</p> : (
          <ul className="bk-divide" data-testid="record-comments">
            {rows.map((c) => (
              <li key={c.id} className={`flex gap-3 py-3 ${fresh.has(c.id) ? 'm-rise' : ''}`}>
                <span className="bk-avatar" aria-hidden="true">{initials(c.author_name ?? 'S')}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px]">
                    <span className="font-semibold">{c.author_name ?? 'Staff'}</span>
                    {c.author_role && <span className="bk-caption"> · {staffLabel(c.author_role, true)}</span>}
                    <span className="bk-caption"> · {bkDateTime(c.created_at)}</span>
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px]">{c.body}</p>
                  {!!c.files?.length && (
                    <div className="mt-1 flex flex-wrap gap-2" data-testid="comment-files">
                      {c.files.map((x) => <button key={x.path} type="button" className="bk-chip bk-chip-outline inline-flex items-center gap-1" onClick={() => void open(x)}><Paperclip size={11} /> {x.name}</button>)}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="relative mt-3">
          <textarea className="bk-input" rows={3} placeholder="Write a comment. Type @ to mention a colleague. Paste a screenshot to attach it." value={text} onChange={(e) => setText(e.target.value)} aria-label="Comment" maxLength={4000}
            onPaste={(e) => { const imgs = Array.from(e.clipboardData.files ?? []); if (imgs.length) { e.preventDefault(); addFiles(imgs.map((x, i) => (x.name && x.name !== 'image.png' ? x : new File([x], `screenshot-${Date.now()}-${i + 1}.png`, { type: x.type || 'image/png' })))) } }} />
          {suggestions.length > 0 && (
            <ul className="bk-menu absolute left-0 z-10 mt-1 w-56" role="listbox">
              {suggestions.map((m) => <li key={m.user_id}><button type="button" className="bk-menu-item w-full text-left" onClick={() => pick(m)}>@{m.name}</button></li>)}
            </ul>
          )}
        </div>
        {files.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {files.map((x, i) => <span key={i} className="bk-chip bk-chip-outline inline-flex items-center gap-1"><Paperclip size={11} /> {x.name}<button type="button" aria-label={`Remove ${x.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={11} /></button></span>)}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={(!text.trim() && !files.length) || busy} onClick={() => void post()}>{busy ? 'Posting' : 'Post comment'}</button>
          <input ref={picker} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm inline-flex items-center gap-1" disabled={busy || files.length >= MAX_FILES} onClick={() => picker.current?.click()} data-testid="comment-attach"><Paperclip size={13} /> Attach file</button>
          {mentioned.length > 0 && <span className="bk-caption">Notifies {mentioned.map((m) => m.name).join(', ')}</span>}
          {msg && <span className="bk-caption" role="status">{msg}</span>}
        </div>
      </BkCard>

      <BkCard title="People on this booking">
        {peopleMissing ? <p className="bk-caption">The list of people on this booking is not available yet.</p>
          : people === null ? <p className="bk-caption">Loading</p>
          : people.length === 0 ? <p className="bk-caption">No one has worked on this booking yet.</p>
          : (
            <ul className="space-y-2">
              {people.map((p) => (
                <li key={`${p.why}-${p.user_id}`} className="flex items-center gap-2 text-[12px]">
                  <span className="bk-avatar" aria-hidden="true">{initials(p.name)}</span>
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {whyShown(p.why) && <span className="bk-role max-w-[60%] truncate" title={whyShown(p.why)}>{whyShown(p.why)}</span>}
                </li>
              ))}
            </ul>
          )}
        <p className="bk-caption mt-3">Mention anyone with @ to notify them.</p>
      </BkCard>
    </div>
  )
}
