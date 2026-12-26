import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Card, CardHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Field, Select, TextInput, Textarea } from '../../components/ui/Field'
import { DateInput } from '../../components/ui/DateInput'
import { Loading } from '../../components/ui/Loading'
import { missingFn, SI_PAPER } from '../../components/portalShell/portalApi'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { AcceptPaper } from './AcceptPaper'
import type { PaperAsk } from './paperRules'

/**
 * Staff side of "Document asked from you" (pack section 10, KC08, R06, KA08; SQL 1213). Staff pick a customer or agent
 * with a portal login, optionally one of their bookings (Kinetic) or shipments (RKS), name the document and a date.
 * staff_ask_document opens a request thread with the ask as its first message and alerts the portal (document_asked).
 * The customer replies there with the file, which marks the ask Sent; staff then mark it Received (Done) or cancel it.
 */
interface Owner { portal_kind: 'customer' | 'agent'; owner_id: string; name: string }
interface OwnerRef { ref_id: string; ref: string }
interface StaffAsk extends Pick<PaperAsk, 'form' | 'kind' | 'record_id' | 'current'> {
  id: string; thread_id: string; portal_kind: 'customer' | 'agent'; owner_name: string | null; doc_type: string; ref: string | null
  due_on: string | null; status: 'Open' | 'Sent' | 'Done' | 'Cancelled'; asked_by_name: string | null; created_at: string; answered_at: string | null
}
const NOT_ON = 'Asking for documents is not switched on yet (SQL 1213).'
const COMMON = ['Commercial invoice', 'Packing list', 'Shipping bill', 'MSDS', 'DG declaration', 'KYC papers', 'Letter of authority', 'VGM']
const STATUS_LABEL: Record<StaffAsk['status'], string> = { Open: 'Waiting for them', Sent: 'File sent, check it', Done: 'Received', Cancelled: 'Cancelled' }
const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')

