import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../../lib/supabaseClient'
import { fmtDateTime } from '../../../lib/dates'
import type { KlBlRow } from './useKlBl'
import { BlPop } from './parts'

/** One correction, cancellation or taken-back release of a House BL (SQL 4074). */
export interface BlCorrection { id: string; kind: 'correct' | 'cancel' | 'unrelease'; reason: string; status: 'Pending' | 'Approved' | 'Rejected'; by: string | null; at: string; decided_by: string | null; decided_at: string | null; reject_reason: string | null; usd: number | null }
export interface BlFinal { /** the customer confirmed it or it is issued: it changes only by a correction */ final: boolean; /** USD of the amendment charge that is on no invoice yet */ left: number; /** an approved correction has opened it again */ open: boolean; list: BlCorrection[] }

/** null: nothing to say (a Master BL, another company, or not read yet). */
export function useBlFinal(blId: string, on: boolean, version: number, status: string) {
  const [got, setGot] = useState<{ id: string; s: BlFinal | null } | null>(null), [n, setN] = useState(0)
  useEffect(() => {
    if (!on) return
    let live = true
    void supabase.rpc('kl_bl_final_state', { p_bl: blId }).then(({ data, error }) => { if (live && !error) { const d = data as BlFinal | null; setGot({ id: blId, s: d && { ...d, left: Number(d.left) } }) } })
    return () => { live = false }
  }, [blId, on, version, status, n])
  const load = useCallback(() => setN((x) => x + 1), [])
  return { state: on && got?.id === blId ? got.s : null, load }
}

export const waitingOf = (s: BlFinal | null) => s?.list.find((c) => c.status === 'Pending') ?? null

/** What the maker says above the steps. Plain, so a test can read it. */
export function finalSays(s: BlFinal | null, status: string, admin: boolean): string | null {
  if (!s || status === 'Cancelled') return null
  const w = waitingOf(s), no = s.list[0]?.kind === 'correct' && s.list[0].status === 'Rejected' ? s.list[0] : null
  if (w) return `A correction is waiting for an Admin: ${w.reason}. Asked by ${w.by ?? 'staff'}, ${fmtDateTime(w.at)}.`
  if (s.final) return `${status === 'Draft' ? 'The customer has confirmed this BL' : 'This BL is issued'}, so it no longer changes. For a change use Correct this BL, under More${admin ? '' : ': an Admin approves it'}, with the USD 250 amendment charge.${no ? ` The last request was not approved${no.reject_reason ? `: ${no.reject_reason}` : ''}.` : ''}`
  if (s.open) { const c = s.list.find((x) => x.kind === 'correct' && x.status === 'Approved'); return `Open for a correction${c ? `: ${c.reason}. Approved by ${c.decided_by ?? 'an Admin'}` : ''}. Change it, send the new draft to the customer, and issue it again under the same number.` }
  return null
}

export function BlFinalNote({ s, status, admin, invoices }: { s: BlFinal | null; status: string; admin: boolean; invoices: string }) {
  const text = finalSays(s, status, admin)
  if (!text) return null
  return <div className="mb-4 rounded-[10px] border border-border bg-surface px-4 py-3 text-[14px] text-text-2" data-testid="bl-final">
    <p>{text}</p>
    {!!s && s.left > 0 && <p className="mt-1"><span className="blm-warn">USD {s.left} of the BL amendment charge is on no invoice yet.</span> <Link className="blm-link" to={invoices}>Open Invoicing</Link></p>}
    {waitingOf(s) && admin && <Link className="blm-link" to="/approvals">Open Approvals</Link>}
  </div>
}

