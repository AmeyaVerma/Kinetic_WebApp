import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { RefreshCw } from 'lucide-react'
import { backfillAll, lastAutoCheck, lastAutoRun, type BackfillRow } from '../../lib/blSync'
import { fmtDateTime } from '../../lib/dates'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'

/**
 * 18 Dec (Siddharth): "once this is pushed, please sync all data from the mbl hbl once checked into the bookings".
 * Settings > Documents (Admin, RKS): reads every booking's current HBL and MBL again in this browser (scans by OCR), checks them as the
 * Documents tab does, and fills the clean ones (empty booking fields and Container info only; each fill is logged with before and after,
 * SQL 1370). Bookings with discrepancies are listed with what differs and nothing is written to them. No mail or bell is sent for these reads.
 */
interface ServerRun { started_at: string; finished_at: string | null; files_read: number; bookings_checked: number; bookings_filled: number; summary: string[]; error: string | null }
const TONE: Record<BackfillRow['status'], string> = {
  synced: 'text-ok', 'nothing new': 'text-muted', discrepancies: 'text-accent-coral', 'not confirmed': 'text-wa', 'could not read': 'text-wa', error: 'text-accent-coral',
}
export function BlSyncAllSection({ rks }: { rks: boolean }) {
  const [rows, setRows] = useState<BackfillRow[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [done, setDone] = useState<number | null>(null)
  const go = async () => {
    setBusy(true); setRows([]); setDone(null); setProgress('Finding bookings with an HBL and MBL…')
    const all = await backfillAll(rks, (r, i, n) => { setRows((x) => [...x, r]); setProgress(`${i + 1} of ${n} checked`) }, setProgress)
    setBusy(false); setProgress(''); setDone(all.length)
  }
  const count = (s: BackfillRow['status']) => rows.filter((r) => r.status === s).length
  // 19 Dec: the background run (an Admin's browser, once a session) after the reader improves; what it did last, on this browser
  const auto = lastAutoRun()
  const checked = lastAutoCheck()
  const [showAuto, setShowAuto] = useState(false)
  // 19 Dec (Ameya: "run automatically every 20 seconds"): the server's own run (SQL 1620/1621, edge function bl-auto-check)
  const [server, setServer] = useState<{ on: boolean; last: ServerRun | null } | null>(null)
  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase.from('bl_auto_runs').select('started_at, finished_at, files_read, bookings_checked, bookings_filled, summary, error').order('started_at', { ascending: false }).limit(1)
      if (error) return   // SQL 1620 not applied yet: the browser run below is the only one
      setServer({ on: true, last: ((data as ServerRun[] | null) ?? [])[0] ?? null })
    })()
  }, [])
  const [showServer, setShowServer] = useState(false)
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><RefreshCw size={16} className="text-primary" /> Check and sync all bookings from their HBL and MBL</span>} />
      <div className="space-y-3 px-5 pb-5" data-testid="bl-sync-all">
        <p className="text-xs text-muted">Every booking with an HBL and an MBL uploaded is checked again. Where nothing disagrees, its empty fields and Container info are filled from the BLs. Nothing already on a booking is changed. Bookings that disagree are listed below and left as they are. Keep this page open until it finishes; scanned BLs take longer.</p>
        <div className="flex items-center gap-3">
          <Button size="sm" disabled={busy} onClick={() => void go()} data-testid="bl-sync-all-run">{busy ? 'Checking…' : 'Check and sync all'}</Button>
          {progress && <span className="text-xs text-muted">{progress}</span>}
        </div>
        {server && (
          <p className="text-xs text-muted" data-testid="bl-sync-server">The server also checks by itself, every 20 seconds, with no browser open: new and changed HBLs, MBLs and SIs (digital PDFs) are read, each HBL is checked against its MBL (or its SI when there is no MBL), clean bookings are filled, and containers printed on both documents are added to Container info. Scans and photos need OCR, so they are read when the booking is opened.
            {server.last ? <> Last run {fmtDateTime(server.last.started_at)}: {server.last.files_read} file{server.last.files_read === 1 ? '' : 's'} read, {server.last.bookings_checked} booking{server.last.bookings_checked === 1 ? '' : 's'} checked, {server.last.bookings_filled} filled{server.last.error ? ` (stopped: ${server.last.error})` : server.last.finished_at ? '' : ' (still running)'}.{server.last.summary.length > 0 && <> <button type="button" className="text-primary underline" onClick={() => setShowServer(!showServer)}>{showServer ? 'Hide' : 'Show'} what it did</button></>}</> : ' It has not run yet.'}
          </p>
        )}
        {showServer && server?.last && <ul className="list-disc rounded-btn border border-line py-2 pl-8 pr-3 text-xs text-muted">{server.last.summary.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        <p className="text-xs text-muted" data-testid="bl-sync-auto">{server ? 'An Admin\'s browser also reads, about 20 seconds after an Admin opens RKS, the bookings whose BLs need OCR or were read by an older reader, and fills the clean ones.' : 'This also runs by itself: about 20 seconds after an Admin opens RKS, bookings whose BLs were read by an older reader are read again and the clean ones filled.'}{checked ? ` Last looked on this browser ${fmtDateTime(checked)}.` : ''}
          {auto && auto.rows.length > 0 && <> Last automatic run {fmtDateTime(auto.at)}: {auto.rows.filter((r) => r.status === 'synced').length} filled, {auto.rows.filter((r) => r.status === 'discrepancies' || r.status === 'not confirmed').length} held back{auto.done ? '' : ' (stopped part way)'}. <button type="button" className="text-primary underline" onClick={() => setShowAuto(!showAuto)}>{showAuto ? 'Hide' : 'Show'} the list</button></>}</p>
        {showAuto && auto && rows.length === 0 && (
          <div className="divide-y divide-line rounded-btn border border-line text-xs">
            {auto.rows.map((r) => (
              <div key={r.id} className="px-3 py-2">
                <div className="flex gap-2"><span className="font-mono font-semibold text-heading">{r.ref}</span><span className={TONE[r.status]}>{r.status}</span></div>
                <ul className="mt-0.5 list-disc pl-5 text-muted">{r.detail.map((d, i) => <li key={i}>{d}</li>)}</ul>
              </div>
            ))}
          </div>
        )}
        {done !== null && <p className="text-xs text-heading">{done === 0 ? 'No booking has both an HBL and an MBL uploaded.' : `${done} checked: ${count('synced')} filled, ${count('nothing new')} already complete, ${count('discrepancies')} with discrepancies, ${count('not confirmed')} not confirmed, ${count('could not read') + count('error')} could not be read.`}</p>}
        {rows.length > 0 && (
          <div className="divide-y divide-line rounded-btn border border-line text-xs">
            {rows.map((r) => (
              <div key={r.id} className="px-3 py-2">
                <div className="flex gap-2"><span className="font-mono font-semibold text-heading">{r.ref}</span><span className={TONE[r.status]}>{r.status}</span></div>
                <ul className="mt-0.5 list-disc pl-5 text-muted">{r.detail.map((d, i) => <li key={i}>{d}</li>)}</ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  )
}
