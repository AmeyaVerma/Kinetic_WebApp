import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Loading } from '../../components/ui/Loading'
import { FileLinks } from '../../components/portalShell/PortalRequests'
import { REQUEST_FILE_BUCKET } from '../../components/portalShell/portalApi'
import { parseFiles, type PortalFile } from '../../lib/portalFiles'
import { uploadMany, uploadSaid } from '../../lib/ffDocs'
import { useAccess } from '../../lib/access'
import { fmtDateTime } from '../../lib/dates'
import { toastError } from '../../components/ui/Toast'
import { useFeature } from '../../lib/features'
import { siFromForm, SI_READER } from '../../lib/siRead'
import { formRows, siTick, slotOf, staysOnRequest, type PaperAsk } from './paperRules'

/** Staff check a paper from a Kinetic customer before it goes on the booking (SQL 3822): an SI field by field, a file by its tick. */
export function AcceptPaper({ ask, onDone, onClose }: { ask: PaperAsk; onDone: () => void; onClose: () => void }) {
  const rows = useMemo(() => (ask.form ? formRows(ask.form, ask.current) : []), [ask])
  const [take, setTake] = useState<ReadonlySet<string>>(() => new Set(rows.filter((r) => r.can && !r.same).map((r) => r.key)))
  const [files, setFiles] = useState<PortalFile[] | null>(ask.form ? [] : null)
  const [pick, setPick] = useState<ReadonlySet<string>>(new Set())
  const [onBooking, setOnBooking] = useState<{ path: string; name: string }[] | null>(null) // copied already, when only the last step failed
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const stays = staysOnRequest(ask)
  const beside = useFeature('bl_si_compare') && !!ask.form && ask.kind === 'nvocc' && !!ask.record_id // the BL screen shows the customer's SI beside the BL (SQL 3741)
  const access = useAccess(), needs = access.loaded ? siTick(ask, access.can) : null
  useEffect(() => {
    if (ask.form) return
    void supabase.from('portal_thread_messages').select('files, created_at').eq('thread_id', ask.thread_id).eq('from_portal', true).order('created_at', { ascending: false }).then(({ data, error }) => {
      if (error) setErr(error.message)
      const last = ((data ?? []) as { files: unknown }[]).map((m) => parseFiles(m.files)).find((f) => f.length) ?? []
      setFiles(last); setPick(new Set(last.map((f) => f.path)))
    })
  }, [ask])
  const flip = (set: ReadonlySet<string>, k: string) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); return n }

  const copy = async (): Promise<{ path: string; name: string }[]> => {
    const chosen = (files ?? []).filter((f) => pick.has(f.path))
    if (stays || !chosen.length) return []
    const got = await Promise.all(chosen.map(async (f) => {
      const { data, error } = await supabase.storage.from(REQUEST_FILE_BUCKET).download(f.path)
      if (error || !data) throw new Error(`${f.name} could not be opened. Try again.`)
      return new File([data], f.name, { type: f.type || data.type })
    }))
    if (ask.kind === 'ff') { const r = await uploadMany(ask.record_id!, slotOf(ask.doc_type)!, got), e = uploadSaid({ ...r, failed: r.failed.filter((x) => !x.twin) }); if (e) throw new Error(e); return [] } // a file that is on the booking already (a second try, or Documents had it) does not hold up the accept
    const out: { path: string; name: string }[] = []
    for (const [i, f] of got.entries()) {
      const path = `${ask.record_id}/portal/${Date.now()}${i}_${f.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)}`
      const up = await supabase.storage.from('booking-documents').upload(path, f, { contentType: f.type || undefined })
      if (up.error) throw new Error(`${f.name}: ${up.error.message}`)
      out.push({ path, name: f.name })
    }
    return out
  }
  /** An SI typed as a form becomes one page among the booking's SI files. It never stops the accept: the fields go on the booking either way. */
  const page = async (): Promise<{ path: string; name: string }[]> => {
    try {
      const { siPaperBlob } = await import('../../lib/pdf/kinetic/klSiForm'), ref = ask.ref ?? 'SI'
      const blob = await siPaperBlob({ ref, by: ask.owner_name ?? 'the customer', on: fmtDateTime(ask.answered_at ?? ask.created_at ?? new Date().toISOString()), rows: rows.map((r) => ({ label: r.label, text: r.now })) })
      const name = `SI_from_customer_${ref.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`, path = `${ask.record_id}/portal/${Date.now()}0_${name}`
      const up = await supabase.storage.from('booking-documents').upload(path, blob, { contentType: 'application/pdf' })
      if (up.error) throw new Error(up.error.message)
      return [{ path, name }]
    } catch { return [] }
  }
  /** What they typed is kept as the reading of that page, so the BL screen compares with their own words. Without it the page is read like any other file. */
  const keepReading = async (path: string) => {
    const { data } = await supabase.rpc('kl_si_list', { p_booking: ask.record_id })
    const f = (data as { files: { id: string; path: string }[] } | null)?.files.find((x) => x.path === path)
    if (f) await supabase.rpc('kl_si_read_save', { p_file: f.id, p_reader: SI_READER, p_read: siFromForm(ask.form!), p_method: 'text' })
  }
  const accept = async () => {
    setBusy(true); setErr('')
    try {
      const done = onBooking ?? (beside ? await page() : await copy())
      setOnBooking(done)
      const { error } = await supabase.rpc('kl_paper_accept', { p_ask: ask.id, p_fields: ask.form ? [...take] : null, p_files: done })
      if (error) throw new Error(error.code === 'PGRST202' ? 'Checking papers is not switched on yet.' : error.message)
      if (beside && done[0]) await keepReading(done[0].path)
      else if (beside) toastError('Accepted. The SI could not be saved as a file, so it does not show beside the BL.')
      onDone()
    } catch (e) { setErr(e instanceof Error ? e.message : 'That did not work. Try again.') }
    setBusy(false)
  }
  const link = ask.kind === 'ff' ? `/freight/${ask.record_id}` : `/nvocc/${encodeURIComponent(ask.ref ?? '')}`
  const box = 'h-4 w-4 shrink-0'
  return (
    <div className="mt-3 rounded-card border border-border bg-surface-head p-3" data-testid="accept-paper">
      {ask.form ? (
        <table className="w-full text-fs-caption">
          <thead><tr className="text-left text-text-muted">{['', 'Field', 'On the booking', 'From the customer'].map((h) => <th key={h || 'tick'} className="px-2 py-1.5 font-medium">{h || <span className="sr-only">Take it</span>}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.key} className="border-t border-border align-top text-text">
              <td className="px-2 py-1.5">{r.can && !r.same && !needs && <input type="checkbox" className={box} aria-label={`Put ${r.label} on the booking`} checked={take.has(r.key)} disabled={busy} onChange={() => setTake((s) => flip(s, r.key))} />}</td>
              <td className="px-2 py-1.5 text-text-muted">{r.label}</td>
              <td className="whitespace-pre-wrap px-2 py-1.5 [overflow-wrap:anywhere]">{r.can ? r.old || '-' : <span className="text-text-muted">Not kept on the booking</span>}</td>
              <td className="whitespace-pre-wrap px-2 py-1.5 font-medium [overflow-wrap:anywhere]">{r.now}{r.same && <span className="font-normal text-text-muted"> · same</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : !files ? <Loading /> : !files.length ? <p className="text-fs-caption text-text-muted">No file on this request.</p> : (
        <ul className="space-y-1.5">{files.map((f) => (
          <li key={f.path} className="flex items-center gap-2">{!stays && <input type="checkbox" className={box} aria-label={`Put ${f.name} on the booking`} checked={pick.has(f.path)} disabled={busy || !!onBooking} onChange={() => setPick((s) => flip(s, f.path))} />}<FileLinks files={[f]} /></li>
        ))}</ul>
      )}
      {!ask.form && stays && <p className="mt-2 text-fs-caption text-text-muted">This paper stays on the request.</p>}
      {err && <p className="mt-2 text-fs-caption text-danger" role="alert">{err}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {needs ? <span className="text-fs-caption text-text-muted">{needs}</span> : <Button size="sm" disabled={busy || !access.loaded || !files || (!ask.form && !stays && !pick.size)} why="Tick at least one file" onClick={() => void accept()}>{busy ? 'One moment…' : 'Accept'}</Button>}
        <Button size="sm" variant="secondary" disabled={busy} onClick={onClose}>Close</Button>
        {ask.record_id && <Link to={link} className="text-fs-caption font-medium text-link hover:underline">Open the booking</Link>}
      </div>
    </div>
  )
}
