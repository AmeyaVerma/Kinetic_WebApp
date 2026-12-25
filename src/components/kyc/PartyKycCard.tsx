import { useCallback, useEffect, useRef, useState } from 'react'
import { PartyKycOverrideLine } from './KycBlock'
import { Check, Circle, ExternalLink, Upload } from 'lucide-react'
import { Card, CardHeader } from '../ui/Card'
import { Select } from '../ui/Field'
import { useDataStore } from '../../store/useDataStore'
import { openInTab } from '../../lib/openFile'
import { KYC_FIRM_TYPES, KYC_TONE, fetchKycDetail, kycChanged, setKyc, type KycDetail, type KycItem } from '../../lib/partyKyc'
import { fmtDate } from '../../lib/dates'
import { MTick } from '../ui/motionKit'
import { motionOn } from '../../lib/motionKit'
import { KycProgress } from './KycProgress'

/**
 * 1500 (19 Dec, Siddharth change 1): the KYC checklist on the party's Documents tab. Pick the firm type, and the papers that
 * firm type needs are listed, each with its own Upload. The status (Full, Partial, None) and the missing list are worked out
 * by the database and shown on the booking header and the invoice editor.
 */
export function PartyKycCard({ partyId, actor, canEdit = true }: { partyId: string; actor: string; canEdit?: boolean }) {
  const { uploadPartyDocument, getPartyDocumentUrl, fetchPartyChildren } = useDataStore()
  const [k, setK] = useState<KycDetail | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setK(await fetchKycDetail(partyId))
    setLoaded(true)
  }, [partyId])
  useEffect(() => { void load() }, [load])

  if (!loaded) return null
  if (!k) return null // no right to read the masters: the badge elsewhere still shows the status

  const changeFirm = async (firm: string) => {
    if (!firm) return
    setBusy('firm'); setError('')
    const err = await setKyc(partyId, { firm })
    setBusy('')
    if (err) return setError(err)
    await load()
  }

  const tickNotMsme = async (on: boolean) => {
    setBusy('udyam'); setError('')
    const err = await setKyc(partyId, { notMsme: on })
    setBusy('')
    if (err) return setError(err)
    await load()
  }

  const upload = async (item: KycItem, file: File) => {
    setBusy(item.key); setError('')
    const { error: err } = await uploadPartyDocument(partyId, item.label, file, actor, `kyc:${item.key}`)
    setBusy('')
    if (err) return setError(err)
    kycChanged(partyId)
    await Promise.all([load(), fetchPartyChildren(partyId)])
  }

  return (
    <Card data-testid="kyc-card">
      <CardHeader
        title="KYC"
        tag={<span className={`rounded-badge px-2 py-0.5 text-[11px] font-semibold ${KYC_TONE[k.status]}`}>{k.status === 'Not needed' ? 'Not needed' : `${k.status}${k.need ? ` · ${k.have} of ${k.need}` : ''}`}</span>}
        action={
          <label className="flex items-center gap-2 text-xs text-muted">
            Firm type
            <Select aria-label="Firm type" value={k.firmType ?? ''} disabled={!canEdit || busy === 'firm'} onChange={(e) => void changeFirm(e.target.value)} className="!w-auto !py-1 text-xs">
              {!k.firmType && <option value="">Pick one</option>}
              {KYC_FIRM_TYPES.map((f) => <option key={f}>{f}</option>)}
            </Select>
          </label>
        }
      />
      {error && <p role="alert" className="px-5 pb-2 text-xs text-er">{error}</p>}
      {/* RKS animation 58: the papers in, as a bar that fills */}
      {k.status !== 'Not needed' && k.need > 0 && <div className="px-5 pb-2"><KycProgress have={k.have} need={k.need} /></div>}
      {/* 1510 (change 5): blocked or allowed past the KYC block, and (Admin) Allow 30 days; shows only while the block is on */}
      <div className="px-5 pb-2 empty:hidden"><PartyKycOverrideLine partyId={partyId} /></div>
      {k.status === 'Not needed' ? (
        <p className="px-5 pb-4 text-xs text-muted">Overseas party: Indian KYC papers are not asked for.</p>
      ) : k.items.length === 0 ? (
        <p className="px-5 pb-4 text-xs text-muted">{k.firmType ? `There is no KYC list for ${k.firmType} yet.` : 'Pick the firm type to see the papers it needs.'}</p>
      ) : (
        <ul className="border-t border-line">
          {k.items.map((it) => (
            <KycRow key={it.key} item={it} canEdit={canEdit} busy={busy === it.key || (it.key === 'udyam' && busy === 'udyam')}
              notMsme={it.key === 'udyam' ? { on: k.notMsme, by: k.notMsmeBy, at: k.notMsmeAt, set: tickNotMsme } : undefined}
              onUpload={(f) => void upload(it, f)} onOpen={(p) => void openInTab(() => getPartyDocumentUrl(p))} />
          ))}
        </ul>
      )}
      <p className="border-t border-line px-5 py-2 text-[11px] text-muted">Full = every paper above. Partial = half or more. None = under half. A rejected or expired paper does not count.</p>
    </Card>
  )
}

function KycRow({ item, canEdit, busy, notMsme, onUpload, onOpen }: {
  item: KycItem; canEdit: boolean; busy: boolean
  notMsme?: { on: boolean; by: string | null; at: string | null; set: (on: boolean) => void }
  onUpload: (f: File) => void; onOpen: (path: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const last = item.files[0]
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-2.5 text-xs last:border-0">
      <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${item.have ? 'bg-oks text-ok' : 'text-muted'}`} aria-hidden="true">
        {/* 58: a paper that is in shows a tick that draws itself (RKS) */}
        {item.have ? (motionOn() ? <MTick size={12} /> : <Check size={12} />) : <Circle size={12} />}
      </span>
      <span className="min-w-[12rem] flex-1 font-medium text-heading">{item.label}<span className="sr-only">{item.have ? ' (in)' : ' (missing)'}</span></span>
      {last && (
        <button type="button" onClick={() => onOpen(last.path)} className="inline-flex items-center gap-1 text-link hover:underline" title={`Uploaded by ${last.by ?? 'someone'}`}>
          {fmtDate(last.at)} <ExternalLink size={11} />
          {last.review === 'Rejected' && <span className="text-er">(rejected)</span>}
          {last.review === 'Waiting' && <span className="text-wa">(to check)</span>}
          {last.expiresOn && <span className="text-muted">· valid until {fmtDate(last.expiresOn)}</span>}
        </button>
      )}
      {notMsme && (
        <label className="inline-flex items-center gap-1.5 text-muted" title={notMsme.on && notMsme.by ? `Ticked by ${notMsme.by}${notMsme.at ? ` on ${fmtDate(notMsme.at)}` : ''}` : undefined}>
          <input type="checkbox" checked={notMsme.on} disabled={!canEdit || busy} onChange={(e) => notMsme.set(e.target.checked)} /> Not MSME
        </label>
      )}
      {canEdit && (
        <>
          <input ref={input} type="file" className="hidden" aria-label={`Upload ${item.label}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onUpload(f) }} />
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="inline-flex items-center gap-1 rounded-btn border border-line px-2 py-1 font-medium text-body hover:bg-surface-2 disabled:opacity-50">
            <Upload size={12} /> {busy ? 'Uploading…' : last ? 'Replace' : 'Upload'}
          </button>
        </>
      )}
    </li>
  )
}
