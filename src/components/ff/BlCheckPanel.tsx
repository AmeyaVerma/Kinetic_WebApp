import { useState } from 'react'
import { AlertTriangle, CheckCircle2, HelpCircle, ShieldAlert } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { fmtDateTime } from '../../lib/dates'
import { confirmBlCheck, type BlCheck } from '../../lib/blReader'
import { useCompanyKind } from '../../lib/company'

/**
 * 7 Dec (Phases 36/37), RKS Documents tab: the latest check of the HBL and of the MBL. Each field shows ✓ (matches), ⚠ (differs, both
 * values) or ? (could not be read). A person confirms the result with a note. On an import (delivery agent) or an export (origin agent), a BL whose agent is not RKS
 * Global Logistics shows a red flag until someone confirms it or a newer BL passes.
 */
export function blFlag(checks: BlCheck[], hasRule: boolean): BlCheck | null {
  if (!hasRule) return null
  for (const slot of ['HBL', 'MBL'] as const) {
    const latest = checks.find((c) => c.slot === slot)
    if (latest && latest.delivery_agent_ok === false && !latest.confirmed_at) return latest
  }
  return null
}

export function BlCheckPanel({ checks, isImport, isExport = false, canEdit, onChanged }: { checks: BlCheck[]; isImport: boolean; isExport?: boolean; canEdit: boolean; onChanged: () => void }) {
  const latest = (['HBL', 'MBL'] as const).map((s) => checks.find((c) => c.slot === s)).filter(Boolean) as BlCheck[]
  const flag = blFlag(checks, isImport || isExport)
  // 18 Dec: the agent the BL must name is the booking's own company (RKS at RKS, Kinetic at Kinetic), as in SQL 1285.
  const ownName = useCompanyKind() === 'kinetic' ? 'Kinetic International Logistics' : 'RKS Global Logistics'
  if (latest.length === 0) return null
  return (
    <div className="space-y-2" data-testid="bl-checks">
      {flag && (
        <div className="flex items-start gap-2 rounded-btn border border-accent-coral/50 bg-accent-coral/10 px-3 py-2 text-[13px] text-accent-coral" data-testid="bl-agent-flag">
          <ShieldAlert size={16} className="mt-0.5 shrink-0" />
          <span><b>{isExport ? 'Origin agent' : 'Delivery agent'} is not {ownName}</b> on the {flag.slot}{(isExport ? flag.read?.origin_agent : flag.read?.delivery_agent) ? ` (it says “${isExport ? flag.read?.origin_agent : flag.read?.delivery_agent}”)` : ' (it could not be read)'}. Upload a corrected {flag.slot}, or confirm below with a reason.</span>
        </div>
      )}
      {latest.map((c) => <CheckCard key={c.id} c={c} canEdit={canEdit} onChanged={onChanged} />)}
    </div>
  )
}

function CheckCard({ c, canEdit, onChanged }: { c: BlCheck; canEdit: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(c.status !== 'ok' && !c.confirmed_at)
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')
  const tone = c.status === 'ok' ? 'border-primary/40' : c.status === 'mismatch' ? 'border-accent-coral/50' : 'border-wa/50'
  const head = c.status === 'ok' ? 'Matches the booking' : c.status === 'mismatch' ? `${c.mismatches || ''} difference${c.mismatches === 1 ? '' : 's'} with the booking`.trim() : 'Some fields could not be read'
  const confirm = async () => { const err = await confirmBlCheck(c.id, note); setMsg(err ?? 'Confirmed.'); if (!err) { setNote(''); onChanged() } }
  return (
    <div className={`rounded-card border ${tone} bg-surface`}>
      <button type="button" className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5 text-left" onClick={() => setOpen(!open)}>
        <span className="text-sm font-semibold text-heading">{c.slot} check</span>
        <span className={`text-[12.5px] ${c.status === 'ok' ? 'text-ok' : c.status === 'mismatch' ? 'text-accent-coral' : 'text-wa'}`}>{head}</span>
        {c.read?._scanned && <span className="rounded-badge bg-was px-2 py-0.5 text-[10.5px] font-semibold text-wa">Scanned file: needs OCR, check by hand</span>}
        {c.confirmed_at && <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[10.5px] text-muted">Confirmed by {c.confirmed_by} · {fmtDateTime(c.confirmed_at)}</span>}
        <span className="ml-auto text-[11px] text-muted">{c.created_by_name ?? '—'} · {fmtDateTime(c.created_at)}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-4 py-3">
          <table className="w-full text-left text-[12.5px]">
            <thead><tr className="text-[10.5px] uppercase tracking-wide text-muted"><th className="w-6" /><th className="py-1 font-medium">Field</th><th className="py-1 font-medium">On the BL</th><th className="py-1 font-medium">On the booking</th></tr></thead>
            <tbody>
              {c.results.map((r) => (
                <tr key={r.field} className="border-t border-line align-top">
                  <td className="py-1.5">
                    {r.status === 'match' ? <CheckCircle2 size={14} className="text-ok" /> : r.status === 'differs' ? <AlertTriangle size={14} className="text-accent-coral" /> : r.status === 'unreadable' ? <HelpCircle size={14} className="text-wa" /> : <span className="text-muted">–</span>}
                  </td>
                  <td className="py-1.5 pr-3 text-heading">{r.label}</td>
                  <td className="max-w-[16rem] break-words py-1.5 pr-3 font-mono text-[11.5px]">{r.status === 'unreadable' ? <span className="font-sans text-wa">could not read</span> : String(r.bl ?? '')}{r.detail ? <span className="block font-sans text-[11px] text-accent-coral">{r.detail}</span> : null}</td>
                  <td className="max-w-[16rem] break-words py-1.5 font-mono text-[11.5px] text-muted">{r.status === 'not on booking' ? <span className="font-sans">not on the booking</span> : String(r.booking ?? '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {c.confirm_note && <p className="text-[12px] text-body">Note: {c.confirm_note}</p>}
          {!c.confirmed_at && canEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <TextInput className="!py-1 min-w-[16rem] flex-1 text-[12px]" placeholder={c.status === 'ok' ? 'Note (optional)' : 'Why the differences are fine (required)'} value={note} onChange={(e) => setNote(e.target.value)} />
              <Button size="sm" disabled={c.status !== 'ok' && !note.trim()} className="disabled:opacity-50" onClick={() => void confirm()}>Confirm</Button>
            </div>
          )}
          {msg && <p className="text-[11.5px] text-muted">{msg}</p>}
        </div>
      )}
    </div>
  )
}
