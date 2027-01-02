import '../../components/kinetic/bl/blMaker.css'
import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { BackLink } from '../../components/ui/BackLink'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { blockReason, useKlBookingGate } from '../../lib/kycBlock'
import type { Booking } from '../../lib/types'
import { useDataStore } from '../../store/useDataStore'
import { ReadFailed } from '../../components/ui/ReadFailed'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { ErrorBoundary } from '../../components/ui/ErrorBoundary'
import { PageLoading } from '../../components/ui/Loading'
import { bkDate } from '../../components/rks-booking/ui'
import type { BlSnapshot } from '../../lib/pdf/blSnapshot'
import type { BlType } from '../../lib/pdf/strings/bl'
import { BlFinalNote, useBlFinal } from '../../components/kinetic/bl/BlCorrect'
import { asDraft, readBlEdits, type BlEdits, type BlTextKey } from '../../lib/pdf/klBlEdits'
import { countText, numOf, weightText, withPackages } from '../../lib/pdf/klBlChecks'
import { downloadPdf, storeDocVersion } from '../../lib/pdf/docVersions'
import { useKlBl, type KlBlData, type KlBlRow } from '../../components/kinetic/bl/useKlBl'
import { shownTexts } from '../../lib/blShown'
import { AddBl } from '../../components/kinetic/bl/AddBl'
import { blNow, otherHouses, ownChecks } from '../../components/kinetic/bl/ownChecks'
import { useBlDraft } from '../../components/kinetic/bl/useBlDraft'
import { BlField, BlPop, StepCard } from '../../components/kinetic/bl/parts'
import { BlContainers } from '../../components/kinetic/bl/BlContainers'
import { blPdfBlob } from '../../lib/pdf/blPdf'
import { BlPreview } from '../../components/kinetic/bl/BlPreview'
import { BlCustomer } from '../../components/kinetic/bl/BlCustomer'
import { useSent } from '../../components/kinetic/SendToCustomer'
import { draftConfirmed, newestSent, sendToCustomer } from '../../lib/klPortalDocs'
import { useFeature } from '../../lib/features'
import { BlCheck, serverLines, type Own } from '../../components/kinetic/bl/BlCheck'
import { BlMore, boxesOf } from '../../components/kinetic/bl/BlMore'
import { customerCopy, putSignature, signedBl } from '../../components/kinetic/bl/blSignature'
import { SiCard } from '../../components/kinetic/bl/SiCard'
import { SiView } from '../../components/kinetic/bl/SiView'
import { siAgainst, useSi } from '../../components/kinetic/bl/useSi'
import { fillFromSi, siLine, type SiFilled, type SiItem } from '../../lib/siRead'
import { useOurSignature } from '../../components/kinetic/bl/OurSignature'

/**
 * The Kinetic BL maker (owner's mockup of 25 Dec): one BL on its own screen. Left, four steps; right, the real BL as it will print, following
 * what is typed. What is typed is kept on this BL by itself (useBlDraft); the booking is not changed. The database decides what may be issued
 * (SQL 3500-3502 and the release rule); this screen says it first.
 */
export function BlMakerPage() {
  const { id, blId } = useParams<{ id: string; blId?: string }>()
  const kinetic = useCompanyKind() === 'kinetic'
  const access = useAccess(), admin = useIsAdminView()
  const { bookings, bookingsLoaded, bookingsFailed, fetchBookings } = useDataStore()
  useEffect(() => { void fetchBookings() }, [fetchBookings])
  const booking = bookings.find((b) => b.id === id) ?? bookings.find((b) => !!b.dbId && b.dbId === id)
  const back = `/nvocc/${encodeURIComponent(id ?? '')}?tab=documents`
  if (!kinetic) return <Navigate to={back} replace />
  if (!booking && bookingsFailed) return <ReadFailed what="The booking" again={() => fetchBookings()} />
  if (!booking) return bookingsLoaded ? <p className="py-16 text-center text-[14px] text-text-2">Booking not found. <Link to="/nvocc" className="font-semibold text-accent underline">NVOCC bookings</Link></p> : <PageLoading />
  if (access.loaded && !admin && !access.can('kb.documents.view')) return <p className="py-16 text-center text-[14px] text-text-2">You do not have access to BLs. Ask an Admin to tick Documents for you.</p>
  if (!booking.dbId) return <Navigate to={back} replace />
  return <ErrorBoundary where="BL maker" resetKey={`${booking.id}:${blId}`}><Maker key={booking.dbId} booking={booking} blId={blId} back={back} /></ErrorBoundary>
}

