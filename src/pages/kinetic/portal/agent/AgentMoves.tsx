import { useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { DateInput } from '../../../../components/ui/DateInput'
import { Loading } from '../../../../components/ui/Loading'
import { Banner, BTN_MAIN, Empty, MONO, PAGE_SIZE, PageHead, Pager, PCard, P_TD, P_TH, StatusChip, TabBar } from '../../../../components/portalShell/PortalShell'
import { loadBoxes, loadMoves, say, sendMove, type AgentMove } from './agentApi'
import { agentFileProblem, answerSign, boxNo, cleanNo, GATE_MOVES, moveLabel, moveProblem, needsEir, needsPhotos, type MoveForm } from './agentWords'
import { BOX, dayTime, localDay, useList, useTab } from './agentUtil'
import { Field, FileBox, Say } from './bits'

/** Rule 4: gate moves of the whole office, and our answer to each. */
type Show = 'all' | 'waiting' | 'yes' | 'no'
const LABEL: Record<Exclude<Show, 'all'>, string> = { waiting: 'With Kinetic', yes: 'Accepted', no: 'Not accepted' }
export function AgentMoves({ canSend }: { canSend: boolean }) {
  useTab('Gate moves')
  const { rows, err } = useList(loadMoves)
  const sent = (useLocation().state as { sent?: string } | null)?.sent
  const [show, setShow] = useState<Show>('all')
  const [page, setPage] = useState(0)
  if (!rows) return <Loading />
  const inTab = (m: AgentMove, t: Show) => t === 'all' || answerSign(m.status).label === LABEL[t]
  const shown = rows.filter((m) => inTab(m, show))
  return (
    <>
      <PageHead title="Gate moves" note="The moves your office reported. A container moves in our books once Kinetic accepts."
        actions={canSend ? <Link to="/agent/gate-moves/new" className={BTN_MAIN}>Report a move</Link> : undefined} />
      {sent && <Banner tone="ok">The move for {boxNo(sent)} is sent. Kinetic checks it and answers here.</Banner>}
      {err && <Banner tone="bad">{err}</Banner>}
      <TabBar value={show} onChange={(t) => { setShow(t); setPage(0) }} tabs={(['all', 'waiting', 'yes', 'no'] as Show[]).map((k) => ({ key: k, label: k === 'all' ? 'All' : LABEL[k], count: rows.filter((m) => inTab(m, k)).length }))} />
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>{rows.length ? 'No moves here.' : 'No gate moves reported yet.'}</Empty> : <><MoveList moves={shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)} /><Pager page={page} total={shown.length} onPage={setPage} /></>}
      </PCard>
    </>
  )
}

