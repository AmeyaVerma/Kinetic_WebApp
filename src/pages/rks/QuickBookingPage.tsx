import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { stepsBackTo } from '../../lib/backState'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { usePartyGate } from '../../lib/kycBlock'
import { usePortCountries } from '../../lib/portCountry'
import { newFormKey, notConfirmed, sendTwice } from '../../lib/saveOnce'
import { PartyKycBlockLine } from '../../components/kyc/KycBlock'
import { MasterPicker } from '../../components/masters/MasterPicker'
import { PartySearchField } from '../../components/nvocc/PartySearchField'
import { Card, OpsPage } from '../../components/ops/ui'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { TextInput } from '../../components/ui/Field'
import { InHero } from '../../components/ui/heroSlot'
import { toastOk } from '../../components/ui/Toast'
import { useDataStore } from '../../store/useDataStore'
import '../../components/finance/section/office.css'
import '../../components/quick/quick.css'

/**
 * Quick booking (January change 10), Admins of RKS and Kinetic only (SQL 4085 refuses everyone else): booking party, POL, POD, FPOD and sell make the booking;
 * staff are told and fill in the rest. The quote helper (change 33) opens it filled in.
 */
interface Pick { id: string | null; name: string }
const NONE: Pick = { id: null, name: '' }
const inIndia = (c: string) => /^(india|in|ind)$/i.test(c.trim())
const amount = (v: string) => (v.trim() === '' ? null : Number(v))

export function QuickBookingPage() {
  const admin = useIsAdminView()
  return admin && (isRksCompany() || isKineticCompany()) ? <Page /> : <Navigate to="/home" replace />
}

