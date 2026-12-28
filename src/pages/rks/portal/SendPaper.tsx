import { useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { BTN_MAIN, FILE, LABEL, PCard } from '../../../components/portalShell/PortalShell'
import { shortName } from '../../../components/portalShell/names'
import type { CompanyKind } from '../../../lib/company'
import { SI_PAPER, uploadRequestFiles } from '../../../components/portalShell/portalApi'
import { TDS_PAPERS } from '../../../lib/tdsLetter'
import { TdsFormatBox } from '../../../components/portalShell/TdsFormatBox'

const TYPES = ['Commercial invoice', 'Packing list', 'Shipping instructions (SI)', 'Bill of entry', 'Shipping bill', 'MSDS', 'TDS declaration', 'TDS certificate', 'Other']
/** At Kinetic the SI is a form of its own (SiForm) and the VGM comes here. */
const typesFor = (company: CompanyKind) => (company === 'kinetic' ? TYPES.flatMap((t) => (t === SI_PAPER ? ['VGM'] : [t])) : TYPES)

/** Rule 14: send a shipment or TDS paper. Staff mark it received, or reject it with a reason and it shows under "Asked from you" again. */
export function SendPaper({ company, tenantId, refs, fixedRef, onSent }: { company: CompanyKind; tenantId: string; refs?: string[]; fixedRef?: string; onSent: () => void }) {
  const [ref, setRef] = useState(fixedRef ?? '')
  const [type, setType] = useState('')
  const [other, setOther] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [st, setSt] = useState<{ busy?: boolean; err?: string; ok?: string }>({})
  const [n, setN] = useState(0) // a new file box after each send
  const name = type === 'Other' ? other.trim() : type
  const send = async () => {
    if (!file) return
    setSt({ busy: true })
    try {
      const id = crypto.randomUUID()
      const files = await uploadRequestFiles(tenantId, id, [file], false, TDS_PAPERS.includes(name))
      const { error } = await supabase.rpc('rks_portal_send_paper', { p_ref: ref || null, p_type: name, p_files: files, p_id: id })
      if (error) throw new Error(error.message)
      setSt({ ok: `${name} sent. ${shortName(company)} will check it.` }); setType(''); setOther(''); setFile(null); setN((v) => v + 1); onSent()
    } catch (e) { setSt({ err: e instanceof Error ? e.message : 'Could not send.' }) }
  }
  const box = 'mt-1 block w-full ops-input'
  return (
    <PCard title="Send a paper">
      <div className="grid gap-3" data-testid="send-paper">
        {!fixedRef && <label className={LABEL}>Shipment<select className={box} value={ref} onChange={(e) => setRef(e.target.value)}><option value="">Not for one shipment</option>{refs?.map((r) => <option key={r}>{r}</option>)}</select></label>}
        <label className={LABEL}>Paper<select className={box} value={type} onChange={(e) => setType(e.target.value)}><option value="">Choose</option>{typesFor(company).map((t) => <option key={t}>{t}</option>)}</select></label>
        {type === 'Other' && <label className={LABEL}>Which paper<input className={box} maxLength={80} value={other} onChange={(e) => setOther(e.target.value)} /></label>}
        {type === 'TDS declaration' && <TdsFormatBox shipment={ref} />}
        <label className={LABEL}>File<input key={n} type="file" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" className={FILE} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <div><button type="button" className={`${BTN_MAIN} disabled:opacity-50`} disabled={st.busy || !file || name.length < 2} onClick={() => void send()}>{st.busy ? (TDS_PAPERS.includes(name) ? 'Checking and sending…' : 'Sending…') : `Send to ${shortName(company)}`}</button></div>
        {st.ok && <p className="text-[13px] text-success" role="status">{st.ok}</p>}
        {st.err && <p className="text-[13px] text-danger" role="alert">{st.err}</p>}
      </div>
    </PCard>
  )
}
