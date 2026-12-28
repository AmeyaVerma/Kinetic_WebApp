import { useEffect, useState } from 'react'
import { Modal } from '../ui/Modal'
import { DialogFocus } from '../ui/DialogFocus'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { Act, Say } from './bits'
import { amt, loadHistory, PER, portName, type LcHistoryRow, type LcSheet, type LcWho } from '../../lib/localCharges'

/** Every rate ever saved for this port and direction: who, when, from which day. */
export function LocalHistory({ s, party, onClose }: { s: LcSheet; party: LcWho | null; onClose: () => void }) {
  const [rows, setRows] = useState<LcHistoryRow[] | null>(null); const [bad, setBad] = useState('')
  useEffect(() => { let live = true; void loadHistory(s.port.id, s.dir, party).then((r) => { if (live) setRows(r) }, (e: Error) => { if (live) setBad(e.message) }); return () => { live = false } }, [s.port.id, s.dir, party?.id, party?.agent]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal open wide onClose={onClose} title="History" subtitle={`${portName(s.port.name)}, ${s.dir.toLowerCase()}${party ? `, ${party.name}` : ', standard rates'}`} footer={<Act onClick={onClose}>Close</Act>}>
      <div className="lc-dialog"><DialogFocus />{bad && <Say bad>{bad}</Say>}{!rows && !bad && <p className="text-[14px] text-text-muted">Loading…</p>}
        {rows && !rows.length && <p className="text-[14px] text-text">Nothing saved yet.</p>}
        <ul className="divide-y divide-border" data-testid="lc-history">{rows?.map((r) => (
          <li key={r.id} className="grid gap-x-4 gap-y-0.5 py-2.5 text-[14px] md:grid-cols-[1.2fr_1.6fr_1.2fr]">
            <span className="font-semibold text-text">{r.name}</span>
            <span className="text-text">{r.removed ? (party ? 'Back to the standard rate' : 'Removed') : r.per === 'container' ? r.amounts.map((a) => `${a.type} ${Number(a.amount) === 0 ? 'free' : amt(a.amount)}`).join(', ') : `${Number(r.amount) === 0 ? 'Free' : amt(r.amount)} per ${PER[r.per]}`}{!r.removed && r.currency !== 'INR' ? ` ${r.currency}` : ''}
              <span className="block text-[13px] text-text-muted">From {fmtDate(r.from)}{r.to ? ` to ${fmtDate(r.to)}` : ''}{r.replaced ? ', corrected later for the same date' : ''}</span></span>
            <span className="text-[13px] text-text-muted">{r.by ?? 'A person'}, {fmtDateTime(r.at)}</span>
          </li>))}</ul></div>
    </Modal>
  )
}
