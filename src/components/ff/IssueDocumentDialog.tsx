import { logExport } from '../../lib/exportLog'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import {
  buildCanPayload, buildFcPayload, commonFields, deriveFreeTime, issueDocument, lastIssuedBody, loadCompany, numberState, refreshFc, renderPdf, totalsOf, revisionLabel,
  type NumberState,
} from '../../lib/ffDocs'
import type { CanContainer, CanPayload, FcPayload } from '../../lib/pdf/templates/RksDocuments'
import type { CompanyBlock } from '../../lib/pdf/templates/docKit'
import type { FfShipment } from '../../lib/types'

type CanBody = Omit<CanPayload, 'number' | 'issue_date' | 'issued_by' | 'issued_at' | 'revision' | 'revision_label' | 'company'>
type FcBody = Omit<FcPayload, 'number' | 'issue_date' | 'issued_by' | 'issued_at' | 'revision' | 'revision_label' | 'company'>

const Field = ({ label, value, onChange, wide, hint }: { label: string; value: string; onChange: (v: string) => void; wide?: boolean; hint?: string }) => (
  <label className={`block text-[11px] text-muted ${wide ? 'col-span-2' : ''}`}>
    {label}
    <TextInput className="mt-0.5 !py-1.5 text-[13px]" value={value} onChange={(e) => onChange(e.target.value)} />
    {hint && <span className="mt-0.5 block text-[10px] text-muted">{hint}</span>}
  </label>
)

/**
 * Issue (or revise) a Cargo Arrival Notice or a Freight Certificate. The form starts from the booking and every value can be
 * corrected; the preview on the right is built from the same template as the final PDF. The number is taken only when you press
 * Issue. A correction after issue keeps the number and becomes the next revision; the earlier PDF stays in the slot.
 */
