import { useState } from 'react'
import { Upload, ExternalLink } from 'lucide-react'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { Field, TextInput } from '../ui/Field'
import { useDataStore } from '../../store/useDataStore'
import type { Party } from '../../lib/types'
import { openInTab } from '../../lib/openFile'
import { supabase } from '../../lib/supabaseClient'
import { PartyKycCard } from '../kyc/PartyKycCard'

/** Document Space — real Storage upload; raises a party_document Approvals
    entry so Admin is notified (not on RKS: an upload asks for no approval there, Ameya 14 Dec).
    Shared by AddPartyPage (post-create) and PartyDetailPage. */
export function PartyDocumentsSection({ party, actor, canEdit = true }: { party: Party; actor: string; canEdit?: boolean }) {
  const { partyDocuments, uploadPartyDocument, getPartyDocumentUrl, fetchPartyChildren } = useDataStore()
  const [file, setFile] = useState<File | null>(null)
  const [docName, setDocName] = useState('')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rows = partyDocuments.filter((d) => d.partyId === party.id)

  const handleUpload = async () => {
    if (!file || !docName.trim()) {
      setError('Choose a file and enter a document name.')
      return
    }
    setUploading(true)
    setError(null)
    const { error: err } = await uploadPartyDocument(party.id, docName.trim(), file, actor)
    setUploading(false)
    if (err) {
      setError(err)
      return
    }
    setFile(null)
    setDocName('')
  }

  // A paper the customer sent from the portal (SQL 1209): accept it, or reject it with the reason the customer will see.
  const decide = async (id: string, accept: boolean) => {
    const note = accept ? '' : window.prompt('Why is it rejected? The customer sees this.') ?? ''
    if (!accept && note.trim().length < 3) return
    setError(null)
    const { error: err } = await supabase.rpc('staff_kyc_decide', { p_doc: id, p_accept: accept, p_note: note })
    if (err) return setError(err.message)
    await fetchPartyChildren(party.id)
  }

  const handleOpen = async (storagePath: string) => {
    await openInTab(() => getPartyDocumentUrl(storagePath))
  }

  return (
    <div className="space-y-5">
    {/* 1500 (change 1): the KYC checklist by firm type sits above the free document list */}
    <PartyKycCard partyId={party.id} actor={actor} canEdit={canEdit} />
    <Card>
      <CardHeader title="Document Space" />
      <div className="grid grid-cols-1 gap-3 px-5 pb-3 sm:grid-cols-[auto_1fr_auto] sm:items-end">
        <Field label="File">
          <input
            type="file"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full text-xs text-body file:mr-3 file:rounded-btn file:border-0 file:bg-surface-2 file:px-3 file:py-2 file:text-xs file:font-medium file:text-body"
          />
        </Field>
        <Field label="Document Name *">
          <TextInput value={docName} onChange={(e) => setDocName(e.target.value)} placeholder="e.g. GST Certificate" />
        </Field>
        <Button size="sm" onClick={handleUpload} disabled={uploading}>
          <Upload size={13} /> {uploading ? 'Uploading…' : 'Upload'}
        </Button>
      </div>
      {error && <p className="px-5 pb-3 text-xs text-er">{error}</p>}
      <div className="overflow-x-auto border-t border-line">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
              <th className="px-4 py-2 font-medium">Document</th>
              <th className="px-3 py-2 font-medium">Link</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2 font-medium text-heading">
                  {d.documentName}
                  {d.fromPortal && (
                    <span className="ml-2 text-[10px] font-normal text-muted">
                      From the portal{d.expiresOn ? ` · valid until ${d.expiresOn}` : ''} · {d.reviewStatus === 'Waiting' ? 'to check' : d.reviewStatus}
                      {d.reviewStatus === 'Waiting' && (
                        <>
                          {' '}<button type="button" onClick={() => void decide(d.id, true)} className="text-link hover:underline">Accept</button>
                          {' · '}<button type="button" onClick={() => void decide(d.id, false)} className="text-er hover:underline">Reject</button>
                        </>
                      )}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">
                  <button
                    onClick={() => handleOpen(d.storagePath)}
                    className="inline-flex items-center gap-1 text-link hover:underline"
                  >
                    Open <ExternalLink size={11} />
                  </button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={2} className="px-4 py-4 text-center text-muted">No documents uploaded yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
    </div>
  )
}
