import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '../ui/Button'
import { slotLabel } from '../../lib/ffDocs'
import { filingNotes, type Chosen, type FilingNote } from '../../lib/docFiles'

interface Ask { notes: FilingNote[]; chosen: Chosen[]; go: (list: Chosen[]) => void }

/** Asks once before files are stored under a row they do not seem to belong to (F106, F107). Nothing to ask: they go straight through. */
export function useFilingAsk(ffId: string | undefined) {
  const [ask, setAsk] = useState<Ask | null>(null)
  const start = async (chosen: Chosen[], go: (list: Chosen[]) => void) => {
    const notes = ffId ? await filingNotes(ffId, chosen).catch(() => []) : []
    if (notes.length) setAsk({ notes, chosen, go }); else go(chosen)
  }
  const done = (list: Chosen[] | null) => { const a = ask; setAsk(null); if (a && list) a.go(list) }
  const drafts = ask?.notes.filter((n) => n.draft) ?? [], reads = ask?.notes.filter((n) => n.as) ?? [], one = new Set(reads.map((n) => n.as))
  const panel = ask && (
    <div role="alertdialog" aria-label="Check before uploading" className="rounded-card border border-line bg-was p-3 text-xs text-body" data-testid="filing-ask">
      <ul className="space-y-1.5">
        {ask.notes.map((n, i) => <li key={i} className="flex gap-2"><AlertTriangle size={14} className="mt-0.5 shrink-0 text-wa" /><span className="min-w-0 break-words"><b className="text-heading">{n.file.name}</b>: {n.text}</span></li>)}
      </ul>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {drafts.length > 0 && <Button size="sm" className="max-sm:min-h-10" onClick={() => done(ask.chosen.map((c) => { const d = drafts.find((n) => n.file === c.file)?.draft; return d ? { ...c, slot: d } : c }))}>File as draft</Button>}
        {reads.length > 0 && <Button size="sm" className="max-sm:min-h-10" onClick={() => done(ask.chosen.map((c) => ({ ...c, slot: reads.find((n) => n.file === c.file)?.as ?? c.slot })))}>File as {one.size === 1 ? slotLabel(reads[0].as!) : 'they read'}</Button>}
        <Button size="sm" className="max-sm:min-h-10" variant="secondary" onClick={() => done(ask.chosen)}>{drafts.length || reads.length ? 'Keep as chosen' : 'Upload anyway'}</Button>
        <Button size="sm" className="max-sm:min-h-10" variant="ghost" onClick={() => done(null)}>Cancel</Button>
      </div>
    </div>
  )
  return { start, panel }
}
