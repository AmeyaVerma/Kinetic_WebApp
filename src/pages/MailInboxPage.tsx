import { useBackState } from '../lib/backState'
import { HeroTitle } from '../components/ui/HeroTitle'
import { useCallback, useEffect, useState } from 'react'
import { fillContainerSlots } from '../lib/containerSlots'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient'
import { useAccess } from '../lib/access'
import { fmtDateTime } from '../lib/dates'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Loading } from '../components/ui/Loading'
import { Select, TextInput } from '../components/ui/Field'
import { readText, suggest, type Suggestions } from '../lib/docRead'
import { uploadFiles, SLOTS, slotLabel, type SlotKey } from '../lib/ffDocs'

interface Mail { id: string; from_addr: string | null; subject: string | null; received_at: string | null; body_text: string | null; ff_shipment_id: string | null; matched: boolean; attachments: unknown[] }
interface Bk { id: string; ref: string; customer_name: string | null }

/**
 * A13 (10 Dec spec): Mail and documents. (1) Mails forwarded to the company mailbox: matched by the booking number in the subject, or listed here as "Mail not matched"
 * (also on the Warning tab) until a person matches them. (2) Document reader: drop a BL, DO, arrival notice or line invoice; free reading suggests container numbers,
 * booking and BL numbers, vessels and dates; a person ticks what to save. Nothing is saved without a click.
 * The mailbox job is built but stays OFF until Ameya has entered the mailbox login himself and chosen how often it runs.
 */
export function MailInboxPage() {
  const access = useAccess()
  const canView = access.can('mail.inbox.view'), canUse = access.can('mail.inbox.use')
  const [tab, setTab] = useBackState<'mails' | 'reader'>('mail-inbox-page.tab', 'mails')
  if (!access.loaded) return <Loading />
  if (!canView) return <p className="text-sm text-muted">You do not have the tick for the mail inbox. Ask an Admin.</p>
  return (
    <div className="space-y-5">
      <HeroTitle><div><h1 className="text-2xl font-bold">Mail and documents</h1><p className="mt-1 text-sm text-muted">Forward a mail to the company mailbox with the booking number in the subject, or drop a document to read it. The ERP only suggests; you confirm.</p></div></HeroTitle>
      <div className="flex gap-2">{(['mails', 'reader'] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-btn border px-3 py-1.5 text-sm ${tab === t ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-line text-muted'}`}>{t === 'mails' ? 'Mails' : 'Document reader'}</button>)}</div>
      {tab === 'mails' ? <Mails canUse={canUse} /> : <Reader canUse={canUse} />}
    </div>
  )
}

function Mails({ canUse }: { canUse: boolean }) {
  const [rows, setRows] = useState<Mail[] | null>(null)
  const [msg, setMsg] = useState('')
  const [pick, setPick] = useState<Record<string, string>>({})
  const [q, setQ] = useBackState('mail-inbox-page.q', '')
  const [cands, setCands] = useState<Bk[]>([])
  const load = useCallback(async () => { const { data } = await supabase.from('rks_mail_inbox').select('id, from_addr, subject, received_at, body_text, ff_shipment_id, matched, attachments').order('received_at', { ascending: false }).limit(200); setRows((data as Mail[]) ?? []) }, [])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (q.trim().length < 3) { setCands([]); return }
    const t = setTimeout(() => { void supabase.from('ff_shipments').select('id, ref, customer_name').is('deleted_at', null).ilike('ref', `%${q.trim()}%`).limit(8).then(({ data }) => setCands((data as Bk[]) ?? [])) }, 200)
    return () => clearTimeout(t)
  }, [q])
  const checkNow = async () => {
    setMsg('')
    const { data: s } = await supabase.auth.getSession()
    try {
      const r = await fetch('/api/mail-check', { method: 'POST', signal: AbortSignal.timeout(60_000), headers: { Authorization: `Bearer ${s.session?.access_token ?? ''}` } })
      const j = (await r.json().catch(() => ({}))) as { configured?: boolean; read?: number; message?: string }
      setMsg(r.status === 404 || j.configured === false ? 'Waiting for Ameya: the mailbox login has not been entered yet, so no mail is read.' : j.message ?? `Checked: ${j.read ?? 0} new mail(s).`)
    } catch { setMsg('Waiting for Ameya: the mailbox job is not switched on yet.') }
    await load()
  }
  const match = async (m: Mail) => { const ff = pick[m.id]; if (!ff) return; const { error } = await supabase.rpc('rks_mail_match', { p_mail: m.id, p_ff: ff }); setMsg(error ? error.message : 'Matched and noted in the booking History.'); await load() }
  if (!rows) return <Loading />
  const unmatched = rows.filter((m) => !m.matched)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" onClick={() => void checkNow()}>Check mail now</Button>
        <span className="text-xs text-muted">Mailbox: system@rks-global.com · {unmatched.length} not matched · reading is waiting for Ameya to enter the mailbox login</span>
      </div>
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs">{msg}</p>}
      <Card className="overflow-hidden p-0">
        {rows.length === 0 ? <p className="px-5 py-8 text-center text-sm text-muted">No mail yet.</p> : (
          <ul className="divide-y divide-line">{rows.map((m) => (
            <li key={m.id} className="px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium text-heading">{m.subject || '(no subject)'}</span>
                {m.matched ? <Link className="rounded-badge bg-[#DCFCE7] px-2 py-0.5 text-[11px] text-[#166534]" to={`/freight/${m.ff_shipment_id}?tab=history`}>Attached to a booking</Link> : <span className="rounded-badge bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#92400E]">Mail not matched</span>}
                <span className="ml-auto text-xs text-muted">{m.from_addr} · {m.received_at ? fmtDateTime(m.received_at) : ''}</span></div>
              {!m.matched && canUse && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <TextInput className="max-w-[14rem]" placeholder="Find the booking number" value={q} onChange={(e) => setQ(e.target.value)} />
                  <Select className="max-w-[18rem]" value={pick[m.id] ?? ''} onChange={(e) => setPick((p) => ({ ...p, [m.id]: e.target.value }))}><option value="">Choose booking…</option>{cands.map((c) => <option key={c.id} value={c.id}>{c.ref} {c.customer_name ?? ''}</option>)}</Select>
                  <Button size="sm" disabled={!pick[m.id]} onClick={() => void match(m)}>Match</Button>
                </div>)}
            </li>))}</ul>)}
      </Card>
    </div>
  )
}

