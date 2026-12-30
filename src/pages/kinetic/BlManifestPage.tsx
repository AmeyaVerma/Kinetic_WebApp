import { useViewCount } from '../../components/list/SaveView'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { ReadFailed } from '../../components/ui/ReadFailed'
import { Chip, type ChipVariant } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { CsvButton } from '../../components/ui/CsvButton'
import { DateInput } from '../../components/ui/DateInput'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { igmDateNote, igmDateProblem, igmNoProblem } from '../../lib/igmDue'
import { todayIst } from './klHomeData'
import { useCurrentUser } from '../../store/useAuthStore'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { useDataStore } from '../../store/useDataStore'
import {
  BL_STAGE_LABEL, blStage, decideRelease, igmRows, klRpc, loadKlBls, loadPendingChanges, printLabel,
  type BlChange, type BlStage, type KlBl,
} from './klRelease'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { useBackState } from '../../lib/backState'
import { KlSurrenderTracker } from '../../components/kinetic/KlSurrenderTracker'

/**
 * K14 BL and manifest. Every House BL of Kinetic's NVOCC bookings in one place, by where it stands: drafts, with the
 * customer, agent change asked, approved, released, and the house manifests. BLs are still made and printed on the
 * booking's Documents tab (main's document engine); this page lists them, takes agent change requests to a decision,
 * and tracks the house IGM. Release waits for payment or an Admin approval (1006).
 */
type Tab = Exclude<BlStage, 'cancelled'> | 'surrendered' | 'manifests'
const STAGE_CHIP: Record<BlStage, ChipVariant> = { draft: 'booked', customer: 'hold', change: 'transit', approved: 'delivered', released: 'arrived', cancelled: 'arrived' }
// 2460: Surrendered sits after Released (Siddharth 21 Dec, the surrender tracker)
const TABS: Tab[] = ['draft', 'customer', 'change', 'approved', 'released', 'surrendered', 'manifests']