function Maker({ booking, blId, back }: { booking: Booking; blId?: string; back: string }) {
  const data = useKlBl(booking)
  const { bls, reload } = data
  // what somebody else typed, paid or approved meanwhile arrives by itself
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') void reload() }
    const t = window.setInterval(look, 20000)
    document.addEventListener('visibilitychange', look)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', look) }
  }, [reload])
  if (data.failed && !data.ready) return <p role="alert" className="py-16 text-center text-[14px] text-text-2">The BL could not be read just now. <button type="button" className="font-semibold text-accent underline" onClick={() => { void data.refresh(); void reload() }}>Try again</button></p>
  if (!bls || !data.ready) return <PageLoading />
  const live = bls.filter((b) => b.status !== 'Cancelled' || b.id === blId)
  const row = live.find((b) => b.id === blId) ?? (blId ? null : live[0] ?? null)
  if (!row) return blId && live.length ? <Navigate to={`/nvocc/${encodeURIComponent(booking.id)}/bl/${live[0].id}`} replace /> : <Navigate to={back} replace />
  return <OneBl key={row.id} booking={booking} data={data} row={row} rows={live} back={back} />
}

const focusOn = (k: BlTextKey | 'containers') => {
  const el = k === 'containers' ? document.querySelector<HTMLElement>('.blm-boxes input.is-open, .blm-boxes input, [id$="add"].blm-btn') : document.getElementById(`blm-${k}`)
  el?.closest('details')?.setAttribute('open', '')
  el?.scrollIntoView({ block: 'center' }); el?.focus({ preventScroll: true })
}