function Reader({ canUse }: { canUse: boolean }) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [method, setMethod] = useState('')
  const [sg, setSg] = useState<Suggestions | null>(null)
  const [tick, setTick] = useState<Record<string, boolean>>({})
  const [q, setQ] = useBackState('mail-inbox-page.q2', '')
  const [cands, setCands] = useState<Bk[]>([])
  const [ff, setFf] = useState('')
  const [slot, setSlot] = useState<SlotKey | ''>('')
  const [msg, setMsg] = useState('')
  useEffect(() => { if (sg?.bookings.length) { void supabase.from('ff_shipments').select('id, ref, customer_name').in('ref', sg.bookings).then(({ data }) => { const d = (data as Bk[]) ?? []; setCands(d); if (d[0]) setFf(d[0].id) }) } }, [sg])
  useEffect(() => {
    if (q.trim().length < 3) return
    const t = setTimeout(() => { void supabase.from('ff_shipments').select('id, ref, customer_name').is('deleted_at', null).ilike('ref', `%${q.trim()}%`).limit(8).then(({ data }) => setCands((c) => [...((data as Bk[]) ?? []), ...c.filter((x) => x.id === ff)])) }, 200)
    return () => clearTimeout(t)
  }, [q]) // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (f: File) => {
    setFile(f); setErr(''); setSg(null); setMsg(''); setTick({}); setBusy('Reading…')
    try { const r = await readText(f, setBusy); setMethod(r.method); setSg(await suggest(r.text)) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not read this file.') } finally { setBusy('') }
  }
  const save = async () => {
    if (!ff || !file) return
    const chosen = (sg?.containers ?? []).filter((c) => tick[`c:${c.no}`])
    const out: string[] = []
    if (chosen.length) {
      // numbers go into the booking's blank container slots first (booked count × type, numbered later)
      const r = await fillContainerSlots(ff, chosen.map((c) => ({ no: c.no })))
      if (r.error) out.push(r.error)
      else if (r.filled + r.added === 0) out.push('containers already on the booking')
      else out.push([r.filled && `${r.filled} container number(s) filled in`, r.added && `${r.added} container(s) added`].filter(Boolean).join(', '))
    }
    if (slot) { const e = await uploadFiles(ff, slot as SlotKey, [file]); out.push(e ?? `file filed under ${slotLabel(slot as SlotKey, null)}`) }
    setMsg(out.length ? `${out.join('; ')}.` : 'Nothing ticked.')
  }
  return (
    <Card className="space-y-4 p-5">
      <label className="flex cursor-pointer flex-col items-center gap-1 rounded-card border-2 border-dashed border-line px-4 py-8 text-center text-sm text-muted hover:bg-surface-2">
        Drop or choose a BL, DO, arrival notice or line invoice (PDF, JPG, PNG)
        <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(f) }} />
        {file && <span className="font-medium text-heading">{file.name}</span>}
      </label>
      {busy && <p className="text-sm text-muted">{busy}</p>}
      {err && <p className="text-sm text-accent-coral">{err}</p>}
      {sg && (
        <div className="space-y-3 text-sm">
          <p className="text-xs text-muted">Read by {method}. Free reading is less accurate on poor scans and cannot pick out shipper, consignee or free text; type those by hand. These are suggestions only.</p>
          <Group title="Container numbers">{sg.containers.length === 0 ? <None /> : sg.containers.map((c) => <label key={c.no} className="flex items-center gap-2"><input type="checkbox" disabled={!canUse} className="accent-primary" checked={!!tick[`c:${c.no}`]} onChange={(e) => setTick((t) => ({ ...t, [`c:${c.no}`]: e.target.checked }))} /><span className="font-mono">{c.no}</span><span className={c.valid ? 'text-[11px] text-[#166534]' : 'text-[11px] text-[#B91C1C]'}>{c.valid ? 'check digit OK' : 'check digit does not match ISO 6346, check by eye'}</span></label>)}</Group>
          <Group title="Booking numbers">{sg.bookings.length === 0 ? <None /> : sg.bookings.map((b) => <span key={b} className="font-mono">{b}</span>)}</Group>
          <Group title="BL numbers (copy by hand)">{sg.bls.length === 0 ? <None /> : sg.bls.map((b) => <span key={b} className="font-mono">{b}</span>)}</Group>
          <Group title="Vessels from the Vessels master (copy by hand)">{sg.vessels.length === 0 ? <None /> : sg.vessels.map((v) => <span key={v.id}>{v.name}</span>)}</Group>
          <Group title="Dates (copy by hand)">{sg.dates.length === 0 ? <None /> : sg.dates.map((d) => <span key={d} className="font-mono">{d}</span>)}</Group>
          {canUse && (
            <div className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
              <TextInput className="max-w-[14rem]" placeholder="Find booking number" value={q} onChange={(e) => setQ(e.target.value)} />
              <Select className="max-w-[18rem]" value={ff} onChange={(e) => setFf(e.target.value)}><option value="">Booking…</option>{cands.map((c) => <option key={c.id} value={c.id}>{c.ref} {c.customer_name ?? ''}</option>)}</Select>
              <Select className="max-w-[14rem]" value={slot} onChange={(e) => setSlot(e.target.value as SlotKey | '')}><option value="">Do not file the document</option>{SLOTS.filter((s) => !s.internal).map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</Select>
              <Button size="sm" disabled={!ff} onClick={() => void save()}>Save what I ticked</Button>
            </div>)}
          {msg && <p className="text-xs text-body">{msg}</p>}
        </div>
      )}
    </Card>
  )
}
const Group = ({ title, children }: { title: string; children: React.ReactNode }) => <div><p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</p><div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-4">{children}</div></div>
const None = () => <span className="text-muted">none found</span>