function Page() {
  const go = useNavigate(), [sp] = useSearchParams(), kl = isKineticCompany()
  const [party, setParty] = useState<Pick>(NONE), [pol, setPol] = useState<Pick>(NONE), [pod, setPod] = useState<Pick>(NONE), [fpod, setFpod] = useState<Pick>(NONE)
  const [ocean, setOcean] = useState(sp.get('ocean') ?? ''), [inc, setInc] = useState(sp.get('incentive') ?? ''), [line, setLine] = useState(sp.get('line') ?? ''), [nv, setNv] = useState<boolean | null>(kl ? (sp.get('nv') === '1' ? true : sp.get('line') ? false : null) : false)
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), key = useRef(newFormKey()), alert = useRef<HTMLParagraphElement>(null)
  const gate = usePartyGate(party.id), lands = usePortCountries([pol.id, pod.id]), countryOf = (p: Pick) => (p.id ? lands[p.id] : undefined)
  const [from] = useState(() => (stepsBackTo('/rates') === 1 ? ['/rates', 'Rates'] : stepsBackTo('/home') === 1 ? ['/home', 'Home'] : null))

  // from the quote helper: the names become the master's own entries; one that is not there exactly once is left to pick
  useEffect(() => {
    let live = true
    const port = async (k: string, set: (p: Pick) => void) => {
      const name = sp.get(k)?.trim(); if (!name) return
      const { data } = await supabase.from('sea_ports').select('id, name').ilike('name', name.replace(/[\\%_]/g, (c) => `\\${c}`)).limit(2), r = data as { id: string; name: string }[] | null
      if (live && r?.length === 1) set(r[0])
    }
    void port('pol', setPol); void port('pod', setPod); void port('fpod', setFpod)
    const c = sp.get('customer')
    if (c && /^[0-9a-f-]{36}$/i.test(c)) void Promise.resolve(supabase.from('parties').select('id, display_name, legal_name').eq('id', c).maybeSingle()).then(({ data }) => { const r = data as { id: string; display_name: string | null; legal_name: string | null } | null; if (live && r) setParty({ id: r.id, name: r.display_name || r.legal_name || '' }) }, () => undefined)
    return () => { live = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setErr('') }, [party.id, pol.id, pod.id, fpod.id, nv])

  const o = amount(ocean), i = amount(inc), sell = o !== null && o > 0 && (i === null || i >= 0) ? Math.round((o + (i ?? 0)) * 100) / 100 : null
  const a = countryOf(pol), b = countryOf(pod), way = !a || !b ? '' : inIndia(a) && inIndia(b) ? 'both' : inIndia(b) ? 'Import' : inIndia(a) ? 'Export' : 'none'
  const wrong = () => !kl || nv !== null ? !party.id ? 'Choose the booking party.' : !pol.id ? 'Choose the POL.' : !pod.id ? 'Choose the POD.' : pol.id === pod.id ? 'The POL and the POD cannot be the same.'
    : way === 'both' ? 'Both ports are in India. Use New booking for this one.' : way === 'none' && !nv ? 'One of the two ports must be in India.' : !(o !== null && o > 0) ? 'Type the ocean freight per TEU.' : i !== null && !(i >= 0) ? 'The incentive cannot be less than zero.' : '' : 'Choose Freight forwarding or NVOCC.'
  const fail = (t: string) => { setErr(t); requestAnimationFrame(() => alert.current?.scrollIntoView({ block: 'nearest' })) }
  const make = async () => {
    if (busy) return
    const w = wrong(); if (w) { fail(w); return }
    setErr(''); setBusy(true)
    const r = await sendTwice<{ id: string; nv: boolean; ref: string }[]>(() => supabase.rpc('quick_booking', { p: { party: party.id, pol: pol.id, pod: pod.id, fpod: fpod.id, ocean: o, incentive: i ?? 0, nv: !!nv, line: nv ? null : line || null, key: key.current } }))
    const made = r.data?.[0]
    if (r.error || !made) { setBusy(false); fail(r.error ? (r.error.code ? r.error.message ?? 'The booking was not made.' : notConfirmed('Make the booking')) : 'The booking was not made. Try again.'); return }
    const st = useDataStore.getState()
    await (made.nv ? st.fetchBookings() : st.fetchFfShipments())
    toastOk(`${made.ref} is made. Staff are told to fill in the rest.`)
    go(made.nv ? `/nvocc/${encodeURIComponent(made.ref)}` : `/freight/${made.id}`, { replace: true })
  }
  const back = () => { if (from) go(-1); else go('/home') }
  return <OpsPage title="Quick booking" sub="Five things, then staff fill in the rest">
    <InHero><div className="flex"><Link to={from?.[0] ?? '/home'} className="ops-btn no-underline" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); back() }}><ArrowLeft size={15} aria-hidden="true" /> Back to {from?.[1] ?? 'Home'}</Link></div></InHero>
    <form className="qb" autoComplete="off" onInput={() => setErr('')} onSubmit={(e) => { e.preventDefault(); void make() }} data-testid="quick-form"><Card>
      <div className="qb-grid">
        {kl && <div className="w"><span className="qb-lab">Kind of booking</span><div className="oex-tabs" role="group" aria-label="Kind of booking">{([[false, 'Freight forwarding'], [true, 'NVOCC']] as const).map(([v, t]) => <button key={t} type="button" aria-pressed={nv === v} className={`ops-btn mr-2 ${nv === v ? 'ops-btn-primary' : ''}`} onClick={() => setNv(v)}>{t}</button>)}</div></div>}
        <div className="w"><span className="qb-lab">Booking party</span><PartySearchField value={party.name} roles={[]} commercialRole="Customer" placeholder="Search or add a customer" allowAdd onSelect={(p) => setParty({ id: p.id ?? null, name: p.name })} onClear={() => setParty(NONE)} />
          {gate?.blocked && <div className="mt-1.5"><PartyKycBlockLine partyId={party.id} partyName={party.name} what="A new booking for this customer is" /></div>}</div>
        <div><span className="qb-lab">POL</span><MasterPicker master="sea_port" value={pol.name} onPick={(p) => setPol({ id: p.id, name: p.name })} onClear={() => setPol(NONE)} placeholder="Port of loading" /></div>
        <div><span className="qb-lab">POD</span><MasterPicker master="sea_port" value={pod.name} onPick={(p) => setPod({ id: p.id, name: p.name })} onClear={() => setPod(NONE)} placeholder="Port of discharge" /></div>
        <div><span className="qb-lab">FPOD</span><MasterPicker master="sea_port" value={fpod.name} onPick={(p) => setFpod({ id: p.id, name: p.name })} onClear={() => setFpod(NONE)} placeholder="If not the POD" /></div>
        <label><span className="qb-lab">Ocean freight, USD per TEU</span><TextInput type="number" inputMode="decimal" min={0} step="any" value={ocean} onChange={(e) => setOcean(e.target.value)} data-testid="quick-ocean" /></label>
        <label><span className="qb-lab">Incentive</span><TextInput type="number" inputMode="decimal" min={0} step="any" value={inc} placeholder="None" onChange={(e) => setInc(e.target.value)} data-testid="quick-inc" /><span className="qb-hint">Admins only</span></label>
        <div><span className="qb-lab">Final sell</span><output className="qb-sum" data-testid="quick-sell">{sell === null ? '–' : sell.toLocaleString('en-US')}</output><span className="qb-hint">Ocean freight + incentive</span></div>
        {line && !nv && <p className="w text-[13px] text-text" data-testid="quick-line">Line from the quote: <b>{line}</b>. <button type="button" className="oex-link" onClick={() => setLine('')}>Leave it out</button></p>}
      </div>
      <div className="px-5 pb-5 pt-3 max-sm:px-3.5">
        {err && <p ref={alert} className="ops-err mb-3" role="alert">{err}</p>}
        <div className="flex flex-wrap gap-2"><button type="submit" className="ops-btn ops-btn-primary min-h-11" disabled={busy} data-testid="quick-make">{busy ? 'Making the booking' : 'Make the booking'}</button><button type="button" className="ops-btn min-h-11" disabled={busy} onClick={back}>Cancel</button></div>
        <p className="mt-3 text-[13px] text-text-muted">This makes the booking{way === 'Import' || way === 'Export' ? ` (${way.toLowerCase()})` : way === 'none' && nv ? ' (cross trade)' : ''} and gives it a number. Staff are told, and they fill in the line, containers, shipper and the rest. The sell goes into the rates when the containers are entered; a 40' counts as two TEUs.</p>
      </div>
    </Card></form>
  </OpsPage>
}
