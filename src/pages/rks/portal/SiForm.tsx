import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Banner, BTN, BTN_MAIN, Empty, LABEL, PageHead, PCard } from '../../../components/portalShell/PortalShell'
import { loadDocAsks, loadSavedParties, loadThreadMessages, type SavedParty } from '../../../components/portalShell/portalApi'
import { isSiPaper, shortName } from '../../../components/portalShell/names'
import { Loading } from '../../../components/ui/Loading'
import type { CompanyKind } from '../../../lib/company'
import { applyPortalTab } from '../../../lib/portalHost'
import { portalBucket, portalStatus } from '../../../lib/portalStatus'
import { loadRksShipment, sendSi } from './rksPortal'
import { siProblem, siStart, type SiForm, type SiKey } from './rksPortalCalc'

/**
 * Shipping instructions as a form (docs/KINETIC_PORTAL_RULES.md, rule 4; SQL 3712), for table bookings and freight. Staff check it before anything goes
 * on the booking. One they did not accept opens again as it was sent, with the reason.
 */
export function SiPage({ company, canWrite }: { company: CompanyKind; canWrite: boolean }) {
  const { ref = '' } = useParams()
  const short = shortName(company)
  const [f, setF] = useState<SiForm | null>(null)
  const [state, setState] = useState<'open' | 'waiting' | 'closed' | 'issued' | 'none'>('open')
  const [reason, setReason] = useState('')
  const [parties, setParties] = useState<SavedParty[]>([])
  const [st, setSt] = useState<{ busy?: boolean; err?: string; done?: boolean }>({})
  useEffect(() => { applyPortalTab(company, 'customer', `SI ${ref}`) }, [company, ref])
  useEffect(() => {
    let live = true
    setF(null); setSt({}); setReason('')
    void (async () => {
      try {
        const [d, asks] = await Promise.all([loadRksShipment(ref), loadDocAsks()])
        if (!live) return
        if (!d) { setState('none'); return }
        const bucket = portalBucket(portalStatus(d, company))
        const last = asks.find((a) => a.ref === d.ref && isSiPaper(a.docType) && a.status !== 'Done')
        setState(bucket === 'delivered' || bucket === 'other' ? 'closed' : !d.canSendSi && canWrite ? 'issued' : last?.status === 'Sent' ? 'waiting' : 'open')
        setF(siStart(last?.form, d))
        if (last?.status === 'Open' && last.form) {
          const said = (await loadThreadMessages(last.threadId).catch(() => [])).filter((m) => !m.fromPortal).pop()
          if (live && said) setReason(said.body)
        }
      } catch (e) { if (live) { setState('none'); setSt({ err: e instanceof Error ? e.message : 'Could not load the booking.' }) } }
    })()
    void loadSavedParties().then((p) => { if (live) setParties(p) }).catch(() => undefined)
    return () => { live = false }
  }, [ref, company, canWrite])

  const back = { to: `/shipments/${encodeURIComponent(ref)}`, label: `← ${ref}` }
  const head = <PageHead title="Shipping instructions" back={back} note={`${short} checks them before they go on your booking.`} />
  if (state === 'none') return <>{head}<PCard><Empty>{st.err || 'That shipment was not found.'}</Empty></PCard></>
  if (!f) return <Loading />
  if (st.done) return <>{head}<Banner tone="ok" action={<Link to={back.to} className={BTN}>Back to the booking</Link>}>SI sent. {short} will check it.</Banner></>
  if (!canWrite) return <>{head}<PCard><Empty>Your login is view-only. Ask your company Admin.</Empty></PCard></>
  if (state === 'closed') return <>{head}<PCard><Empty>This booking is closed, so the SI cannot be sent.</Empty></PCard></>
  if (state === 'issued') return <>{head}<Banner action={<Link to={`/requests?ref=${encodeURIComponent(ref)}`} className={BTN}>Message {short}</Link>}>The BL is issued. Send us a message for a change.</Banner></>

  const set = (k: SiKey, v: string) => setF((x) => (x ? { ...x, [k]: v } : x))
  const send = async () => {
    const bad = siProblem(f)
    if (bad) return setSt({ err: bad })
    setSt({ busy: true })
    try { await sendSi(ref, f); setSt({ done: true }); window.scrollTo(0, 0) } catch (e) { setSt({ err: e instanceof Error ? e.message : 'Could not send.' }) }
  }
  const box = 'mt-1 block w-full ops-input'
  const text = (k: SiKey, label: string, max = 60, num = false) => (
    <label className={LABEL}>{label}<input className={box} inputMode={num ? 'decimal' : undefined} maxLength={max} value={f[k]} onChange={(e) => set(k, num ? e.target.value.replace(/,/g, '') : e.target.value)} /></label>
  )
  const area = (k: SiKey, label: string, max: number, rows = 4) => <label className={LABEL}>{label}<textarea className={box} rows={rows} maxLength={max} value={f[k]} onChange={(e) => set(k, e.target.value)} /></label>
  const party = (k: SiKey, label: string, role: string) => {
    const mine = parties.filter((p) => p.role === role)
    return (
      <div>
        {area(k, label, 500)}
        {mine.length > 0 && (
          <select className={box} value="" aria-label={`Saved ${role.toLowerCase()}`} onChange={(e) => { const p = mine.find((x) => x.id === e.target.value); if (p) set(k, [p.name, p.address, p.taxId].filter(Boolean).join('\n').slice(0, 500)) }}>
            <option value="">Use a saved one</option>{mine.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
      </div>
    )
  }
  return (
    <>
      {head}
      {state === 'waiting' && <Banner>{short} is checking your SI. If you send it again, the new one replaces it.</Banner>}
      {reason && <Banner tone="warn">{reason}</Banner>}
      <form data-testid="si-form" className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!st.busy) void send() }}>
        <PCard title="Parties">
          <div className="grid gap-4 lg:grid-cols-3">
            {party('shipper', 'Shipper *', 'Shipper')}
            {party('consignee', 'Consignee *', 'Consignee')}
            {party('notify_party', 'Notify party', 'Notify party')}
          </div>
        </PCard>
        <PCard title="Cargo">
          <div className="grid gap-4">
            {area('cargo_description', 'Description of goods *', 2000)}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
              {text('packages', 'Packages *', 12, true)}
              {text('package_type', 'Package type')}
              {text('hs_code', 'HS code', 40)}
              {text('gross_weight_kg', 'Gross weight (kg) *', 14, true)}
              {text('net_weight_kg', 'Net weight (kg)', 14, true)}
              {text('measurement_m3', 'Measurement (m³)', 14, true)}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              {area('marks', 'Marks and numbers', 500, 3)}
              {area('note', 'Anything else', 500, 3)}
            </div>
          </div>
          {st.err && <p className="mt-3 text-[13px] text-danger" role="alert">{st.err}</p>}
          <button type="submit" disabled={st.busy} className={`mt-4 ${BTN_MAIN}`}>{st.busy ? 'Sending…' : `Send to ${short}`}</button>
        </PCard>
      </form>
    </>
  )
}