export function IssueDocumentDialog({ kind, shipment, onClose, onIssued }: { kind: 'CAN' | 'FREIGHT_CERT'; shipment: FfShipment; onClose: () => void; onIssued: () => void }) {
  const [company, setCompany] = useState<{ block: CompanyBlock; logoUrl: string | null } | null>(null)
  const [ns, setNs] = useState<NumberState | null>(null)
  const [can, setCan] = useState<CanBody | null>(null)
  const [fc, setFc] = useState<FcBody | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [building, setBuilding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const urlRef = useRef<string | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      const [co, state, fresh] = await Promise.all([loadCompany(), numberState(shipment, kind), kind === 'CAN' ? buildCanPayload(shipment) : buildFcPayload(shipment)])
      // A revision starts from what was last issued (what was corrected on the form then stays); a first issue starts from the booking.
      const prior = state.existing ? await lastIssuedBody(shipment, kind) : null
      const body = prior ? { ...fresh, ...prior } : fresh
      if (!live) return
      setCompany(co); setNs(state)
      if (kind === 'CAN') setCan(body as CanBody); else setFc(body as FcBody)
    })()
    return () => { live = false }
  }, [shipment, kind])

  const full = useMemo((): CanPayload | FcPayload | null => {
    if (!company || !ns) return null
    const common = commonFields(ns, company.block)
    if (kind === 'CAN' && can) return { ...common, ...deriveFreeTime(can), totals: totalsOf(can.containers) }
    if (kind === 'FREIGHT_CERT' && fc) return { ...common, ...refreshFc(fc) }
    return null
  }, [company, ns, can, fc, kind])

  // live preview, rebuilt shortly after the last edit
  useEffect(() => {
    if (!full) return
    const t = setTimeout(async () => {
      setBuilding(true)
      try {
        const blob = await renderPdf(kind, full, company?.logoUrl ?? null)
        const url = URL.createObjectURL(blob)
        if (urlRef.current) URL.revokeObjectURL(urlRef.current)
        urlRef.current = url
        setPreviewUrl(url)
      } catch (e) { setErr(e instanceof Error ? e.message : 'Could not build the preview') }
      setBuilding(false)
    }, 700)
    return () => clearTimeout(t)
  }, [full, kind, company])
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current) }, [])

  const missing: string[] = []
  if (kind === 'CAN' && can) {
    if (!can.consignee_name.trim()) missing.push('Consignee')
    if (!can.eta_pod.trim()) missing.push('ETA at port of discharge')
    if (!can.pod.trim()) missing.push('Port of discharge')
    if (can.containers.length === 0) missing.push('At least one container')
  }
  if (kind === 'FREIGHT_CERT' && fc) {
    if (!fc.bl_no.trim()) missing.push('Bill of lading no.')
    if (fc.containers.length === 0) missing.push('At least one container')
    if (fc.freight.length === 0) missing.push('An ocean freight line (add it in Rates)')
    if (!fc.terms) missing.push('Freight terms (Prepaid or Collect)')
  }

  const issue = async () => {
    if (!full || !company || missing.length) return
    setBusy(true); setErr('')
    // rebuild with the issue time so the PDF carries the moment of issue
    const final = { ...full, ...commonFields(ns as NumberState, company.block) } as CanPayload | FcPayload
    const blob = await renderPdf(kind, final, company.logoUrl)
    const res = await issueDocument(shipment, kind, final, blob)
    setBusy(false)
    if ('error' in res) { setErr(res.error); return }
    logExport('pdf', `${kind === 'CAN' ? 'Cargo Arrival Notice' : 'Freight Certificate'} ${shipment.ref}`)
    onIssued()
    onClose()
  }

  const title = kind === 'CAN' ? 'Cargo Arrival Notice' : 'Freight Certificate'
  const setC = (k: keyof CanBody) => (v: string) => setCan((c) => (c ? { ...c, [k]: v } : c))
  const setF = (k: keyof FcBody) => (v: string) => setFc((c) => (c ? { ...c, [k]: v } : c))

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 p-3">
      <div className="flex w-full max-w-[1400px] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <div>
            <h3 className="text-base font-semibold">{ns?.existing ? `Revise ${title}` : `Issue ${title}`}</h3>
            <p className="text-xs text-muted">
              {ns ? <>Number <span className="font-mono">{ns.number}</span> · {revisionLabel(ns.revision)}. {ns.existing ? 'A correction keeps the number.' : 'The number is taken only when you press Issue.'}</> : 'Loading…'}
            </p>
          </div>
          <button onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-surface-2"><X size={16} /></button>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="min-h-0 space-y-4 overflow-y-auto border-r border-line p-4">
            {!can && !fc && <p className="text-sm text-muted">Preparing from the booking…</p>}
            {can && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Consignee *" value={can.consignee_name} onChange={setC('consignee_name')} wide />
                  <Field label="Consignee address" value={can.consignee_address} onChange={setC('consignee_address')} wide />
                  <Field label="IEC / GSTIN" value={can.consignee_ids} onChange={setC('consignee_ids')} wide />
                  <Field label="Notify party" value={can.notify} onChange={setC('notify')} />
                  <Field label="Shipper" value={can.shipper} onChange={setC('shipper')} />
                  <Field label="Customs broker (CHA)" value={can.cha} onChange={setC('cha')} />
                  <Field label="ETA at port of discharge *" value={can.eta_pod} onChange={setC('eta_pod')} hint="DD-MMM-YYYY" />
                  <Field label="Vessel / voyage" value={can.vessel_voyage} onChange={setC('vessel_voyage')} />
                  <Field label="IGM no. / date" value={can.igm} onChange={setC('igm')} />
                  <Field label="IGM item no." value={can.igm_item} onChange={setC('igm_item')} />
                  <Field label="Free days (a number)" value={can.free_days_n ?? ''} onChange={setC('free_days_n')} hint="Counted from the discharge date" />
                  <div className="text-[11px] text-muted">{can.free_time_est ? 'Free time ends (est.)' : 'Free time ends'}<p className="mt-0.5 rounded-input border border-line bg-surface-2/50 px-3 py-1.5 text-[13px] text-heading">{deriveFreeTime(can).free_time_ends || '—'}</p><span className="mt-0.5 block text-[10px]">{can.free_time_est ? 'Estimated from the POD ETA until the discharge date (Arrived at POD) is ticked' : 'From the discharge date'}; discharge + free days − 1</span></div>
                  <Field label="CFS / terminal" value={can.cfs} onChange={setC('cfs')} />
                  <Field label="Empty return yard" value={can.empty_yard} onChange={setC('empty_yard')} />
                  <Field label="Port of loading" value={can.pol} onChange={setC('pol')} />
                  <Field label="ETD port of loading" value={can.etd_pol} onChange={setC('etd_pol')} />
                  <Field label="Port of discharge *" value={can.pod} onChange={setC('pod')} />
                  <Field label="Place of delivery" value={can.place_of_delivery} onChange={setC('place_of_delivery')} />
                  <Field label="HBL no." value={can.hbl_no} onChange={setC('hbl_no')} />
                  <Field label="MBL no. / shipping line" value={can.mbl_line} onChange={setC('mbl_line')} />
                  <Field label="Shipment type / terms" value={can.shipment_type} onChange={setC('shipment_type')} />
                  <Field label="HBL freight terms" value={can.hbl_terms} onChange={setC('hbl_terms')} />
                </div>
                <ContainerRows rows={can.containers} onChange={(rows) => setCan({ ...can, containers: rows })} />
              </>
            )}
            {fc && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Shipper" value={fc.shipper_name} onChange={setF('shipper_name')} />
                  <Field label="Shipper address" value={fc.shipper_address} onChange={setF('shipper_address')} />
                  <Field label="Consignee" value={fc.consignee_name} onChange={setF('consignee_name')} />
                  <Field label="Consignee address" value={fc.consignee_address} onChange={setF('consignee_address')} />
                  <Field label="Bill of lading no. *" value={fc.bl_no} onChange={setF('bl_no')} />
                  <Field label="B/L date (shipped on board)" value={fc.bl_date} onChange={setF('bl_date')} hint="DD-MMM-YYYY" />
                  <Field label="Vessel / voyage" value={fc.vessel_voyage} onChange={setF('vessel_voyage')} />
                  <Field label="Description of goods" value={fc.goods} onChange={setF('goods')} />
                  <Field label="Port of loading" value={fc.pol} onChange={setF('pol')} />
                  <Field label="Port of discharge" value={fc.pod} onChange={setF('pod')} />
                  <label className="block text-[11px] text-muted">Freight terms
                    <select value={fc.terms} onChange={(e) => setF('terms')(e.target.value)} className="mt-0.5 w-full rounded-input border border-line bg-surface px-2.5 py-1.5 text-[13px] text-heading">
                      <option value="">Not set</option><option>Prepaid</option><option>Collect</option>
                    </select>
                    <span className="mt-0.5 block text-[10px] text-muted">From the booking's MBL terms, else HBL terms</span>
                  </label>
                </div>
                <FcContainers rows={fc.containers} onChange={(rows) => setFc({ ...fc, containers: rows })} />
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Freight (ocean freight only, from Rates)</p>
                  {fc.freight.map((r, i) => (
                    <div key={i} className="mb-2 grid grid-cols-6 gap-1.5">
                      <div className="col-span-3"><Field label="Description" value={r.description} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, description: v } : x)) })} /></div>
                      <div className="col-span-3"><Field label="Basis" value={r.basis} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, basis: v } : x)) })} /></div>
                      <Field label="Qty" value={r.qty} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, qty: v, amount: (Number(v) * Number(x.rate.replace(/,/g, ''))).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) } : x)) })} />
                      <Field label="Cur." value={r.currency} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, currency: v } : x)) })} />
                      <Field label="Rate" value={r.rate} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, rate: v, amount: (Number(x.qty) * Number(v.replace(/,/g, ''))).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) } : x)) })} />
                      <Field label="Amount" value={r.amount} onChange={(v) => setFc({ ...fc, freight: fc.freight.map((x, j) => (j === i ? { ...x, amount: v } : x)) })} />
                    </div>
                  ))}
                  {fc.freight.some((r) => /container/i.test(r.basis) && Number(r.qty) !== fc.containers.length) && (
                    <p className="text-[11px] text-accent-orange">Check the quantity: the freight line says {fc.freight.map((r) => r.qty).join(' / ')} but {fc.containers.length} container{fc.containers.length === 1 ? ' is' : 's are'} listed above.</p>
                  )}
                  {fc.freight.length === 0 && <p className="text-[11px] text-accent-coral">No ocean freight line in this booking's Rates yet. Add one (a charge named “Ocean freight”) and reopen this form.</p>}
                </div>
              </>
            )}
          </div>
          <div className="relative min-h-[24rem] bg-surface-2/40">
            {previewUrl ? <iframe title="Preview" src={previewUrl + '#toolbar=0&navpanes=0'} className="h-full w-full" /> : <p className="p-6 text-sm text-muted">Building the preview…</p>}
            {building && previewUrl && <span className="absolute right-3 top-3 rounded-badge bg-surface px-2 py-1 text-[10px] text-muted shadow">Updating…</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
          <div className="min-w-0 text-xs">
            {missing.length > 0 ? <p className="text-accent-coral">Cannot issue yet. Missing: {missing.join(', ')}.</p> : <p className="text-muted">Issuing locks this version in the slot. Neither document is signed; both say so.</p>}
            {err && <p className="mt-1 text-accent-coral">{err}</p>}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" disabled title="Sending by email comes later (no mail provider yet)">Send by email · Later</Button>
            <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button size="sm" disabled={busy || missing.length > 0 || !full} className="disabled:opacity-50" onClick={() => void issue()}>{busy ? 'Issuing…' : ns?.existing ? `Issue revision ${ns.revision}` : 'Issue'}</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

function ContainerRows({ rows, onChange }: { rows: CanContainer[]; onChange: (r: CanContainer[]) => void }) {
  const patch = (i: number, p: Partial<CanContainer>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)))
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Containers ({rows.length}) *</p>
        <button type="button" className="text-xs text-link hover:underline" onClick={() => onChange([...rows, { no: '', size: '', seal: '', description: '', packages: '', gross: '', net: '' }])}><Plus size={11} className="mr-0.5 inline" />Add</button>
      </div>
      {rows.map((r, i) => (
        <div key={i} className="mb-1.5 grid grid-cols-[1.4fr_0.8fr_0.8fr_1.2fr_0.9fr_0.9fr_0.9fr_auto] items-center gap-1">
          {(['no', 'size', 'seal', 'description', 'packages', 'gross', 'net'] as const).map((k) => (
            <TextInput key={k} className="!px-2 !py-1 text-[12px]" placeholder={k} value={r[k]} onChange={(e) => patch(i, { [k]: e.target.value })} />
          ))}
          <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="text-muted hover:text-accent-coral"><Trash2 size={13} /></button>
        </div>
      ))}
    </div>
  )
}

function FcContainers({ rows, onChange }: { rows: { no: string; size: string }[]; onChange: (r: { no: string; size: string }[]) => void }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Containers ({rows.length}) *</p>
        <button type="button" className="text-xs text-link hover:underline" onClick={() => onChange([...rows, { no: '', size: rows[rows.length - 1]?.size ?? '' }])}><Plus size={11} className="mr-0.5 inline" />Add</button>
      </div>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-1">
            <TextInput className="!px-2 !py-1 text-[12px]" placeholder="Container no." value={r.no} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, no: e.target.value } : x)))} />
            <TextInput className="!px-2 !py-1 text-[12px] max-w-[4.5rem]" placeholder="20' GP" value={r.size} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, size: e.target.value } : x)))} />
            <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="text-muted hover:text-accent-coral"><Trash2 size={12} /></button>
          </div>
        ))}
      </div>
    </div>
  )
}
