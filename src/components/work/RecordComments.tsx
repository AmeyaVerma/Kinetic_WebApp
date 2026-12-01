import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '../ui/Button'
import { Textarea } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

/**
 * E1.10: comments with @mentions on a booking, invoice or SOA month. Type @ and a name to mention a colleague; the server notifies each person mentioned.
 * Comments cannot be edited or deleted (they are part of the record's trail). Staff only; customers and agents never see them.
 */
export interface Member { user_id: string; name: string }
interface Comment { id: string; author_name: string | null; body: string; created_at: string }

/** Mentions found in a comment: every member whose full name follows an @. Longest names first so "Ann Lee" wins over "Ann". */
export function findMentions(body: string, members: Member[]): Member[] {
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const hit = (n: string) => new RegExp('@' + esc(n) + '(?![\\p{L}])', 'iu').test(body)
  const found = members.filter((m) => hit(m.name))
  return found.filter((m) => !found.some((o) => o !== m && o.name.length > m.name.length && o.name.toLowerCase().startsWith(m.name.toLowerCase())))
}

export function RecordComments({ table, recordId }: { table: 'ff_shipments' | 'invoices' | 'soa_months'; recordId: string }) {
  const [rows, setRows] = useState<Comment[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [text, setText] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('record_comments').select('id, author_name, body, created_at').eq('table_name', table).eq('record_id', recordId).order('created_at')
    setRows((data as Comment[]) ?? [])
  }, [table, recordId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { void Promise.resolve(supabase.rpc('mention_members')).then(({ data }) => setMembers((data as Member[]) ?? []), () => undefined) }, [])

  const tail = /@([\p{L}][\p{L} .'-]*)$/u.exec(text)
  const suggestions = useMemo(() => (tail ? members.filter((m) => m.name.toLowerCase().startsWith(tail[1].toLowerCase()) && m.name.toLowerCase() !== tail[1].toLowerCase()).slice(0, 5) : []), [tail, members])
  const pick = (m: Member) => setText(text.replace(/@([\p{L}][\p{L} .'-]*)$/u, '@' + m.name + ' '))
  const post = async () => {
    if (!text.trim()) return
    setMsg('')
    const { error } = await supabase.rpc('add_record_comment', { p_table: table, p_record: recordId, p_body: text.trim(), p_mentions: findMentions(text, members).map((m) => m.user_id) })
    if (error) return setMsg(error.message)
    setText(''); await load()
  }
  return (
    <div className="space-y-3" data-testid="record-comments">
      <ul className="space-y-2">
        {rows.length === 0 && <li className="text-sm text-muted">No comments yet.</li>}
        {rows.map((c) => (
          <li key={c.id} className="rounded-btn border border-line bg-surface-2 px-3 py-2">
            <p className="text-[11px] text-muted">{c.author_name ?? 'Staff'} · {fmtDateTime(c.created_at)}</p>
            <p className="whitespace-pre-wrap text-sm text-heading">{c.body}</p>
          </li>
        ))}
      </ul>
      <div className="relative">
        <Textarea rows={2} placeholder="Write a comment. Type @ to mention a colleague." value={text} onChange={(e) => setText(e.target.value)} />
        {suggestions.length > 0 && (
          <ul className="absolute left-0 z-10 mt-1 w-56 rounded-btn border border-line bg-surface p-1 shadow-card">
            {suggestions.map((m) => <li key={m.user_id}><button type="button" className="w-full rounded px-2 py-1 text-left text-xs hover:bg-surface-2" onClick={() => pick(m)}>@{m.name}</button></li>)}
          </ul>
        )}
      </div>
      {msg && <p className="text-xs text-red-600">{msg}</p>}
      <Button size="sm" disabled={!text.trim()} className="disabled:opacity-50" onClick={() => void post()}>Post comment</Button>
    </div>
  )
}
