import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { staffLabel } from '../../lib/rbac'
import type { FfShipment } from '../../lib/types'
import { BkCard, bkDateTime, initials } from './ui'

interface Comment { id: string; author_id: string | null; author_name: string | null; author_role: string | null; body: string; created_at: string }
interface Member { user_id: string; name: string }
interface Person { user_id: string; name: string; role: string | null; why: string }

const MENTION_TAIL = /@([\p{L}][\p{L} .'-]*)$/u
const findMentions = (text: string, members: Member[]) => members.filter((m) => text.includes('@' + m.name))

/**
 * 15 Comments (T3). A thread with name, role and time. Typing @ offers colleagues; posting notifies everyone mentioned (the
 * server's add_record_comment). People on this booking: the owner, everyone who acted on it (0810) and Accounts. No sales owner. Roles and people need 0624;
 * until then the thread shows without roles and the people card says so.
 */
export function CommentsView({ shipment: f }: { shipment: FfShipment }) {
  const [rows, setRows] = useState<Comment[] | null>(null)
  const [people, setPeople] = useState<Person[] | null>(null)
  const [peopleMissing, setPeopleMissing] = useState(false)
  const [members, setMembers] = useState<Member[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    if (!f.dbId) return
    const r = await supabase.rpc('rks_booking_comments', { p_ff: f.dbId })
    if (!r.error) { setRows((r.data as Comment[]) ?? []); return }
    const { data } = await supabase.from('record_comments').select('id, author_id, author_name, body, created_at').eq('table_name', 'ff_shipments').eq('record_id', f.dbId).order('created_at')
    setRows(((data as Omit<Comment, 'author_role'>[]) ?? []).map((c) => ({ ...c, author_role: null })))
  }, [f.dbId])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!f.dbId) return
    void Promise.resolve(supabase.rpc('rks_booking_people', { p_ff: f.dbId })).then(({ data, error }) => { if (error) setPeopleMissing(true); else setPeople((data as Person[]) ?? []) })
    void Promise.resolve(supabase.rpc('mention_members')).then(({ data }) => setMembers((data as Member[]) ?? []), () => undefined)
  }, [f.dbId])

  const tail = MENTION_TAIL.exec(text)
  const suggestions = useMemo(() => (tail ? members.filter((m) => m.name.toLowerCase().startsWith(tail[1].toLowerCase()) && m.name.toLowerCase() !== tail[1].toLowerCase()).slice(0, 5) : []), [tail, members])
  const pick = (m: Member) => setText(text.replace(MENTION_TAIL, '@' + m.name + ' '))
  const mentioned = findMentions(text, members)

  const post = async () => {
    if (!text.trim() || !f.dbId) return
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('add_record_comment', { p_table: 'ff_shipments', p_record: f.dbId, p_body: text.trim(), p_mentions: mentioned.map((m) => m.user_id) })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg(mentioned.length ? `Posted. ${mentioned.map((m) => m.name).join(', ')} ${mentioned.length === 1 ? 'gets' : 'get'} a notification.` : 'Posted.')
    setText('')
    await load()
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_280px]">
      <BkCard title="Comments" tag={rows ? <span className="bk-caption">{rows.length}</span> : undefined}>
        {rows === null ? <p className="bk-caption">Loading</p> : rows.length === 0 ? <p className="bk-muted text-[13px]">No comments yet.</p> : (
          <ul className="bk-divide" data-testid="record-comments">
            {rows.map((c) => (
              <li key={c.id} className="flex gap-3 py-3">
                <span className="bk-avatar" aria-hidden="true">{initials(c.author_name ?? 'S')}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px]">
                    <span className="font-semibold">{c.author_name ?? 'Staff'}</span>
                    {c.author_role && <span className="bk-caption"> · {staffLabel(c.author_role, true)}</span>}
                    <span className="bk-caption"> · {bkDateTime(c.created_at)}</span>
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px]">{c.body}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="relative mt-3">
          <textarea className="bk-input" rows={3} placeholder="Write a comment. Type @ to mention a colleague." value={text} onChange={(e) => setText(e.target.value)} aria-label="Comment" maxLength={4000} />
          {suggestions.length > 0 && (
            <ul className="bk-menu absolute left-0 z-10 mt-1 w-56" role="listbox">
              {suggestions.map((m) => <li key={m.user_id}><button type="button" className="bk-menu-item w-full text-left" onClick={() => pick(m)}>@{m.name}</button></li>)}
            </ul>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={!text.trim() || busy} onClick={() => void post()}>{busy ? 'Posting' : 'Post comment'}</button>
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
                  <span className="bk-role max-w-[60%] truncate" title={p.why}>{p.why}</span>
                </li>
              ))}
            </ul>
          )}
        <p className="bk-caption mt-3">Mention anyone with @ to notify them.</p>
      </BkCard>
    </div>
  )
}
