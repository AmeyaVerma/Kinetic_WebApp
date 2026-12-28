import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../components/ui/PageHeader'
import { Card } from '../components/ui/Card'
import { BackLink } from '../components/ui/BackLink'
import { Modal } from '../components/ui/Modal'
import { DialogFocus } from '../components/ui/DialogFocus'
import { NoAccessNote } from '../components/ui/LockPage'
import { PageLoading } from '../components/ui/Loading'
import { PartySearchField } from '../components/nvocc/PartySearchField'
import { useIsAdmin } from '../components/finance/shared'
import { useLocalChargesOpen } from '../lib/localChargesOpen'
import { Act, Say } from '../components/local/bits'
import { LocalSheet } from '../components/local/LocalSheet'
import { SendLocal } from '../components/local/SendLocal'
import { ExcelLocal } from '../components/local/ExcelLocal'
import { ReeferLocals } from '../components/invoicing/ReeferLocals'
import { useCompanyKind } from '../lib/company'
import { LineCharges } from '../components/local/LineCharges'
import { AddPort } from '../components/local/AddPort'
import { CustomerLocal } from '../components/local/CustomerLocal'
import { addUsedPorts, loadCustomer, loadPorts, portName, setPort, type Dir, type LcPort } from '../lib/localCharges'

/** Local charges (owner, 26 Dec; mockups Local_charges_ports and Local_charges_customer), RKS and Kinetic. */
export function LocalChargesPage() {
  const { open, loaded } = useLocalChargesOpen(); const { party } = useParams()
  if (!loaded) return <PageLoading />
  if (!open) return <NoAccessNote />
  return party ? <OneCustomer id={party} /> : <Page />
}

/** RKS opens on what the lines charge us per POL and POD (kr/011); our own rates to customers are one press away. Kinetic is the line itself and has its own rates only. */
function Page() {
  const rks = useCompanyKind() === 'rks'; const [sp, setSp] = useSearchParams()
  const ours = !rks || sp.get('show') === 'ours' || sp.has('port')
  const show = (o: boolean) => setSp(o ? { show: 'ours' } : {}, { replace: true })
  const seg = rks ? <div className="lc-seg mb-3.5" role="group" aria-label="Whose charges"><button type="button" aria-pressed={!ours} onClick={() => show(false)}>What lines charge us</button><button type="button" aria-pressed={ours} onClick={() => show(true)}>What we charge</button></div> : null
  return ours ? <Standard top={seg} /> : <div className="lc"><PageHeader title="Local charges" subtitle="Shipping lines, per POL and POD" />{seg}<LineCharges /></div>
}

function OneCustomer({ id }: { id: string }) {
  const [sp] = useSearchParams(); const [name, setName] = useState('')
  useEffect(() => { let live = true; void loadCustomer(id).then((c) => { if (live) setName(c.name) }, () => undefined); return () => { live = false } }, [id])
  const d = sp.get('dir')
  return <div><PageHeader title={name || 'Customer'} subtitle="Local charges of one customer" actions={<BackLink to="/local-charges" className="text-[14px] font-semibold text-link hover:underline">Back to Local charges</BackLink>} /><Card className="p-4 md:p-5"><CustomerLocal key={id} partyId={id} port={sp.get('port')} dir={d === 'Export' || d === 'Import' ? d : null} /></Card></div>
}

