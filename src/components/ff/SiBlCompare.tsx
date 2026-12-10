import { useEffect, useState } from 'react'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { approveFile, type DocFile } from '../../lib/ffDocs'
import { COMPARE_FIELDS, readCompare, sameValue, type CompareValues } from '../../lib/docCompare'

/**
 * A25 (10 Dec spec): two panes, the source (SI, or the HBL for an MBL draft) on the left and the draft on the right, text differences in yellow.
 * The badge counts the differences. "Approve BL draft" stays disabled until the person ticks "I have checked the differences".
 * Reading uses the PDF's text layer in the browser; a scanned file cannot be read and is compared by eye.
 */
export function SiBlCompare({ source, sourceLabel, draft, draftLabel, onApproved, onClose }: { source: DocFile; sourceLabel: string; draft: DocFile; draftLabel: string; onApproved: () => void; onClose: () => void }) {
  const [a, setA] = useState<{ values: CompareValues; scanned: boolean } | null>(null)
  const [b, setB] = useState<{ values: CompareValues; scanned: boolean } | null>(null)
  const [checked, setChecked] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    let live = true
    void Promise.all([readCompare(source).catch(() => null), readCompare(draft).catch(() => null)]).then(([x, y]) => { if (live) { setA(x ?? { values: {} as CompareValues, scanned: true }); setB(y ?? { values: {} as CompareValues, scanned: true }) } })
    return () => { live = false }
  }, [source, draft])
  if (!a || !b) return <Loading />
  const diff = (f: (typeof COMPARE_FIELDS)[number]) => !sameValue(a.values[f] ?? '', b.values[f] ?? '')
  const n = COMPARE_FIELDS.filter(diff).length
  const unread = a.scanned || b.scanned
  const approve = async () => { const err = await approveFile(draft.id, true); setMsg(err ?? 'Approved.'); if (!err) onApproved() }
  return (
    <div className="mt-2 rounded-card border border-line bg-surface p-4" data-testid="si-bl-compare">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm font-semibold text-heading">{sourceLabel} vs {draftLabel}</p>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${n === 0 && !unread ? 'bg-[#DCFCE7] text-[#166534]' : 'bg-[#FEF3C7] text-[#92400E]'}`} data-testid="diff-badge">{unread ? 'Could not read one file, check by eye' : `${n} difference${n === 1 ? '' : 's'}`}</span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}>Close</Button>
      </div>
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
        <thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="w-40 py-1.5">Field</th><th>{sourceLabel}</th><th>{draftLabel}</th></tr></thead>
        <tbody>{COMPARE_FIELDS.map((f) => (
          <tr key={f} className="border-b border-line align-top last:border-0">
            <td className="py-1.5 text-xs text-muted">{f}</td>
            <td className={`px-1 py-1.5 text-xs ${diff(f) ? 'bg-[#FEF9C3]' : ''}`}>{a.values[f] || <span className="text-muted">not found</span>}</td>
            <td className={`px-1 py-1.5 text-xs ${diff(f) ? 'bg-[#FEF9C3]' : ''}`}>{b.values[f] || <span className="text-muted">not found</span>}</td>
          </tr>))}</tbody></table></div>
      <label className="mt-3 flex items-center gap-2 text-sm text-heading"><input type="checkbox" className="accent-primary" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I have checked the differences</label>
      <div className="mt-2 flex items-center gap-3"><Button size="sm" disabled={!checked || !!draft.approved_at} onClick={() => void approve()}>{draft.approved_at ? 'Already approved' : 'Approve BL draft'}</Button>{msg && <span className="text-xs text-muted">{msg}</span>}</div>
    </div>
  )
}
