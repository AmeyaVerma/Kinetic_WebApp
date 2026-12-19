import { useState } from 'react'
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
const TONE: Record<BackfillRow['status'], string> = {
  synced: 'text-ok', 'nothing new': 'text-muted', checked: 'text-ok', discrepancies: 'text-accent-coral', 'not confirmed': 'text-wa', 'could not read': 'text-wa', error: 'text-accent-coral', stopped: 'text-wa',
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
  // 19 Dec: the background run (every 20 seconds while RKS is open, one browser at a time); what it did last, on this browser
  const auto = lastAutoRun()
  const checked = lastAutoCheck()
  const [showAuto, setShowAuto] = useState(false)
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><RefreshCw size={16} className="text-primary" /> Check and sync all bookings from their HBL and MBL</span>} />
      <div className="space-y-3 px-5 pb-5" data-testid="bl-sync-all">
        <p className="text-xs text-muted">Every booking with an HBL and an MBL uploaded (or their drafts, or the SI when there is no MBL) is checked again. Where the finals agree, its empty fields and Container info are filled from the BLs; drafts are only checked. Nothing already on a booking is changed. Bookings that disagree are listed below and left as they are. Keep this page open until it finishes; scanned BLs take longer.</p>
        <div className="flex items-center gap-3">
          <Button size="sm" disabled={busy} onClick={() => void go()} data-testid="bl-sync-all-run">{busy ? 'Checking…' : 'Check and sync all'}</Button>
          {progress && <span className="text-xs text-muted">{progress}</span>}
        </div>
        <p className="text-xs text-muted" data-testid="bl-sync-auto">This also runs by itself: 20 seconds after anyone who can use Check BL opens RKS, and every 20 seconds after that, bookings whose BLs have not been read by the current reader are read and the clean ones filled. One browser does it at a time.{checked ? ` Last looked on this browser ${fmtDateTime(checked)}.` : ''}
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
        {done !== null && <p className="text-xs text-heading">{done === 0 ? 'No booking has an HBL (or HBL draft) with an MBL, MBL draft or SI uploaded.' : `${done} checked: ${count('synced')} filled, ${count('nothing new')} already complete, ${count('checked')} drafts with nothing that disagrees, ${count('discrepancies')} with discrepancies, ${count('not confirmed')} not confirmed, ${count('could not read') + count('error')} could not be read.`}</p>}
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