function Standard({ top }: { top: ReactNode }) {
  const admin = useIsAdmin(); const kinetic = useCompanyKind() === 'kinetic'; const nav = useNavigate(); const [sp, setSp] = useSearchParams()
  const [ports, setPorts] = useState<LcPort[] | null>(null); const [bad, setBad] = useState(''); const [say, setSay] = useState('')
  const [box, setBox] = useState<null | 'send' | 'excel' | 'port' | 'customer' | 'off'>(null)
  const load = useCallback(async () => { try { setPorts(await loadPorts()); setBad('') } catch (e) { setBad((e as Error).message) } }, [])
  useEffect(() => { void load() }, [load])
  const port = ports?.find((p) => p.id === sp.get('port')) ?? ports?.find((p) => p.export || p.import) ?? ports?.[0] ?? null
  const dir: Dir = sp.get('dir') === 'Export' ? 'Export' : sp.get('dir') === 'Import' ? 'Import' : port && !port.import && port.export ? 'Export' : 'Import'
  const go = (id: string, d: Dir) => setSp((o) => { const x = new URLSearchParams(o); x.set('port', id); x.set('dir', d); return x }, { replace: true })
  const used = async () => { setSay(''); try { const r = await addUsedPorts(); await load(); setSay([r.added.length ? `Added: ${r.added.map(portName).join(', ')}.` : 'Every port of our bookings is here already.', r.unknown.length ? `Not in the sea port master, so not added: ${r.unknown.join(', ')}. Add ${r.unknown.length === 1 ? 'it' : 'them'} under Master data, Ports first.` : ''].filter(Boolean).join(' ')) } catch (e) { setBad((e as Error).message) } }
  return (
    <div className="lc">
      <PageHeader title="Local charges" subtitle="Standard rates for all customers" actions={ports && ports.length > 0 ? <>{admin && <Act id="lc-excel" onClick={() => setBox('excel')}>Excel</Act>}<Act onClick={() => setBox('customer')}>One customer</Act><Act main id="lc-send" onClick={() => setBox('send')}>Send to customer</Act></> : undefined} />
      {top}{bad && <Say bad>{bad}</Say>}{say && <div className="mb-3"><Say>{say}</Say></div>}
      {kinetic && ports && <div className="mb-3.5"><ReeferLocals opened={!ports.length} /></div>}
      {ports && !ports.length && <Card className="p-6 text-center"><h2 className="text-[18px] font-semibold text-text">No ports yet</h2><p className="mx-auto my-2 max-w-md text-[14px] text-text-muted">Start with the ports of our own bookings, or pick them one by one from the sea port master.</p>
        {admin && <div className="mt-4 flex flex-wrap justify-center gap-2"><Act main id="lc-used" onClick={used}>Add ports used by our bookings</Act><Act onClick={() => setBox('port')}>+ Add port</Act></div>}</Card>}
      {ports && port && (
        <div className="grid items-start gap-3.5 md:grid-cols-[230px_minmax(0,1fr)]">
          <Card className="p-2.5 max-md:hidden"><nav aria-label="Ports"><h2 className="px-3 pb-1.5 pt-1 text-[16px] font-semibold text-text">Ports</h2>
            {ports.map((p) => <button key={p.id} type="button" className="lc-port" aria-current={p.id === port.id ? 'true' : undefined} onClick={() => go(p.id, dir)}><span className="min-w-0 break-words">{portName(p.name)}</span>{!p.export && !p.import && <span className="rounded-badge bg-was px-2 py-0.5 text-[12px] font-semibold text-wa">Empty</span>}</button>)}
            {admin && <><button type="button" className="lc-port !text-link" onClick={() => setBox('port')}>+ Add port</button><button type="button" className="lc-port !font-normal !text-text-muted" onClick={used}>Add ports used by our bookings</button><button type="button" className="lc-port !font-normal !text-text-muted" onClick={() => setBox('off')}>Take {portName(port.name)} off the list</button></>}</nav></Card>
          <div className="space-y-2 md:hidden"><label className="block text-[14px] text-text">Port<select className="lc-input mt-1 block w-full" value={port.id} onChange={(e) => go(e.target.value, dir)}>{ports.map((p) => <option key={p.id} value={p.id}>{portName(p.name)}{!p.export && !p.import ? ' (empty)' : ''}</option>)}</select></label>
            {admin && <div className="flex flex-wrap gap-2"><Act onClick={() => setBox('port')}>+ Add port</Act><Act onClick={used}>Add ports used by our bookings</Act></div>}</div>
          <Card className="min-w-0 p-4 md:p-5"><LocalSheet port={port.id} dir={dir} setDir={(d) => go(port.id, d)} party={null} ports={ports} onSaved={() => void load()} /></Card>
        </div>)}
      {box === 'port' && ports && <AddPort ports={ports} onClose={() => setBox(null)} onAdded={(id) => { setBox(null); void load().then(() => go(id, dir)) }} />}
      {box === 'send' && ports && port && <SendLocal ports={ports} first={{ id: port.id, dir }} party={null} onClose={() => setBox(null)} />}
      {box === 'excel' && ports && <ExcelLocal ports={ports} onClose={() => setBox(null)} onSaved={() => { setBox(null); setPorts(null); void load() }} />}
      {box === 'off' && port && <Modal open onClose={() => setBox(null)} title={`Take ${portName(port.name)} off the list`} footer={<><Act onClick={() => setBox(null)}>Cancel</Act><Act main onClick={async () => { try { await setPort(port.id, false); setBox(null); await load() } catch (e) { setBad((e as Error).message); setBox(null) } }}>Take it off</Act></>}><DialogFocus /><p className="text-[14px] text-text">Its rates are kept, and invoices of bookings there are still filled from them. Add the port again to see or change them.</p></Modal>}
      {box === 'customer' && <Modal open onClose={() => setBox(null)} title="Local charges of one customer" subtitle="His own rates over the standard ones" footer={<Act onClick={() => setBox(null)}>Close</Act>}><div className="lc-dialog min-h-[240px]"><DialogFocus /><PartySearchField value="" roles={['Importer', 'Exporter']} placeholder="Search customer..." onSelect={(p) => nav(`/local-charges/customer/${p.id}${port ? `?port=${port.id}&dir=${dir}` : ''}`)} /></div></Modal>}
    </div>
  )
}