const files = (m: AgentMove) => [m.eir_name && 'EIR', m.photos ? `${m.photos} photo${m.photos === 1 ? '' : 's'}` : null].filter(Boolean).join(', ') || '-'
export function MoveList({ moves }: { moves: AgentMove[] }) {
  return (
    <>
      <div className="hidden overflow-x-auto lg:block"><table className="w-full">
        <thead className="bg-surface-head"><tr><th className={P_TH}>Container</th><th className={P_TH}>Move</th><th className={P_TH}>Date and time</th><th className={P_TH}>Depot</th><th className={P_TH}>Files</th><th className={P_TH}>Sent by</th><th className={P_TH}>Answer</th></tr></thead>
        <tbody>
          {moves.map((m) => (
            <tr key={m.id} className="border-t border-row-line">
              <td className={`${P_TD} ${MONO} whitespace-nowrap font-semibold`}>{boxNo(m.no)}</td>
              <td className={P_TD}>{moveLabel(m.event)}{m.condition === 'damaged' && <span className="block text-fs-caption text-danger">Damaged</span>}</td>
              <td className={`${P_TD} whitespace-nowrap`}>{dayTime(m.event_at)}</td>
              <td className={P_TD}>{m.depot || '-'}</td>
              <td className={P_TD}>{files(m)}</td>
              <td className={P_TD}>{m.sent_by || '-'}<span className="block text-fs-caption text-text-muted">{dayTime(m.sent_at)}</span></td>
              <td className={P_TD}><StatusChip status={answerSign(m.status)} />{m.reason && <span className="mt-0.5 block max-w-[260px] text-fs-caption text-text-muted">{m.reason}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <ul className="divide-y divide-row-line lg:hidden">
        {moves.map((m) => (
          <li key={m.id} className="px-5 py-3 text-[13px]">
            <span className="flex items-start justify-between gap-2"><span className={`${MONO} font-semibold`}>{boxNo(m.no)}</span><StatusChip status={answerSign(m.status)} /></span>
            <span className="mt-1 block">{moveLabel(m.event)}{m.condition === 'damaged' && <span className="text-danger"> · Damaged</span>}</span>
            <span className="block text-text-muted">{[dayTime(m.event_at), m.depot, files(m)].filter((x) => x && x !== '-').join(' · ')}</span>
            {m.reason && <span className="block text-text-muted">{m.reason}</span>}
          </li>
        ))}
      </ul>
    </>
  )
}

const FILES = '.pdf,.jpg,.jpeg,.png'
export function AgentMoveForm({ tenantId, canSend }: { tenantId: string | null; canSend: boolean }) {
  useTab('Report a move')
  const [params] = useSearchParams()
  const go = useNavigate()
  const boxes = useList(loadBoxes)
  const [id] = useState(() => crypto.randomUUID())
  const [f, setF] = useState<MoveForm>(() => ({ no: params.get('no') ?? '', event: GATE_MOVES.some((m) => m.key === params.get('event')) ? params.get('event')! : '', date: localDay(), time: new Date().toTimeString().slice(0, 5), depot: '', condition: '', note: '' }))
  const [eir, setEir] = useState<File[]>([])
  const [photos, setPhotos] = useState<File[]>([])
  const [st, setSt] = useState<{ busy?: boolean; err?: string }>({})
  const set = (k: keyof MoveForm) => (e: { target: { value: string } }) => { const v = e.target.value; setF((x) => ({ ...x, [k]: v, ...(k === 'event' && v !== 'gate_in_depot' ? { condition: '' } : {}) })); setSt({}) }
  const depots = useMemo(() => [...new Set((boxes.rows ?? []).map((b) => b.depot).filter((x): x is string => !!x))].sort(), [boxes.rows])
  const back = { to: '/agent/gate-moves', label: 'Gate moves' }
  if (!canSend) return <><PageHead title="Report a move" back={back} /><PCard><p className="text-[13px] text-text-muted">Your login cannot report moves. Ask your company Admin.</p></PCard></>
  const wantsEir = needsEir(f.event), wantsPhotos = needsPhotos(f.event, f.condition), depot = f.event === 'gate_in_depot' || f.event === 'gate_out_depot'
  const send = async () => {
    // only what the form shows goes: a file or a depot picked for another move stays behind
    const e = wantsEir ? eir[0] ?? null : null, p = wantsPhotos ? photos : []
    const bad = moveProblem(f, !!e, p.length, Date.now())
    if (bad) return setSt({ err: bad })
    setSt({ busy: true })
    try {
      await sendMove(tenantId, id, { no: cleanNo(f.no), event: f.event, at: new Date(`${f.date}T${f.time}:00`), depot: depot ? f.depot : '', condition: f.condition, note: f.note }, e, p)
      go('/agent/gate-moves', { state: { sent: cleanNo(f.no) } })
    } catch (x) { setSt({ err: say(x, 'Could not send the move.') }) }
  }
  return (
    <>
      <PageHead title="Report a move" back={back} note="Kinetic checks the move and accepts it." />
      <PCard>
        <form className="max-w-[720px]" data-testid="move-form" onSubmit={(e) => { e.preventDefault(); if (!st.busy) void send() }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Container" need><input className={`${BOX} font-mono`} list="agent-boxes" maxLength={20} value={f.no} onChange={set('no')} autoCapitalize="characters" /></Field>
            <datalist id="agent-boxes">{(boxes.rows ?? []).map((b) => <option key={b.id} value={b.no}>{[b.size, b.ref].filter(Boolean).join(' · ')}</option>)}</datalist>
            <Field label="Move" need><select className={BOX} value={f.event} onChange={set('event')}><option value="">Choose</option>{GATE_MOVES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></Field>
            <Field label="Date" need><DateInput value={f.date} max={localDay()} onChange={(v) => set('date')({ target: { value: v } })} className="mt-1" inputClassName="ops-input" aria-label="Date" /></Field>
            <Field label="Time" need><input type="time" className={`${BOX} dark:[color-scheme:dark]`} value={f.time} onChange={set('time')} /></Field>
            {depot && <Field label="Depot" need={f.event === 'gate_in_depot'}><input className={BOX} list="agent-depots" maxLength={120} value={f.depot} onChange={set('depot')} /></Field>}
            <datalist id="agent-depots">{depots.map((d) => <option key={d} value={d} />)}</datalist>
            {f.event === 'gate_in_depot' && <Field label="Condition"><select className={BOX} value={f.condition} onChange={set('condition')}><option value="">Not surveyed yet</option><option value="sound">Sound</option><option value="damaged">Damaged</option></select></Field>}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {wantsEir && <FileBox label="EIR" need hint="PDF, JPG or PNG, up to 10 MB" accept={FILES} files={eir} onChange={(x) => { setEir(x); setSt({}) }} check={(x) => agentFileProblem(x)} />}
            {wantsPhotos && <FileBox label="Photos of the damage" need many hint="JPG or PNG, up to 10 MB each" accept=".jpg,.jpeg,.png" files={photos} onChange={(x) => { setPhotos(x); setSt({}) }} check={(x) => agentFileProblem(x, true)} />}
          </div>
          <div className="mt-4 grid gap-3">
            <Field label="Note"><textarea className={BOX} rows={2} maxLength={500} value={f.note} onChange={set('note')} /></Field>
            <Say err={st.err} />
            <div><button type="submit" disabled={st.busy} className={BTN_MAIN}>{st.busy ? 'Sending…' : 'Send move'}</button></div>
          </div>
        </form>
      </PCard>
    </>
  )
}
