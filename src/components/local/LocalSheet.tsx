import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { Act, DirSeg, Say } from './bits'
import { RateView } from './RateView'
import { RateEdit } from './RateEdit'
import { LocalHistory } from './LocalHistory'
import { useCompanyKind } from '../../lib/company'
import { letGo, typedAndUnsaved } from '../../lib/leaveGuard'
import { loadAgreementDiffs, loadSheet, portName, type Dir, type LcAgreementDiff, type LcPort, type LcSheet, type LcWho } from '../../lib/localCharges'

/** One port, one direction: the standard rates, or one customer's. View, edit, history. */
export function LocalSheet({ port, dir, setDir, party, ports, onSaved, right, after, oneSide }: { port: string; dir: Dir; setDir: (d: Dir) => void; party: LcWho | null; ports: LcPort[]; onSaved?: () => void; right?: React.ReactNode; after?: (s: LcSheet) => React.ReactNode; /** Kinetic's Our tariff: POL or POD and the agent are chosen above, so they are not asked or listed here again */ oneSide?: boolean }) {
  const [s, setS] = useState<LcSheet | null>(null); const [bad, setBad] = useState(''); const [edit, setEdit] = useState<null | 'edit' | 'charge' | 'type' | 'copy'>(null); const [hist, setHist] = useState(false)
  const kinetic = useCompanyKind() === 'kinetic'
  const [diffs, setDiffs] = useState<LcAgreementDiff[]>([])
  const partyId = party?.id ?? null; const agent = !!party?.agent
  const load = useCallback(async () => { try { setS(await loadSheet(port, dir, partyId ? { id: partyId, name: '', agent } : null)); setBad('') } catch (e) { setS(null); setBad((e as Error).message) } }, [port, dir, partyId, agent])
  useEffect(() => { setS(null); setEdit(null); void load() }, [load])
  useEffect(() => { let live = true; setDiffs([]); if (!partyId) void loadAgreementDiffs(port, dir).then((d) => { if (live) setDiffs(d) }, () => undefined); return () => { live = false } }, [port, dir, partyId, s?.stamp])
  if (bad) return <Say bad>{bad}</Say>
  const here = s && s.port.id === port && s.dir === dir ? s : null
  if (!here) return <p className="py-6 text-[14px] text-text-muted" role="status">Loading…</p>
  const empty = here.rows.length === 0
  const own = here.rows.filter((r) => r.own)
  const ends = own.map((r) => r.own_to).filter(Boolean).sort()[0]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h2 className="text-[18px] font-semibold text-text">{portName(here.port.name)}{party && !oneSide ? `, ${dir.toLowerCase()}` : ''}{party && oneSide ? `, ${party.name}` : ''}</h2>
          <p className="text-[14px] text-text-muted">{party ? (own.length && here.rows.every((r) => r.own && r.std_amount == null && !Object.keys(r.std_amounts).length) ? <>Rates of this {agent ? 'agent' : 'customer'}{own[0].own_from ? ` from ${fmtDate(own[0].own_from)}` : ''}{ends ? ` until ${fmtDate(ends)}` : ''}.</> : own.length ? <>Coloured = agreed with this {agent ? 'agent' : 'customer'}{ends ? `, until ${fmtDate(ends)}` : ''}. The rest follow the standard rates by themselves.</> : 'No own rates here. Invoices use the standard ones.')
            : here.from ? `From ${fmtDate(here.from)}. Older rates stay for older bookings.` : 'No rates yet.'}{here.next ? ` The next change starts on ${fmtDate(here.next)}.` : ''}</p></div>
        <div className="flex flex-wrap items-center gap-2 max-md:w-full">{right}{!oneSide && <DirSeg dir={dir} onChange={(d) => { if (!edit || !typedAndUnsaved()) setDir(d); else if (window.confirm('Leave without saving the rates you typed?')) { letGo(); setDir(d) } }} />}</div>
      </div>
      {edit ? <RateEdit key={here.stamp + edit} s={here} party={party} start={edit} ports={ports} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); onSaved?.() }} /> : <>
        {empty ? <div className="rounded-card border border-dashed border-border px-4 py-8 text-center text-[14px] text-text" data-testid="lc-empty">No {dir.toLowerCase()} charges for {portName(here.port.name)} yet. Local invoices for it are typed by hand until there are.</div> : <RateView s={here} own={!!party} />}
        {here.can_edit && <div className="flex flex-wrap gap-2"><Act main id="lc-edit-btn" onClick={() => setEdit('edit')}>{empty ? 'Type rates' : party && !oneSide ? 'Edit own rates' : 'Edit rates'}</Act>
          {!party && <><Act onClick={() => setEdit('charge')}>+ Charge</Act><Act onClick={() => setEdit('type')}>+ Container type</Act><Act onClick={() => setEdit('copy')}>Copy from another port</Act></>}<Act onClick={() => setHist(true)}>History</Act></div>}
        {!here.can_edit && !empty && <Act onClick={() => setHist(true)}>History</Act>}
        {here.last && <p className="text-[13px] text-text-muted">Last saved by {here.last.by ?? 'a person'}, {fmtDateTime(here.last.at)}</p>}
        {diffs.length > 0 && <section className="rounded-card border border-border px-4 py-3" aria-label="Different from the agent agreement" data-testid="lc-agreement"><h3 className="text-[15px] font-semibold text-text">Different from the agent agreement</h3>
          <ul className="mt-1 space-y-1 text-[14px] text-text">{diffs.map((d, i) => <li key={i}>{d.charge}{d.type ? ` ${d.type}` : ''}: {d.ours} here, {d.theirs} in {d.ref}{d.agent ? ` (${d.agent})` : ''}</li>)}</ul></section>}
        {!party && kinetic && !oneSide && <section className="border-t border-border pt-4"><h3 className="text-[16px] font-semibold text-text">Agents with their own rates here</h3><p className="text-[14px] text-text-muted">For bookings of these agents, invoices use these and not the standard ones. A customer's own rate still comes first.</p>
          {here.agents?.length ? <ul className="mt-2 divide-y divide-border text-[14px]" data-testid="lc-agents">{here.agents.map((a) => <li key={a.agent_id} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2"><Link className="min-h-6 font-semibold text-link hover:underline" to={`/local-charges/agent/${a.agent_id}?port=${port}&dir=${dir}`}>{a.name}</Link><span className="text-text">{a.charges}{a.later ? `, from ${fmtDate(a.from)}` : ''}{a.to ? `, until ${fmtDate(a.to)}` : ''}</span></li>)}</ul>
            : <p className="mt-2 text-[14px] text-text">None yet. Press One agent at the top to add them.</p>}</section>}
        {!party && <section className="border-t border-border pt-4"><h3 className="text-[16px] font-semibold text-text">Customers with their own rates here</h3><p className="text-[14px] text-text-muted">For them, invoices use these and not the standard ones.</p>
          {here.customers.length ? <ul className="mt-2 divide-y divide-border text-[14px]" data-testid="lc-customers">{here.customers.map((c) => <li key={c.party_id} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2"><Link className="min-h-6 font-semibold text-link hover:underline" to={`/local-charges/customer/${c.party_id}?port=${port}&dir=${dir}`}>{c.name}</Link><span className="text-text">{c.charges}</span><span className="text-text-muted">{c.to ? `${fmtDate(c.from)} to ${fmtDate(c.to)}` : c.later ? `From ${fmtDate(c.from)}` : 'Until changed'}</span></li>)}</ul>
            : <p className="mt-2 text-[14px] text-text">None yet. Press One customer at the top to add them.</p>}</section>}
      </>}
      {!edit && after?.(here)}
      {hist && <LocalHistory s={here} party={party} onClose={() => setHist(false)} />}
    </div>
  )
}