export function BlManifestPage() {
  const admin = useIsAdminView()
  const { can } = useAccess()
  const mayEdit = admin || can('kb.documents.use') || can('kl.do_desk.use')
  const [bls, setBls] = useState<KlBl[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [changes, setChanges] = useState<BlChange[]>([])
  const [gate, setGate] = useState<Record<string, string | null>>({})
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<Tab>(useInTab() ? 'sub' : 'tab', 'draft', (v) => (TABS as string[]).includes(v))
  const [q, setQ] = useBackState('kl-bl.q', '')
  const [pick, setPick] = useState<string | null>(null)
  const [draftOpen, setDraftOpen] = useState(false)

  const load = useCallback(async () => {
    const [b, c] = await Promise.all([loadKlBls(), loadPendingChanges()])
    setError(b.error)
    if (b.error) { setBls((o) => (o?.length ? o : null)); return } // not read: what was read before stays, and nothing is called empty
    setBls(b.bls); setChanges(c)
    // The Release column: ask the server once per booking with an approved HBL
    const ids = [...new Set(b.bls.filter((x) => x.role === 'House' && x.status === 'Issued').map((x) => x.bookingId))]
    const out: Record<string, string | null> = {}
    await Promise.all(ids.map(async (id) => { const r = await klRpc('kl_release_problem', { p_booking: id }); out[id] = r.missing || r.error ? 'unknown' : (r.data as string | null) }))
    setGate(out)
  }, [])
  useEffect(() => { void load() }, [load])

  // Bug 25: bookings that already have a live house BL, so the new-draft picker offers the others first
  const withHbl = useMemo(() => new Set((bls ?? []).filter((b) => b.role === 'House' && b.status !== 'Cancelled').map((b) => b.bookingRef)), [bls])
  const changeBl = useMemo(() => new Set(changes.map((c) => c.blId)), [changes])
  const house = useMemo(() => (bls ?? []).filter((b) => b.role === 'House' && b.status !== 'Cancelled'), [bls])
  const staged = useMemo(() => house.map((b) => ({ b, stage: blStage(b, changeBl.has(b.id)) })), [house, changeBl])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const s of staged) c[s.stage] = (c[s.stage] ?? 0) + 1
    return c
  }, [staged])
  const manifests = useMemo(() => {
    // One house manifest per import vessel call: the HBLs on the same vessel and port
    const m = new Map<string, KlBl[]>()
    for (const b of house) if (b.direction === 'Import' && b.status !== 'Draft') {
      const k = `${b.vessel ?? 'Vessel not set'}|${b.pod ?? ''}`
      m.set(k, [...(m.get(k) ?? []), b])
    }
    return [...m.entries()].map(([k, list]) => ({ key: k, vessel: k.split('|')[0], pod: k.split('|')[1], eta: list[0].eta, bls: list }))
  }, [house])
  // Badge on Surrendered: telex release BLs issued or released (Originals collected back show inside the tracker)
  const surrenderedCount = useMemo(() => house.filter((b) => b.blType === 'Surrender' && (b.status === 'Issued' || b.status === 'Released')).length, [house])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return staged.filter((x) => (x.stage as string) === tab && (!s || [x.b.blNumber ?? '', x.b.bookingRef, x.b.customer ?? '', x.b.vessel ?? ''].some((v) => v.toLowerCase().includes(s))))
  }, [staged, tab, q])
  useViewCount(shown.length)

  const release = (b: KlBl, stage: BlStage) => {
    if (stage === 'released') return 'Released'
    if (stage !== 'approved') return 'Locked'
    const g = gate[b.bookingId]
    if (g === undefined) return '…'
    // sweep 33: when the server cannot say (check not switched on, or it failed) the column says so instead of 'Waits payment'
    if (g === 'unknown') return 'Unknown'
    return g === null ? 'Ready to release' : 'Waits payment'
  }
  const pickedChange = changes.find((c) => c.id === pick) ?? (tab === 'change' ? changes[0] : undefined) ?? null
  const csvRows = shown.map(({ b, stage }) => ({
    'HBL no': b.blNumber ?? '', Booking: b.bookingRef, Customer: b.customer ?? '', Vessel: b.vessel ?? '', Version: `v${b.version}`, Print: printLabel(b), Status: BL_STAGE_LABEL[stage],
  }))

  return (
    <div className="space-y-5">
      <PageHeader title="BL and manifest" subtitle="Every HBL is issued from Mumbai · agents ask for changes, Kinetic issues the new version"
        actions={mayEdit ? <Button onClick={() => setDraftOpen(true)}>New HBL draft</Button> : undefined} />
      <NewDraftDialog open={draftOpen} onClose={() => setDraftOpen(false)} withHbl={withHbl} />
      <Tabs tabs={TABS.map((t) => ({ key: t, label: t === 'manifests' ? 'Manifests' : t === 'surrendered' ? 'Surrendered' : BL_STAGE_LABEL[t], badge: t === 'manifests' ? manifests.length : t === 'surrendered' ? surrenderedCount : counts[t] ?? 0 }))} active={tab} onChange={(k) => setTab(k as Tab)} />
      {error && bls && <ReadFailed old what="The BLs" again={load} />}

      {tab === 'surrendered' && <KlSurrenderTracker />}

      {tab !== 'manifests' && tab !== 'surrendered' && (
        <Card className="overflow-x-auto">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            <label className="flex min-w-[14rem] flex-1 items-center gap-2 rounded-input border border-border bg-surface px-3 py-1.5">
              <Search size={14} className="text-text-muted" aria-hidden="true" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="HBL, booking, customer or vessel" className="w-full bg-transparent text-fs-body text-text outline-none placeholder:text-text-muted" />
            </label>
            <CsvButton filename="bl-and-manifest" label="Download BL and manifest (CSV)" rows={csvRows} />
          </div>
          <table className="w-full min-w-[820px] text-fs-body">
            <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
              <tr>{['HBL no.', 'Customer', 'Vessel', 'Version', 'Print', 'Status', 'Release'].map((h) => <th key={h} className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {bls === null && <tr><td colSpan={7} className="px-4 py-6 text-center text-text-muted">{error ? <ReadFailed what="The BLs" again={load} /> : 'Loading…'}</td></tr>}
              {bls && shown.length === 0 && <tr><td colSpan={7} className="px-4 py-6 text-center text-text-muted">No HBL here.</td></tr>}
              {shown.map(({ b, stage }) => {
                const rel = release(b, stage)
                return (
                  <tr key={b.id} className={`border-t border-border ${stage === 'change' ? 'cursor-pointer hover:bg-surface-head' : ''}`} onClick={() => { if (stage === 'change') setPick(changes.find((c) => c.blId === b.id)?.id ?? null) }}>
                    <td className="px-4 py-2.5 font-mono"><Link to={`/nvocc/${encodeURIComponent(b.bookingRef)}/bl/${b.id}`} className="text-text hover:text-accent">{b.blNumber ?? `Draft · ${b.bookingRef}`}</Link></td>
                    <td className="px-4 py-2.5 text-text">{b.customer ?? ''}</td>
                    <td className="px-4 py-2.5 text-text-2">{b.vessel ?? ''}</td>
                    <td className="px-4 py-2.5 text-text-2">v{b.version}</td>
                    <td className="px-4 py-2.5 text-text-2">{printLabel(b)}</td>
                    <td className="px-4 py-2.5"><Chip variant={STAGE_CHIP[stage]}>{BL_STAGE_LABEL[stage]}</Chip></td>
                    <td className={`px-4 py-2.5 ${rel === 'Waits payment' ? 'text-chip-hold-fg' : 'text-text-2'}`}>
                      {rel === 'Ready to release' || rel === 'Waits payment' ? <Link to={`/nvocc/${encodeURIComponent(b.bookingRef)}?tab=documents`} className="hover:underline">{rel}</Link> : rel}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Card>
      )}

      {tab !== 'manifests' && tab !== 'surrendered' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <ChangeCard change={pickedChange} bl={pickedChange ? house.find((b) => b.id === pickedChange.blId) ?? null : null} admin={admin} onDone={() => { setPick(null); void load() }} />
          {manifests[0] ? <ManifestCard m={manifests[0]} mayEdit={mayEdit} onDone={load} /> : <Card><CardHeader title="House manifest" /><p className="px-5 pb-5 text-fs-body text-text-muted">No import HBL is issued yet.</p></Card>}
        </div>
      )}
      {tab === 'manifests' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {manifests.length === 0 && <Card><p className="p-5 text-fs-body text-text-muted">No import HBL is issued yet, so there is no house manifest to build.</p></Card>}
          {manifests.map((m) => <ManifestCard key={m.key} m={m} mayEdit={mayEdit} onDone={load} />)}
        </div>
      )}
    </div>
  )
}

const FIELD_LABEL: Record<string, string> = { pod_agent_id: 'Agent at POD', pod_agent: 'Agent at POD', freight_terms: 'Freight terms', consignee: 'Consignee', notify_party: 'Notify party', marks: 'Marks' }
const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v))

function ChangeCard({ change, bl, admin, onDone }: { change: BlChange | null; bl: KlBl | null; admin: boolean; onDone: () => void }) {
  const me = useCurrentUser()
  const [back, setBack] = useState(false)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  if (!change) {
    return <Card><CardHeader title="Change to decide" /><p className="px-5 pb-5 text-fs-body text-text-muted">No agent has asked for a change.</p></Card>
  }
  const next = (bl?.version ?? 1) + 1
  const decide = async (approve: boolean) => {
    if (!change.approvalId) { setMsg('This request has no approval row; decide it from the booking.'); return }
    const e = await decideRelease(change.approvalId, approve, me?.name ?? 'Admin', reason)
    if (e) { setMsg(e); return }
    setBack(false); setReason(''); onDone()
  }
  return (
    <Card>
      <CardHeader title={`Change to decide · becomes v${next}`} />
      <div className="px-5 pb-5 text-fs-body">
        <p className="-mt-2 mb-3 text-fs-caption text-text-muted">{change.requestedBy ?? 'Agent'} asked · {fmtDateTime(change.requestedAt)} · {bl?.blNumber ?? ''}</p>
        <div className="overflow-x-auto rounded-card border border-border">
          <table className="w-full text-fs-body">
            <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted"><tr><th className="px-3 py-2 font-medium">Field</th><th className="px-3 py-2 font-medium">v{bl?.version ?? 1}</th><th className="px-3 py-2 font-medium">Asked for</th></tr></thead>
            <tbody>
              {Object.entries(change.changes).map(([k, v]) => (
                <tr key={k} className="border-t border-border"><td className="px-3 py-2 text-text-2">{FIELD_LABEL[k] ?? k.replace(/_/g, ' ')}</td><td className="px-3 py-2 text-text">{show(v?.from)}</td><td className="px-3 py-2 text-text">{show(v?.to)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-text-2">Reason: {change.reason}</p>
        <p className="mt-2 text-fs-caption text-text-muted">The change becomes v{next} only after Kinetic approves. The customer sees v{next} on their portal and the old version stays in history.</p>
        {admin && (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => void decide(true)}>Approve as v{next}</Button>
            <Button variant="secondary" onClick={() => setBack(true)}>Send back to agent</Button>
          </div>
        )}
        {!admin && <p className="mt-3 text-fs-caption text-text-muted">An Admin decides agent changes.</p>}
        {msg && <p className="mt-2 text-chip-hold-fg">{msg}</p>}
      </div>
      <Modal open={back} onClose={() => setBack(false)} title="Send back to the agent" subtitle="The agent sees your reason."
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setBack(false)}>Cancel</Button><Button disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void decide(false)}>Send back</Button></div>}>
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text" placeholder="What the agent needs to fix" />
      </Modal>
    </Card>
  )
}

function ManifestCard({ m, mayEdit, onDone }: { m: { key: string; vessel: string; pod: string; eta: string | null; bls: KlBl[] }; mayEdit: boolean; onDone: () => void | Promise<void> }) {
  const me = useCurrentUser()
  const first = m.bls[0]
  const filed = m.bls.every((b) => b.manifestStatus === 'Filed' || b.manifestStatus === 'Accepted')
  const [open, setOpen] = useState(false)
  // typed on the booking already: shown here; start() offers it in the form
  const bookingIgm = m.bls.find((b) => b.igmNo)
  const [igm, setIgm] = useState(first.manifestRef ?? '')
  const [date, setDate] = useState(first.manifestDate ?? '')
  const [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [badDate, setBadDate] = useState(false), [onBooking, setOnBooking] = useState<{ id: string; ref: string; no: string; date: string }[]>([])
  const wrongNo = igmNoProblem(igm), wrongDate = badDate ? 'Type the date as DD/MM/YYYY.' : igmDateProblem(date, todayIst()), noteDate = igmDateNote(date, first.etd)
  /** The bookings of these BLs with the IGM they hold now: the one number fills them, and a number typed on a booking already is offered here. */
  const readBookings = async () => {
    const { data, error } = await supabase.from('bookings').select('id, booking_ref, igm_no, igm_date').in('id', [...new Set(m.bls.map((b) => b.bookingId))])
    return error ? null : ((data ?? []) as { id: string; booking_ref: string; igm_no: string | null; igm_date: string | null }[]).map((b) => ({ id: b.id, ref: b.booking_ref, no: (b.igm_no ?? '').trim(), date: (b.igm_date ?? '').slice(0, 10) }))
  }
  const start = async () => {
    setMsg(''); setBadDate(false)
    const has = await readBookings(), typed = has?.find((b) => b.no)
    setOnBooking(has ?? []); setIgm(first.manifestRef ?? typed?.no ?? ''); setDate(first.manifestDate ?? typed?.date ?? ''); setOpen(true)
  }
  const other = onBooking.filter((b) => b.no && b.no !== igm.trim() && b.no !== (first.manifestRef ?? '')) // another number typed on the booking stays there
  const markFiled = async () => {
    setBusy(true); setMsg('')
    const no = igm.trim(), was = first.manifestRef ?? '', now = await readBookings()
    if (!now) { setBusy(false); setMsg('The bookings could not be read just now. Nothing was saved. Try again.'); return }
    // the bookings first: Home, the Lifecycle, the arrival notice and the DO read the number there
    const fill = now.filter((b) => !b.no || b.no === no || (was && b.no === was))
    for (const b of fill) {
      if (b.no === no && (b.date === date || !date)) continue
      const { data, error } = await supabase.from('bookings').update({ igm_no: no, ...(date ? { igm_date: date } : {}) }).eq('id', b.id).select('id')
      if (error || !data?.length) { setBusy(false); setMsg(`The IGM number could not be put on ${b.ref}${error ? `: ${error.message}` : ', because you may not change that booking'}. The manifest is not marked as filed.`); return }
    }
    const { data, error } = await supabase.from('bls').update({ manifest_kind: 'IGM', manifest_ref: no, manifest_date: date || null, manifest_status: 'Filed', manifest_filed_by: me?.name ?? 'Staff' })
      .in('id', m.bls.map((b) => b.id)).select('id')
    setBusy(false)
    if (error || (data?.length ?? 0) < m.bls.length) { setMsg(error?.message ?? 'Not every BL could be marked. Ask an Admin.'); return }
    setOpen(false); void useDataStore.getState().fetchBookings(); void onDone()
  }
  const row = (label: string, value: React.ReactNode) => <div className="grid grid-cols-[8rem_1fr] gap-3 py-1.5"><span className="text-text-muted">{label}</span><span className="text-text">{value}</span></div>
  return (
    <Card>
      <CardHeader title="House manifest · import" />
      <div className="px-5 pb-5 text-fs-body">
        <p className="-mt-2 mb-3 text-fs-caption text-text-muted">{m.vessel}{m.eta ? ` · ETA ${m.pod || ''} ${fmtDate(m.eta)}` : ''}</p>
        {row('House BLs', <span className="font-mono">{m.bls.length} · {m.bls.map((b) => b.blNumber ?? b.bookingRef).join(', ')}</span>)}
        {row('Line IGM no.', <span className="font-mono">{first.manifestRef ? `${first.manifestRef}${first.manifestDate ? ` · ${fmtDate(first.manifestDate)}` : ''}` : bookingIgm ? `${bookingIgm.igmNo}${bookingIgm.igmDate ? ` · ${fmtDate(bookingIgm.igmDate)}` : ''} (from the booking)` : 'Not typed yet'}</span>)}
        {row('File', 'Built from the HBLs · ICEGATE format (placeholder layout)')}
        {row('Status', <Chip variant={filed ? 'delivered' : 'hold'}>{filed ? `Filed${first.manifestFiledBy ? ` · ${first.manifestFiledBy}` : ''}` : 'Built, not filed'}</Chip>)}
        <p className="mt-3 font-medium text-text">Who files the house IGM{m.pod ? ` at ${m.pod}` : ''}</p>
        <p className="text-text-2">Surveyor. The ERP builds the file and the surveyor files it; Kinetic types back the IGM no. and date.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <CsvButton filename={`igm-${(m.vessel || 'vessel').replace(/\s+/g, '-').toLowerCase()}`} rows={igmRows(m.bls)} />
          {mayEdit && (filed ? <Button variant="secondary" onClick={() => void start()}>Change the IGM number or date</Button> : <Button onClick={() => void start()}>Mark as filed</Button>)}
        </div>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title={filed ? 'Change the IGM number or date' : 'Mark the house IGM as filed'} subtitle={`${m.bls.length} HBL(s) on ${m.vessel}`}
        footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button disabled={!igm.trim() || !!wrongNo || !!wrongDate || busy} className="disabled:opacity-50" onClick={() => void markFiled()}>{busy ? 'Saving…' : filed ? 'Save' : 'Mark as filed'}</Button></div>}>
        <div className="space-y-3 text-fs-body">
          <label className="block"><span className="text-fs-caption text-text-muted">IGM no.</span><input value={igm} onChange={(e) => setIgm(e.target.value)} inputMode="numeric" aria-invalid={!!wrongNo} className="mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-text" />{wrongNo && <span role="status" className="mt-1 block text-chip-hold-fg">{wrongNo}</span>}</label>
          <label className="block"><span className="text-fs-caption text-text-muted">IGM date</span><DateInput value={date} onChange={setDate} onBad={setBadDate} className="mt-1 w-48" aria-label="IGM date" />{(wrongDate || noteDate) && <span role="status" className="mt-1 block text-chip-hold-fg">{wrongDate || noteDate}</span>}</label>
          <p className="text-text-2">The number and date also go on {onBooking.length === 1 ? `booking ${onBooking[0].ref}` : 'the bookings of these BLs'}, so nobody types them twice.</p>
          {other.map((b) => <p key={b.id} role="status" className="text-chip-hold-fg">{b.ref} already has IGM number {b.no}. It keeps that number; correct it under Shipment if it is wrong.</p>)}
          {msg && <p className="text-chip-hold-fg">{msg}</p>}
        </div>
      </Modal>
    </Card>
  )
}

/** Bug 25: "New HBL draft" used to drop the user on the bookings list. It asks which booking, then opens it where the BL is made. Search first; without a search the open bookings
    that have no House BL yet, the newest on top. A closed booking or one with a House BL is still found by its number, and says so. */
function NewDraftDialog({ open, onClose, withHbl }: { open: boolean; onClose: () => void; withHbl: Set<string> }) {
  const navigate = useNavigate()
  const bookings = useDataStore((s) => s.bookings)
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  const [closed, setClosed] = useState<Set<string>>(new Set()), [q, setQ] = useState('')
  useEffect(() => { if (open && bookings.length === 0) void fetchBookings() }, [open, bookings.length, fetchBookings])
  useEffect(() => {
    if (!open) return
    setQ('')
    let live = true
    void readAll<{ booking_id: string }>((from, to) => supabase.from('booking_milestones').select('booking_id').eq('key', 'lc_close').not('completed_at', 'is', null).order('booking_id').range(from, to)).then(({ data }) => { if (live) setClosed(new Set(data.map((x) => x.booking_id))) })
    return () => { live = false }
  }, [open])
  const all = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.isTest)
    .map((b) => ({ ref: b.id, party: b.bookingPartyName ?? '', route: [b.pol, b.pod].filter(Boolean).join(' to '), ship: b.vesselName ?? '', has: withHbl.has(b.id), closed: b.cancelled || (!!b.dbId && closed.has(b.dbId)) }))
    .sort((a, b) => Number(a.closed) - Number(b.closed) || Number(a.has) - Number(b.has) || b.ref.localeCompare(a.ref)), [bookings, withHbl, closed])
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const hits = words.length ? all.filter((b) => { const t = [b.ref, b.party, b.route, b.ship].join(' ').toLowerCase(); return words.every((w) => t.includes(w)) }) : all.filter((b) => !b.has && !b.closed)
  const shown = hits.slice(0, 8), go = (ref: string) => { onClose(); navigate(`/nvocc/${encodeURIComponent(ref)}?tab=documents`) }
  return (
    <Modal open={open} onClose={onClose} title="New HBL draft" subtitle="Pick the booking. It opens at Lifecycle: press Make the BL under BL released."
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button></div>}>
      <label className="flex items-center gap-2 rounded-input border border-border bg-surface px-3 py-2">
        <Search size={15} className="text-text-muted" aria-hidden="true" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && words.length && shown.length === 1) go(shown[0].ref) }} aria-label="Search the booking" placeholder="Booking, customer, port or vessel" className="w-full bg-transparent text-fs-body text-text outline-none placeholder:text-text-muted" />
      </label>
      <p className="mb-1 mt-3 text-fs-caption text-text-muted">{words.length ? `${hits.length} found` : `Open bookings without a House BL, newest first (${hits.length})`}</p>
      <ul className="divide-y divide-border rounded-card border border-border" data-testid="hbl-bookings">
        {shown.map((b) => <li key={b.ref}><button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-fs-body hover:bg-surface-head" onClick={() => go(b.ref)}>
          <span className="min-w-0"><b className="font-semibold text-text">{b.ref}</b><span className="block truncate text-fs-caption text-text-muted">{[b.party, b.route, b.ship].filter(Boolean).join(' · ')}</span></span>
          {(b.closed || b.has) && <Chip variant={b.closed ? 'arrived' : 'hold'}>{b.closed ? 'Closed' : 'Has a House BL'}</Chip>}</button></li>)}
        {!shown.length && <li className="px-3 py-3 text-fs-body text-text-muted">{bookings.length ? 'No booking found.' : 'Loading…'}</li>}
      </ul>
      {hits.length > shown.length && <p className="mt-2 text-fs-caption text-text-muted">{hits.length - shown.length} more. Type a few letters to find one.</p>}
    </Modal>
  )
}