export function StaffDocAsks({ onOpenThread }: { onOpenThread: (threadId: string, closed: boolean) => void }) {
  const [asks, setAsks] = useState<StaffAsk[] | null>(null)
  const [show, setShow] = useBackState<'open' | 'all'>('staff-doc-asks.show', 'open')
  const [err, setErr] = useState('')
  // Kinetic (SQL 3822): a paper is checked here and goes on the booking from here
  const rules = useFeature('portal_rules'), kind = useCompanyKind()
  const checks = rules && kind === 'kinetic'
  const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('staff_doc_asks')
    if (error) { setErr(missingFn(error.message) ? NOT_ON : error.message); setAsks([]); return }
    setErr(''); setAsks((data ?? []) as StaffAsk[])
  }, [])
  useEffect(() => { void load() }, [load])
  const set = async (id: string, status: 'Open' | 'Done' | 'Cancelled') => {
    const { error } = await supabase.rpc('staff_doc_ask_set', { p_ask: id, p_status: status })
    if (error) setErr(error.message); else void load()
  }
  const reject = async (a: StaffAsk) => {
    const why = window.prompt(`What is wrong with the ${a.doc_type}? ${a.owner_name ?? 'They'} will see this and send it again.`)?.trim()
    if (!why) return
    const { error } = await supabase.rpc('staff_doc_ask_reject', { p_ask: a.id, p_reason: why })
    if (error) setErr(missingFn(error.message) ? 'Rejecting is not switched on yet (SQL 3803).' : error.message); else void load()
  }
  const shown = (asks ?? []).filter((a) => show === 'all' || a.status === 'Open' || a.status === 'Sent')
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <AskForm si={checks} onAsked={() => void load()} />
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-2 p-4 pb-2">
          <CardHeader title="Documents asked and sent" />
          <div className="flex gap-1">
            <Button variant={show === 'open' ? 'primary' : 'secondary'} onClick={() => setShow('open')}>Waiting</Button>
            <Button variant={show === 'all' ? 'primary' : 'secondary'} onClick={() => setShow('all')}>All</Button>
          </div>
        </div>
        {err && <p className="px-4 text-fs-caption text-danger" role="alert">{err}</p>}
        {!asks ? <Loading /> : shown.length === 0 ? <p className="px-5 py-8 text-center text-fs-body text-text-muted">Nothing {show === 'open' ? 'is waiting' : 'has been asked yet'}.</p> : (
          <ul className="divide-y divide-border">
            {shown.map((a) => (
              <li key={a.id} className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-fs-body font-semibold text-text">{a.doc_type}{a.ref ? <span className="font-mono font-normal text-text-muted"> · {a.ref}</span> : null}</p>
                    <p className="text-fs-caption text-text-muted">{a.owner_name ?? ''}{a.portal_kind === 'agent' ? ' (agent)' : ''} · {a.asked_by_name === 'Customer' ? `sent by the customer ${day(a.created_at)}` : `asked ${day(a.created_at)}${a.asked_by_name ? ` by ${a.asked_by_name}` : ''}`}{a.due_on ? ` · by ${day(a.due_on)}` : ''}</p>
                    <p className={`text-fs-caption font-medium ${a.status === 'Sent' ? 'text-accent' : a.status === 'Open' ? 'text-chip-customs-fg' : 'text-text-muted'}`}>{a.status === 'Sent' && a.form ? 'Form sent, check it' : STATUS_LABEL[a.status]}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => onOpenThread(a.thread_id, a.status === 'Done' || a.status === 'Cancelled')}>Open request</Button>
                    {checks && a.kind && a.status === 'Sent' && open !== a.id && <Button size="sm" onClick={() => setOpen(a.id)}>Check</Button>}
                    {(a.status === 'Open' || a.status === 'Sent') && !(checks && a.kind && a.status === 'Sent') && <Button size="sm" onClick={() => void set(a.id, 'Done')}>{a.status === 'Sent' ? 'Accept' : 'Mark received'}</Button>}
                    {a.status === 'Sent' && <Button size="sm" variant="secondary" onClick={() => void reject(a)}>Reject</Button>}
                    {(a.status === 'Open' || a.status === 'Sent') && <Button size="sm" variant="secondary" onClick={() => void set(a.id, 'Cancelled')}>Cancel</Button>}
                    {(a.status === 'Done' || a.status === 'Cancelled') && <Button size="sm" variant="secondary" onClick={() => void set(a.id, 'Open')}>Reopen</Button>}
                  </div>
                </div>
                {checks && open === a.id && a.status === 'Sent' && <AcceptPaper ask={a} onDone={() => { setOpen(null); void load() }} onClose={() => setOpen(null)} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

function AskForm({ si, onAsked }: { /** Kinetic: the SI is a form on the portal */ si: boolean; onAsked: () => void }) {
  const [owners, setOwners] = useState<Owner[] | null>(null)
  const [owner, setOwner] = useState('')
  const [refs, setRefs] = useState<OwnerRef[]>([])
  const [ref, setRef] = useState('')
  const [doc, setDoc] = useState('')
  const [note, setNote] = useState('')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => {
    void supabase.rpc('staff_portal_owners').then(({ data, error }) => {
      if (error) { setMsg({ ok: false, text: missingFn(error.message) ? NOT_ON : error.message }); setOwners([]); return }
      setOwners((data ?? []) as Owner[])
    })
  }, [])
  const picked = (owners ?? []).find((o) => `${o.portal_kind}:${o.owner_id}` === owner) ?? null
  useEffect(() => {
    setRef(''); setRefs([])
    const [kind, id] = owner.split(':')
    if (!kind || !id) return
    let live = true
    void supabase.rpc('staff_portal_owner_refs', { p_kind: kind, p_owner: id }).then(({ data }) => { if (live) setRefs((data ?? []) as OwnerRef[]) })
    return () => { live = false }
  }, [owner])
  const send = async () => {
    if (!picked) return
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc('staff_ask_document', {
      p_kind: picked.portal_kind, p_owner: picked.owner_id, p_ref_id: ref || null, p_doc_type: doc.trim(), p_note: note.trim() || null, p_due: due || null,
    })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: missingFn(error.message) ? NOT_ON : error.message }); return }
    setMsg({ ok: true, text: `Asked ${picked.name} for the ${doc.trim()}. They get an alert and can reply with the file.` })
    setDoc(''); setNote(''); setDue(''); onAsked()
  }
  return (
    <Card className="p-4">
      <CardHeader title="Ask for a document" />
      {!owners ? <Loading /> : (
        <div className="mt-3 space-y-3">
          <Field label="Customer or agent" required>
            <Select value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">Pick who to ask</option>
              {owners.map((o) => <option key={`${o.portal_kind}:${o.owner_id}`} value={`${o.portal_kind}:${o.owner_id}`}>{o.name}{o.portal_kind === 'agent' ? ' (agent)' : ''}</option>)}
            </Select>
          </Field>
          <Field label="Booking or shipment">
            <Select value={ref} onChange={(e) => setRef(e.target.value)} disabled={!picked}>
              <option value="">General, not for one booking</option>
              {refs.map((r) => <option key={r.ref_id} value={r.ref_id}>{r.ref}</option>)}
            </Select>
          </Field>
          <Field label="Document" required>
            <TextInput value={doc} maxLength={80} list="ask-doc-types" onChange={(e) => setDoc(e.target.value)} placeholder="For example: Packing list" />
            <datalist id="ask-doc-types">{(si ? [SI_PAPER, ...COMMON] : COMMON).map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Send by"><DateInput value={due} onChange={setDue} aria-label="Send by" /></Field>
          <Field label="Note to them"><Textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Leave empty for a standard message" /></Field>
          {msg && <p className={`text-fs-caption ${msg.ok ? 'text-success' : 'text-danger'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
          <Button disabled={busy || !picked || doc.trim().length < 2} onClick={() => void send()}>{busy ? 'Asking…' : 'Ask for it'}</Button>
        </div>
      )}
    </Card>
  )
}