type Ask = 'correct' | 'cancel' | 'unrelease'
/** Correct, cancel or take back the release of a House BL. A correction by staff waits for an Admin; an Admin's own opens the BL at once. */
export function BlCorrectButtons({ row, s, admin, onDone }: { row: KlBlRow; s: BlFinal; admin: boolean; onDone: (say: string) => Promise<void> }) {
  const [ask, setAsk] = useState<Ask | null>(null), [why, setWhy] = useState(''), [back, setBack] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const wait = waitingOf(s), out = row.status === 'Issued' || row.status === 'Released', paper = out && row.bl_type === 'Original'
  if (row.status === 'Cancelled') return null
  const open = (k: Ask) => { setAsk(k); setWhy(''); setBack(false); setErr('') }
  const go = async () => {
    setBusy(true); setErr('')
    const { data, error } = ask === 'correct' ? await supabase.rpc('kl_bl_correct_ask', { p_bl: row.id, p_reason: why.trim(), p_originals: back }) : await supabase.rpc('kl_bl_undo', { p_bl: row.id, p_kind: ask!, p_reason: why.trim(), p_originals: back })
    if (error) { setBusy(false); setErr(error.message); return }
    window.dispatchEvent(new Event('kl-release-changed'))
    await onDone(ask === 'correct' ? (data === 'waiting' ? 'Sent to an Admin. The BL stays as it is until it is approved.' : `${row.bl_number} is open again for the correction.`) : ask === 'cancel' ? `${row.bl_number} is cancelled. Its number is not used again.` : `${row.bl_number} is back to Issued.`)
    setBusy(false); setAsk(null)
  }
  const btn = (label: string, k: Ask) => <button type="button" className="blm-btn" disabled={!!wait} title={wait ? 'A correction is waiting for an Admin' : undefined} onClick={() => open(k)}>{label}</button>
  const title = ask === 'correct' ? `Correct ${row.bl_number}` : ask === 'cancel' ? `Cancel ${row.bl_number}?` : `Take back the release of ${row.bl_number}?`
  const yes = ask === 'correct' ? (admin ? 'Open it for the correction' : 'Send to an Admin') : ask === 'cancel' ? 'Cancel this BL' : 'Take it back'
  return <>
    {s.final && btn('Correct this BL', 'correct')}
    {admin && row.status === 'Released' && btn('Take back the release', 'unrelease')}
    {admin && (s.final || s.open) && btn('Cancel this BL', 'cancel')}
    <BlPop open={!!ask} onClose={() => { if (!busy) setAsk(null) }} title={title} footer={<>
      <button type="button" className="blm-btn" disabled={busy} onClick={() => setAsk(null)}>Close</button>
      <button type="button" className="blm-btn is-main" disabled={busy || why.trim().length < 5 || (paper && ask !== 'unrelease' && !back)} onClick={() => void go()}>{busy ? 'One moment…' : yes}</button></>}>
      <div className="space-y-3 text-[14px] text-text-2" data-testid="bl-correct">
        {ask === 'correct' && <p>{admin ? 'The BL opens again under the same number.' : 'An Admin approves it first; then the BL opens again under the same number.'} The customer confirms the new draft, and <b className="text-text">USD 250 BL amendment charges</b> go on an invoice before it is issued again.</p>}
        {ask === 'cancel' && <p>The BL is no longer valid. It stays in the list as cancelled, with your reason.</p>}
        {ask === 'unrelease' && <p>For a BL marked as released by mistake. It goes back to Issued.</p>}
        <label className="block"><span className="blm-lab">{ask === 'correct' ? 'What has to be corrected' : 'Reason'}</span>
          <textarea data-first rows={3} className="blm-in" style={{ fontFamily: 'inherit' }} value={why} placeholder={ask === 'correct' ? 'e.g. consignee address, seal number of the second container' : undefined} onChange={(e) => setWhy(e.target.value)} /></label>
        {paper && ask !== 'unrelease' && <label className="flex min-h-9 items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={back} onChange={(e) => setBack(e.target.checked)} />All 3 originals are back with us</label>}
        {err && <p role="alert" className="text-danger">{err}</p>}
      </div>
    </BlPop>
  </>
}

const KIND: Record<BlCorrection['kind'], string> = { correct: 'Correction', cancel: 'Cancelled', unrelease: 'Release taken back' }
export function BlCorrectionList({ list }: { list: BlCorrection[] }) {
  if (!list.length) return null
  return <><h4 className="mb-2 mt-5 text-[13.5px] font-semibold text-text">Corrections</h4>
    <table className="w-full text-[13.5px]"><thead><tr className="text-left text-text-muted">{['What', 'Reason', 'Asked by', 'Answer'].map((h) => <th key={h} scope="col" className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead>
      <tbody>{list.map((c) => <tr key={c.id} className="border-t border-border align-top"><td className="py-2 pr-3">{KIND[c.kind]}{c.usd ? `, USD ${Number(c.usd)}` : ''}</td><td className="py-2 pr-3">{c.reason}</td><td className="py-2 pr-3">{c.by}, {fmtDateTime(c.at)}</td>
        <td className="py-2">{c.status === 'Pending' ? 'Waiting for an Admin' : `${c.status === 'Rejected' ? 'Not approved' : 'Approved'} by ${c.decided_by ?? 'an Admin'}${c.reject_reason ? `: ${c.reject_reason}` : ''}`}</td></tr>)}</tbody></table></>
}
