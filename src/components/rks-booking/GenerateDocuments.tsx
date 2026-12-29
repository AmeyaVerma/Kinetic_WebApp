import { useEffect, useState } from 'react'
import { useAccess } from '../../lib/access'
import { useFeature } from '../../lib/features'
import { blockReason, useFfGate } from '../../lib/kycBlock'
import { checklistFor } from '../../lib/docChecklist'
import { docNotReady } from '../../lib/docReady'
import { SLOTS, certFreight, listDraftKinds, slotLabel, type DocFile } from '../../lib/ffDocs'
import type { DocKind } from '../../lib/docSpec'
import type { FfShipment } from '../../lib/types'
import { IssueDocumentDialog } from '../ff/IssueDocumentDialog'

/** The papers the ERP makes for this freight booking (arrival notice, freight certificate). The uploaded drafts are not made here. */
export function makeable(f: FfShipment, files: DocFile[]): { key: string; label: string; kind: DocKind }[] {
  const listed = new Set<string>(checklistFor(f, files).map((c) => c.slot))
  return SLOTS.filter((s) => s.generate && s.generate !== 'HBL_DRAFT' && listed.has(s.key)).map((s) => ({ key: s.key, label: slotLabel(s.key, f.bookingType), kind: s.generate! }))
}

/** Siddharth, 29 Dec: the Generate buttons of the Documents tab, on the Lifecycle too. Same right, same checks, same window. */
export function GenerateDocuments({ shipment: f, files, onIssued }: { shipment: FfShipment; files: DocFile[]; onIssued: () => void }) {
  const kyc = useFfGate(f.dbId), certRule = useFeature('freight_certificate')
  const [sellIn, setSellIn] = useState<boolean | null>(null), [drafts, setDrafts] = useState<Record<string, string>>({}), [kind, setKind] = useState<DocKind | null>(null)
  useEffect(() => {
    if (!f.dbId) return
    let on = true
    void listDraftKinds(f.dbId).then((d) => { if (on) setDrafts(d) })
    if (certRule && f.bookingType === 'Import') void certFreight(f).then((x) => { if (on) setSellIn(x.lines.length > 0 && !x.other) })
    return () => { on = false }
  }, [f, certRule, files, kind])
  return (
    <div className="mt-3 divide-y rounded-btn border" style={{ borderColor: 'var(--bk-row)' }} data-testid="generate-documents">
      {makeable(f, files).map((d) => {
        const issued = files.find((x) => x.slot === d.key && x.kind === 'issued' && x.status !== 'Superseded'), draft = drafts[d.key]
        const why = kyc?.blocked ? `Blocked: ${blockReason(kyc)}` : !issued && !draft ? docNotReady(d.kind, f, files, sellIn, certRule) : null
        return (
          <div key={d.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5" style={{ borderColor: 'var(--bk-row)' }}>
            <div className="min-w-0 flex-1 max-md:basis-full">
              <p className="text-[13px] font-semibold">{d.label}</p>
              <p className="bk-muted text-[12px]">{why ?? (issued ? `Issued${issued.doc_number ? `, ${issued.doc_number}` : ''}` : draft ? 'Draft saved' : 'Ready to make')}</p>
            </div>
            <button type="button" className={`bk-btn bk-btn-sm ${issued || why ? '' : 'bk-btn-primary'}`} disabled={!!why} onClick={() => setKind(d.kind)}>{issued ? 'Re-issue' : draft ? 'Open draft' : 'Generate'}</button>
          </div>
        )
      })}
      {kind && <IssueDocumentDialog kind={kind} shipment={f} onClose={() => setKind(null)} onIssued={onIssued} />}
    </div>
  )
}

export function useMayGenerate(f: FfShipment, files: DocFile[]): boolean {
  const access = useAccess()
  return !!f.dbId && access.can('rb.documents.generate.use') && makeable(f, files).length > 0
}