function OneBl({ booking, data, row, rows, back }: { booking: Booking; data: KlBlData; row: KlBlRow; rows: KlBlRow[]; back: string }) {
  const nav = useNavigate(), me = useCurrentUser(), access = useAccess(), admin = useIsAdminView()
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? 'this company')
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const { build, checks, checksError, reload, refresh, ports, podInIndia, podIsOurs } = data
  const canWrite = admin || access.can('kb.documents.use')
  const isDraft = row.status === 'Draft', shut = !canWrite || !isDraft
  // SQL 4074: once the customer has confirmed a House BL it changes only by a correction; what is not in their text (the delivery agent) still does
  const { state: final, load: lookFinal } = useBlFinal(row.id, row.role === 'House', row.version, row.status), locked = shut || !!final?.final
  const gate = useKlBookingGate(booking.dbId), kyc = gate?.blocked ? `Blocked: ${blockReason(gate)}` : null
  // the customer's side of a House BL (SQL 3820)
  const asksCustomer = useFeature('portal_rules') && row.role === 'House' && row.status !== 'Cancelled'
  const sent = useSent(booking.dbId, asksCustomer, row.version)
  const d = useBlDraft(row.id, row.current_fields, row.version, shut, () => void reload())
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [say, setSay] = useState(''), [see, setSee] = useState(false), [asking, setAsking] = useState(false), [adding, setAdding] = useState<'House' | 'Master' | null>(null)

  const si = useSi(booking.dbId, row.id, canWrite), [side, setSide] = useState<Side>('bl')
  const { ours, reload: lookAgain } = useOurSignature(booking.dbId!, row, data.bls, admin)

  /* what the booking prints, what this BL prints, and the frozen copy once it is issued */
  const base = useMemo(() => build(row, { issuedAt: row.issued_at }), [build, row])
  const bl = useMemo(() => (base ? blNow(base, d.draft) : null), [base, d.draft])
  const [kept, setKept] = useState<BlSnapshot | null>(null), [keptErr, setKeptErr] = useState(false)
  const mine = data.versions.filter((v) => v.equipment_group === row.bl_number || (v.equipment_group === '' && rows.length === 1))
  const lastCopy = mine[0]?.id, reading = !isDraft && !!lastCopy && !kept // until the kept copy is here nothing of an issued BL is shown or printed
  useEffect(() => {
    if (isDraft || !lastCopy) { setKept(null); return }
    let on = true
    void supabase.from('document_versions').select('snapshot').eq('id', lastCopy).maybeSingle().then(({ data: v, error }) => { if (!on) return; setKept((v as { snapshot: BlSnapshot } | null)?.snapshot ?? null); setKeptErr(!!error || !v) })
    return () => { on = false }
  }, [isDraft, lastCopy])

  if (!base || !bl) return <PageLoading />
  const { from, now, val, boxes } = bl

  /* what is still left: the checks (ownChecks, the same ones the Admin sees), each with what puts it right */
  const conflicts = Object.keys(d.conflicts).length, settings = `/nvocc/${encodeURIComponent(booking.id)}?tab=shipment`
  const others = otherHouses(rows, row, (b) => build(b)), booked = base.kl?.boxes ?? []
  const { list, sob, late, sobSays, wrong, gross, net, packs, box, empty, named, firstBlank } = ownChecks({ row, booking, ports, weDeliver: podInIndia || podIsOurs, n: bl, clash: conflicts, others, days: data.days, booked })
  const goAgain = async () => { lookFinal(); await reload() }
  const takeSum = () => { if (gross?.use) d.set('grossWeight', weightText(gross.use)); if (packs?.use) d.set('description', withPackages(val('description'), packs.use)) }
  const RIGHT: Record<string, Pick<Own, 'fix' | 'to'>> = {
    blanks: { fix: { label: 'Fill', run: () => firstBlank && focusOn(firstBlank) } },
    sob: { to: { label: sob ? 'Change' : 'Fill', href: settings } },
    weights: { fix: { label: 'Fix', run: () => { if (gross?.use || packs?.use) { takeSum(); setSay('The sum of the containers is on the BL now.') } else focusOn(net && !gross ? 'netWeight' : 'grossWeight') } } },
    boxes: { fix: { label: 'Fill', run: () => focusOn('containers') } },
    agent: { to: { label: 'Choose', href: settings } }, terms: { to: { label: 'Choose', href: settings } },
    via: { fix: { label: 'Fill', run: () => focusOn('transhipment') } },
    named: { fix: { label: 'Fix', run: () => focusOn('consignee') } },
    both: { fix: { label: 'Look', run: () => focusOn((Object.keys(d.conflicts)[0] === 'boxes' ? 'containers' : Object.keys(d.conflicts)[0]) as BlTextKey) } },
  }
  const own: Own[] = list.map((o) => ({ ...o, ...(final?.final && RIGHT[o.id]?.fix ? {} : RIGHT[o.id]) }))
  const doubts = isDraft ? own.filter((o) => o.warn) : [] // asked about before it is issued; nothing is stopped
  const s = serverLines(row, checks, kyc)
  const waitsCustomer = asksCustomer && isDraft && !draftConfirmed(sent.rows ? newestSent(sent.rows, 'HBL_DRAFT', row.id) : null)
  /* the customer's SI against what is typed now; an issued BL against the copy that went out */
  const out = !isDraft && kept ? blNow(kept, {}) : bl
  const cmp = row.role === 'House' ? siAgainst(si, row.id, { val: out.val, boxes: out.boxes, blType: row.bl_type, freightTerms: booking.freightTerms }) : null
  const hasSi = si.on && row.role === 'House' && !!si.file, shows: Side = hasSi ? side : 'bl'
  const useSiBox = (i: SiItem): (() => void) | null => {
    const u = i.use
    if (!u) return null
    if ('type' in u) { const was = row.bl_type; void pickType(u.type as BlType); return () => void pickType(was) }
    const k = 'boxes' in u ? 'boxes' as const : u.text, was = d.draft[k]
    if ('boxes' in u) d.set('boxes', u.boxes); else d.set(u.text, u.value === from[u.text] ? undefined : u.value)
    return () => d.set(k, was as never)
  }
  const siFill = (skip: ReadonlySet<string>) => (si.file?.read && cmp ? fillFromSi(si.file.read, { val, boxes, blType: row.bl_type, freightTerms: booking.freightTerms }, new Set([...skip, ...cmp.sum.settled.map((i) => i.key)])) : null)
  const putSi = (x: SiFilled) => {
    const was: BlEdits = { ...d.draft }, keys = Object.keys(x.texts) as BlTextKey[]
    for (const k of keys) d.set(k, x.texts[k] === from[k] ? undefined : x.texts[k])
    if (x.boxes) d.set('boxes', x.boxes)
    return () => { for (const k of [...keys, ...(x.boxes ? ['boxes' as const] : [])]) d.set(k, was[k] as never) }
  }
  const seeSi = () => { if (window.matchMedia('(max-width: 1099px)').matches) setSee(true); setSide('si') }
  const open = own.filter((o) => !o.ok).length + (waitsCustomer ? 1 : 0) + (s.paid ? 0 : 1) + (s.mto ? 0 : 1) + s.booking.length
  const approved = s.sign?.state === 'approved', typeChosen = row.bl_type !== 'Draft'
  const ready = isDraft && canWrite && typeChosen && open === 0 && !!checks && (approved || (admin && s.sign?.state !== 'waiting') || (admin && s.sign?.state === 'waiting'))
  const left = open || (approved || (admin && typeChosen) ? 0 : 1)

  /* what staff see before the approval is marked as a draft, never something that looks like the final BL; the date of issue it will carry is shown */
  const shown: BlSnapshot | null = !isDraft ? kept ?? (reading ? null : now) : typeChosen && !approved && !admin ? { ...now, blType: 'Draft' } : now
  const save = async (blob: Promise<Blob>, name: string) => { setErr(''); try { downloadPdf(await blob, name) } catch (e) { setErr(e instanceof Error && /backside/.test(e.message) ? e.message : 'The file could not be made just now. Try again.') } }
  const signedName = (scan = false) => `${row.bl_number}_${row.bl_type.toUpperCase()}${scan ? '_SCAN' : ''}_SIGNED.pdf`
  const print = async (scan = false) => {
    if (!isDraft && ours?.state === 'on') {
      setErr(''); setBusy(true)
      const r = await signedBl(row.id, scan)
      setBusy(false)
      if ('blob' in r) { downloadPdf(r.blob, signedName(scan)); return }
      printPlain(scan); setErr(`The copy you got has no signature on it: ${r.why}`)
    } else printPlain(scan)
  }
  const printPlain = (scan: boolean) => { if (shown) void save(blPdfBlob(isDraft ? asDraft(now) : { ...shown, printMode: scan ? 'Scan' : 'Original' }), `${row.bl_number}_${isDraft ? 'DRAFT' : row.bl_type.toUpperCase()}${scan ? '_SCAN' : ''}.pdf`) }

  /** The draft the customer reads: from the BL as it is saved, never from text still being typed. */
  const makeDraft = async () => {
    if (!(await d.flush())) throw new Error('What you typed is not saved yet. Wait a moment and send it again.')
    const read = async () => (await supabase.from('bls').select('*').eq('id', row.id).maybeSingle()).data as KlBlRow | null
    const [r, source] = await Promise.all([read(), refresh()])
    const snap = r && source && build(r, { edits: readBlEdits(r.current_fields), source })
    if (!snap) throw new Error('The BL could not be read just now. Try again.')
    const blob = await blPdfBlob(asDraft(snap))
    if ((await read())?.version !== r.version) throw new Error('Somebody changed this BL just now. Look at it once more and send it again.')
    return { blob, name: `${r.bl_number}_DRAFT.pdf` }
  }
  /** The issued BL, with our signature on it. An Original goes as the scan copy: the three originals are paper. */
  const makeIssued = async () => {
    const scan = row.bl_type === 'Original', signed = await customerCopy(booking.dbId!, row.id, scan)
    if (signed) return { blob: signed, name: signedName(scan) }
    if (!kept) throw new Error('The issued copy is still being read. Try again in a moment.')
    return { blob: await blPdfBlob(scan ? { ...kept, printMode: 'Scan' } : kept), name: `${row.bl_number}_${row.bl_type.toUpperCase()}.pdf` }
  }

  /** A copy signed with the PIN (an amendment, the surrender stamp) goes to the customer from where it is signed. */
  const sendSigned = async (blob: Blob, name: string) => {
    const e = tenant ? await sendToCustomer(tenant, booking.dbId!, 'HBL', row.id, blob, name) : 'Sign in again.'
    await sent.load(); return e
  }

  const pickType = async (t: BlType) => {
    setErr('')
    const { error } = await supabase.from('bls').update({ bl_type: t, print_mode: 'Original' }).eq('id', row.id)
    if (error) setErr(error.message)
    await reload()
  }

  const issue = async () => {
    setBusy(true); setErr('')
    try {
      if (!(await d.flush())) throw new Error('What you typed is not saved yet. Wait a moment and press Issue again.')
      // the BL as the database has it now, so what is issued is what was checked
      const [{ data: fresh }, { data: c }] = await Promise.all([supabase.from('bls').select('*').eq('id', row.id).maybeSingle(), supabase.rpc('kl_bl_checks', { p_booking: booking.dbId })])
      const r = fresh as KlBlRow | null, chk = c as KlBlData['checks']
      if (!r || !chk) throw new Error('The BL could not be read just now. Try again.')
      if (r.status !== 'Draft') throw new Error('Somebody issued this BL just now.')
      const { data: rest, error: restErr } = await supabase.from('bls').select('*').eq('booking_id', booking.dbId).eq('role', 'House')
      if (restErr || !rest) throw new Error('The other BLs of this booking could not be read just now. Nothing was issued.')
      const same = (x: KlBlRow[]) => JSON.stringify(otherHouses(x, row, (b) => build(b)).map((o) => [o.no, o.status, o.boxes.map((b) => b.no)]).sort())
      if (same(rest as KlBlRow[]) !== same(rows)) { await reload(); throw new Error('Another BL of this booking was changed or issued just now. Look at step 4 once more, then press Issue again.') }
      if (JSON.stringify(readBlEdits(r.current_fields)) !== JSON.stringify(readBlEdits({ bl_edits: d.draft })) || r.bl_type !== row.bl_type) { await reload(); throw new Error('Somebody else changed this BL just now. Look at it once more, then press Issue again.') }
      const line = serverLines(r, chk, kyc)
      if (!line.paid || !line.mto || line.booking.length || line.mine?.sob_problem) { await reload(); throw new Error(line.mine?.sob_problem ?? (!line.paid ? chk.paid.problem : !line.mto ? chk.mto.problem : line.booking[0]) ?? 'Something is still left on this BL.') }
      if (!admin && line.sign?.state !== 'approved') { await reload(); throw new Error(line.sign?.state === 'changed' ? 'The BL was changed after it was approved. Look at it once more and send it again.' : 'An Admin approves this BL first.') }
      // the booking, the parties and the agent once more: what goes out is what was looked at
      const source = await refresh()
      if (!source) throw new Error('The booking could not be read just now. Nothing was issued.')
      if (JSON.stringify(build(r, { source })) !== JSON.stringify(build(r))) { await reload(); throw new Error('The booking was changed just now, and the BL with it. Look at it once more, then press Issue again.') }
      const issuedAt = new Date().toISOString(), snap = build(r, { edits: readBlEdits(r.current_fields), issuedAt, source })
      if (!snap?.placeAndDateOfIssue.trim()) throw new Error('The place and date of issue came out empty. Nothing was issued.')
      const name = `${r.bl_number}_${r.bl_type.toUpperCase()}.pdf`, blob = await blPdfBlob(snap)
      await storeDocVersion({ bookingId: booking.dbId!, docType: 'bl', group: r.bl_number ?? '', version: (mine[0]?.version ?? 0) + 1, snapshot: snap, fileName: name, blob })
      const { data: done, error } = await supabase.from('bls').update({ status: 'Issued', issued_at: issuedAt }).eq('id', r.id).eq('version', r.version).select('id')
      if (error) throw new Error(error.message)
      if (!done?.length) throw new Error('Somebody else changed this BL just now. Look at it once more, then press Issue again.')
      // our signature: an Admin's issue is the approval, so it goes on now; one approved before is signed already
      let got: Awaited<ReturnType<typeof signedBl>> | null = null
      if (ours) { const why = admin ? (await putSignature(r.id)).why : ''; got = why ? { why } : await signedBl(r.id) }
      if (got && 'blob' in got) downloadPdf(got.blob, signedName()); else downloadPdf(blob, name)
      setAsking(false); setSay(`${r.bl_type} BL ${r.bl_number} is issued. ${!got ? 'The file is in your downloads.' : 'blob' in got ? 'The file in your downloads carries our signature.' : `Our signature is not on the file in your downloads: ${got.why}`}`)
      window.scrollTo({ top: 0 })
    } catch (e) { const m = e instanceof Error ? e.message : ''; setErr(/duplicate|already exists/i.test(m) ? 'Somebody else is issuing this BL just now. Wait a moment and look again.' : m || 'The BL could not be issued.') }
    await reload(); await lookAgain(); setBusy(false)
  }

  /** After an amendment: the same number and date of issue, the amended POD agent and freight terms, the next copy. */
  const reissue = async (amendment: string) => {
    if (reading) throw new Error('The issued copy is still being read. Try again in a moment.')
    const [source, { data: a, error: e }] = await Promise.all([refresh(), supabase.from('bl_amendments').select('changes').eq('bl_id', row.id).in('status', ['Approved', 'Reissued'])])
    const fresh = source && build(row, { source, issuedAt: row.issued_at, edits: readBlEdits(row.current_fields) }), plain = source && build(row, { source })
    if (e || !a || !fresh || !plain) throw new Error('Could not read the booking.')
    // the issued copy with only the amended boxes changed: what else moved on the booking since is not part of the amendment
    const changed = (k: string) => (a as { changes: Record<string, unknown> | null }[]).some((x) => !!x.changes?.[k])
    const snap: BlSnapshot = { ...(kept ?? fresh), ...(changed('pod_agent_id') ? { deliveryAgent: plain.deliveryAgent } : {}), ...(changed('freight_terms') ? { freightTerms: plain.freightTerms } : {}) }
    const name = `${row.bl_number}_${row.bl_type.toUpperCase()}_AMENDED.pdf`, blob = await blPdfBlob(snap)
    const version = await storeDocVersion({ bookingId: booking.dbId!, docType: 'bl', group: row.bl_number ?? '', version: (mine[0]?.version ?? 0) + 1, snapshot: snap, fileName: name, blob })
    const { error } = await supabase.rpc('record_bl_reissue', { p_amendment: amendment, p_version: version })
    if (error) throw new Error(error.message)
    downloadPdf(blob, name)
    await reload(); void useDataStore.getState().fetchBookings()
  }

  const added = async (id: string) => {
    setAdding(null); await reload(); void useDataStore.getState().fetchBookings()
    nav(`/nvocc/${encodeURIComponent(booking.id)}/bl/${id}`, { replace: true })
  }

  const time = d.savedAt ? new Date(d.savedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : null
  const saved = locked ? null : d.state === 'saving' || d.state === 'typing' ? 'Saving…' : d.state === 'failed' ? 'Not saved' : conflicts ? 'Not all saved' : time ? `Saved ${time}` : 'Saved'
  const status = row.status === 'Cancelled' ? 'Cancelled' : !isDraft ? `${row.status}${row.issued_at ? ` ${bkDate(row.issued_at)}` : ''}` : !checks ? 'Checking…' : left ? `${left} thing${left === 1 ? '' : 's'} left` : typeChosen ? 'Ready to issue' : 'Choose how to issue it'
  const issueName = `Issue ${typeChosen ? `${row.bl_type} ` : ''}BL`
  const f = { d, locked }
  const issueBtn = (cls = '') => isDraft && canWrite && <button type="button" className={`blm-btn is-main ${cls}`} disabled={!ready || busy} title={ready ? undefined : open ? 'Something is still left in step 4' : !typeChosen ? 'Choose Original, Surrender, Seaway or Express in step 4' : 'An Admin approves it first'} onClick={() => { setErr(''); setAsking(true) }}>{busy ? 'One moment…' : cls ? 'Issue' : issueName}</button>

  return (
    <div className="blm" data-testid="bl-maker">
      <header className="blm-head">
        <BackLink to={back} className="blm-x" aria-label="Back"><ArrowLeft size={18} aria-hidden="true" /></BackLink>
        <div className="min-w-0">
          <p className="text-[13px] text-text-muted">{booking.id} · {[now.portOfLoading, now.portOfDischarge].filter(Boolean).join(' to ')}</p>
          <h1 className="break-words text-[20px] font-bold leading-tight text-text">{row.role} BL {row.bl_number ?? 'without a number'}</h1>
        </div>
        <nav aria-label="BLs of this booking" className="blm-tabs">
          {rows.map((b) => {
            const good = b.id === row.id ? (isDraft ? ready : row.status !== 'Cancelled') : b.status === 'Issued' || b.status === 'Released'
            return <Link key={b.id} replace to={`/nvocc/${encodeURIComponent(booking.id)}/bl/${b.id}`} className="blm-tab" aria-current={b.id === row.id ? 'page' : undefined} title={`${b.bl_number ?? ''} · ${b.status}`}>
              <span className={`blm-dot ${good ? 'is-ok' : ''}`} aria-hidden="true" /><span className="sr-only">{b.role} BL {b.bl_number}, {b.status}</span><span aria-hidden="true">{b.role === 'Master' ? 'Master' : `…${(b.bl_number ?? '').slice(-3)}`}</span></Link>
          })}
          {canWrite && <button type="button" className="blm-tab" disabled={!!kyc} title={kyc ?? undefined} onClick={() => { setErr(''); setAdding('House') }}>+ BL</button>}
        </nav>
        <p className="ml-auto text-[13.5px] text-text-muted max-md:ml-0 max-md:basis-full" role="status" data-testid="bl-status">{status}{saved && <span className={d.state === 'failed' || conflicts ? 'blm-warn' : ''}> · {saved}</span>}</p>
        <div className="blm-actions flex flex-wrap gap-2">
          {row.bl_type === 'Original' && !isDraft && <button type="button" className="blm-btn" disabled={reading || busy} onClick={() => void print(true)}>Print scan copy</button>}
          <button type="button" className={`blm-btn ${isDraft ? '' : 'is-main'}`} disabled={reading || busy} onClick={() => void print()}>{isDraft ? 'Print draft' : 'Print BL'}</button>
          {issueBtn()}
        </div>
      </header>

      <p role="status" className="empty:hidden">{say && <span className="mb-4 block rounded-[10px] border border-border bg-surface px-4 py-3 text-[14px] text-text">{say}</span>}</p>
      {err && !asking && !adding && <p role="alert" className="mb-4 rounded-[10px] border border-danger bg-surface px-4 py-3 text-[14px] text-danger">{err}</p>}
      {reading && keptErr && <p role="alert" className="mb-4 rounded-[10px] border border-danger bg-surface px-4 py-3 text-[14px] text-danger">The issued copy could not be read, so it is not shown. Reload the page to try again.</p>}
      {d.state === 'failed' && <p role="alert" className="mb-4 rounded-[10px] border border-danger bg-surface px-4 py-3 text-[14px] text-danger">What you typed is not saved yet: {d.error}. It is tried again by itself; keep this page open.</p>}
      <BlFinalNote s={final} status={row.status} admin={admin} invoices={`/nvocc/${encodeURIComponent(booking.id)}?tab=invoicing`} />
      {!isDraft && !final && !say && row.status !== 'Cancelled' && <p className="mb-4 rounded-[10px] border border-border bg-surface px-4 py-3 text-[14px] text-text-2">This BL is issued, so it no longer changes. Use Amendments, under More, for a change.</p>}
      {!isDraft && ours?.missing && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-[10px] border border-border bg-surface px-4 py-3 text-[14px] text-text" data-testid="bl-no-signature"><p className="min-w-0 flex-1">{ours.note}</p>{ours.button}</div>}

      <div className={`blm-grid ${shows === 'both' ? 'is-both' : ''}`}>
        <div className="blm-steps">
          <SiCard booking={booking} row={row} houses={rows.filter((b) => b.role === 'House' && b.status !== 'Cancelled')} si={si} cmp={cmp} canWrite={canWrite && !(isDraft && final?.final)} me={me?.name ?? 'Ops'} onUse={useSiBox} fill={siFill} onFill={putSi} onView={seeSi} settings={settings} />
          <StepCard n={1} title="Parties" ok={!empty.parties.length && !named}>
            <div className="blm-cols3">
              <BlField {...f} k="consignor" label="Shipper" from={from.consignor} rows={4} warn={empty.parties.includes('Shipper') ? 'Needed before issue' : null} />
              <BlField {...f} k="consignee" label="Consignee" from={from.consignee} rows={4} warn={empty.parties.includes('Consignee') ? 'Needed before issue' : named ? `A ${row.bl_type} BL needs a named consignee` : null} />
              <BlField {...f} k="notifyAddress" label="Notify party" from={from.notifyAddress} rows={4} warn={empty.parties.includes('Notify party') ? 'Needed before issue' : null} />
            </div>
          </StepCard>

          <StepCard n={2} title="Ship and route" ok={!empty.route.length && !!sob && !late}>
            <div className="blm-cols4">
              <BlField {...f} k="vesselVoyage" label="Vessel and voyage" from={from.vesselVoyage} placeholder="Vessel / voyage" warn={empty.route.includes('Vessel') ? 'Needed before issue' : empty.route.includes('Voyage') ? 'Add the voyage after a slash' : null} />
              <BlField {...f} k="portOfLoading" label="Port of loading" from={from.portOfLoading} warn={empty.route.includes('Port of loading') ? 'Needed before issue' : null} />
              <BlField {...f} k="portOfDischarge" label="Port of discharge" from={from.portOfDischarge} warn={empty.route.includes('Port of discharge') ? 'Needed before issue' : null} />
              <div className="min-w-0"><p className="blm-lab">Shipped on board</p><p className="blm-in" style={{ background: 'var(--surface-head)' }} data-testid="bl-sob">{sob ? bkDate(sob) : 'Not filled'}</p>
                <p className="blm-src"><span className={isDraft && (!sob || late || sobSays) ? 'blm-warn' : ''}>{!isDraft ? 'Date of issue' : !sob ? 'Needed before issue: the ETD at the port of loading' : late ? 'This date is still to come' : sobSays?.text ?? 'Same as the ETD at the port of loading'}</span></p>
                {isDraft && canWrite && <Link className="blm-link text-[13px]" to={settings}>Change the ETD</Link>}</div>
            </div>
            <details className="mt-3">
              <summary className="blm-link w-fit cursor-pointer text-[13.5px]">Other boxes of the route</summary>
              <div className="blm-cols4 mt-3">
                <BlField {...f} k="portOfReceipt" label="Port of receipt" from={from.portOfReceipt} />
                <BlField {...f} k="finalPort" label="Final port of delivery" from={from.finalPort} />
                <BlField {...f} k="preCarriage" label="Pre-carriage by" from={from.preCarriage} />
                <BlField {...f} k="transhipment" label="Place of transhipment" from={from.transhipment} />
              </div>
              <div className="blm-goods" style={{ marginTop: 12 }}>
                <BlField {...f} locked={shut} k="deliveryAgent" label="Delivery agent" from={from.deliveryAgent} rows={4} />
                <div><p className="blm-lab">Freight terms</p><p className="blm-in" style={{ background: 'var(--surface-head)' }}>{(booking.freightTerms ?? '').toUpperCase() || 'Not chosen'}</p><p className="blm-src"><span>From the booking; changed there</span></p></div>
              </div>
            </details>
          </StepCard>

          <StepCard n={3} title="Cargo and containers" ok={!wrong.length && !empty.cargo.length && box.count > 0 && box.complete === box.count}>
            <BlContainers d={d} from={base.kl?.boxes ?? []} locked={locked} />
            <div className="blm-goods">
              <BlField {...f} k="description" label="Description of goods" from={from.description} rows={9} warn={packs?.text ?? (empty.cargo.length ? 'Needed before issue' : null)} use={packs?.use ? { label: `Use ${countText(packs.use)}`, run: () => d.set('description', withPackages(val('description'), packs.use!)) } : undefined} />
              <div className="grid content-start gap-3">
                <BlField {...f} k="grossWeight" label="Gross weight on the BL" from={from.grossWeight} warn={gross?.text} tidy={tidyWeight} use={gross?.use ? { label: `Use ${weightText(gross.use)}`, run: () => d.set('grossWeight', weightText(gross.use!)) } : undefined} />
                <BlField {...f} k="netWeight" label="Net weight on the BL" from={from.netWeight} warn={net?.text} tidy={tidyWeight} />
                <BlField {...f} k="measurement" label="Measurement, M3" from={from.measurement} />
              </div>
            </div>
          </StepCard>

          <StepCard n={4} title="Check and issue" ok={!isDraft || ready}>
            <BlCheck booking={booking} row={row} own={own} checks={checks} checksError={checksError} kyc={kyc} admin={admin} canWrite={canWrite} me={me?.name ?? 'Admin'} open={open} customerOpen={waitsCustomer && !!sent.rows}
              customer={asksCustomer && <BlCustomer bookingId={booking.dbId!} blId={row.id} draft={isDraft} rows={sent.rows} canWrite={canWrite} makeDraft={makeDraft} makeIssued={makeIssued} issuedCopyAt={mine[0]?.generated_at ?? null} unsent={ours?.unsent ?? null} plain={!ours} final={!!final?.final} admin={admin} onDone={async () => { lookFinal(); await Promise.all([sent.load(), reload()]) }} />}
              onType={(t) => void pickType(t)} onDone={reload} beforeAsk={d.flush} ours={ours} shown={shownTexts(now, row.bl_type, booking.freightTerms)} si={cmp && { ok: !cmp.sum.open.length && !cmp.sum.unread.length, text: siLine(cmp.sum) }} />
          </StepCard>

          <BlMore booking={booking} row={row} all={rows} snapshot={shown} versions={mine} final={final} admin={admin} canWrite={canWrite} blocked={!!kyc} checks={checks} days={data.days} podIsOurs={podIsOurs} onChanged={goAgain} onReissue={reissue} ours={ours} onSend={asksCustomer && canWrite && !isDraft ? sendSigned : undefined} onAddMaster={() => { setErr(''); setAdding('Master') }}
            onBoxes={(nos) => d.set('boxes', boxesOf(boxes.length ? boxes : base.kl?.boxes ?? [], nos))} />
        </div>
        <aside className="blm-side blm-see" aria-label="What will print">
          {hasSi && <div className="flex flex-wrap items-center gap-x-4"><SideSwitch at={shows} onPick={setSide} all />{cmp && cmp.sum.open.length > 0 && <p className="blm-warn mb-2.5 text-[13px]">{cmp.sum.open.length} difference{cmp.sum.open.length === 1 ? '' : 's'} with the SI</p>}</div>}
          {hasSi && shows !== 'bl' && <div className="blm-si"><SiView file={si.file!} lead={<h2 className="truncate pl-1 text-[15px] font-semibold text-text">SI from customer</h2>} /></div>}
          <div className={shows === 'si' ? 'hidden' : 'min-w-0'}><BlPreview snapshot={shown} label={isDraft ? 'Changes as you type' : 'As issued'} /></div>
        </aside>
      </div>

      <div className="blm-only-small mt-4 max-md:hidden"><button type="button" className="blm-btn" onClick={() => setSee(true)}>See the BL</button></div>
      <div className="blm-foot"><button type="button" className="blm-btn" onClick={() => setSee(true)}>See the BL</button>{issueBtn('w-full') || <button type="button" className="blm-btn is-main" onClick={() => void print()}>{isDraft ? 'Print draft' : 'Print BL'}</button>}</div>

      <BlPop open={see} onClose={() => setSee(false)} wide title={shows === 'si' ? 'SI from customer' : `${row.role} BL ${row.bl_number ?? ''}`} footer={<button type="button" className="blm-btn" onClick={() => void print()}>{isDraft ? 'Print draft' : 'Print BL'}</button>}>
        {hasSi && <SideSwitch at={shows === 'si' ? 'si' : 'bl'} onPick={setSide} />}
        {shows === 'si' ? <div className="blm-si"><SiView file={si.file!} /></div> : <BlPreview bare snapshot={shown} label={isDraft ? 'As typed so far' : 'As issued'} />}</BlPop>
      <BlPop open={asking} onClose={() => { if (!busy) setAsking(false) }} title={issueName} footer={<>
        <button type="button" className="blm-btn" disabled={busy} onClick={() => setAsking(false)}>Cancel</button><button type="button" className="blm-btn is-main" disabled={busy} data-first={!doubts.length || undefined} onClick={() => void issue()}>{busy ? 'Issuing…' : doubts.length ? 'Yes, issue it like this' : issueName}</button></>}>
        {doubts.length > 0 && <div className="blm-conflict" style={{ margin: '0 0 14px' }} role="alert" data-testid="issue-doubts">
          {doubts.map((o) => <p key={o.id} className="mt-1"><b>{o.title}.</b> {o.text}</p>)}
          <p className="mt-2">Do you want to issue {row.bl_number} all the same?</p></div>}
        <p className="text-[14px] text-text-2">{row.role} BL <b className="text-text">{row.bl_number}</b> goes out under {company}. After this it no longer changes; a correction needs {row.role === 'House' ? 'an Admin’s approval and the USD 250 amendment charge' : 'an amendment'}.{admin && !approved ? (ours ? ' Issuing it is your approval, and puts our signature on it.' : ' Issuing it is your approval: it carries our signature.') : ''}</p>
        {err && <p role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}
      </BlPop>
      {adding && <AddBl booking={booking} role={adding} houses={rows.filter((b) => b.role === 'House' && b.status !== 'Cancelled').map((b) => ({ no: b.bl_number, status: b.status }))} onClose={() => setAdding(null)} onAdded={added} />}
    </div>
  )
}

type Side = 'bl' | 'si' | 'both'
/** BL, SI, or the two beside each other: one switch where the preview is. */
function SideSwitch({ at, onPick, all }: { at: Side; onPick: (s: Side) => void; /** there is room for both */ all?: boolean }) {
  return <div role="group" aria-label="What to look at" className="blm-switch">{([['bl', 'BL'], ['si', 'SI'], ...(all ? [['both', 'Side by side']] : [])] as [Side, string][]).map(([k, l]) => <button key={k} type="button" aria-pressed={at === k} onClick={() => onPick(k)}>{l}</button>)}</div>
}

const tidyWeight = (v: string): string => { const n = numOf(v); return n === null ? v.trim() : weightText(n) }
