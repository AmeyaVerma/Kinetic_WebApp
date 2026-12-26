import { useEffect, useState } from 'react'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { moveFiles, openAgentFile } from '../../lib/klAgentPortal'
import { supabase } from '../../lib/supabaseClient'
import { moveLabel } from '../../pages/kinetic/portal/agent/agentWords'
import { PartySearchField } from '../nvocc/PartySearchField'

/** What an agent sent with a request, on the Approvals card (docs/KINETIC_PORTAL_RULES.md, agent rule 4; SQL 3841 and 3844). */
const link = 'min-h-6 text-left font-semibold text-link hover:underline max-md:min-h-10'

/** A reported gate move in plain words, with its EIR and photos to open before it is accepted. */
export function MoveAsk({ payload }: { payload: Record<string, unknown> }) {
  const { eir, photos } = moveFiles(payload), [err, setErr] = useState('')
  const open = (p: string) => void openAgentFile(p).then((e) => setErr(e ?? ''))
  const v = (k: string) => (payload[k] == null ? '' : String(payload[k]).trim())
  const rows: [string, string][] = [['Agent', v('agent')], ['Container', v('container_no')], ['Move', moveLabel(v('event'))], ['Date and time', v('event_at') ? fmtDateTime(v('event_at')) : ''], ['Port', v('port')], ['Depot', v('depot_name')],
    ['Condition', v('condition').replace(/^./, (c) => c.toUpperCase())], ['Note', v('note')]]
  return (
    <div className="mt-2 rounded-btn border border-border bg-surface-head/50 p-2.5 text-xs" data-testid="move-files">
      {rows.filter(([, x]) => x).map(([k, x]) => <p key={k} className="text-text-2"><span className="font-medium text-text">{k}:</span> {x}</p>)}
      {v('not_matched') && <p className="mt-1 font-medium text-warning">Look first: {v('not_matched')}.</p>}
      <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        {!eir && !photos.length && <span className="text-text-2">No file with this report.</span>}
        {eir && <button type="button" className={link} onClick={() => open(eir.path)}>Open the EIR</button>}
        {photos.map((p, i) => <button key={p.path} type="button" className={link} onClick={() => open(p.path)}>Photo {i + 1}</button>)}
      </p>
      {err && <p role="alert" className="mt-1 text-danger">{err}</p>}
    </div>
  )
}

/** A booking request from an agent names no customer of ours: staff choose who the booking is for, then it can be approved. */
export function AgentBookingAsk({ requestId, agent, canPick, onReady }: { requestId: string; agent: string; canPick: boolean; onReady: (ok: boolean) => void }) {
  const [p, setP] = useState<Record<string, unknown> | null>(null), [who, setWho] = useState(''), [err, setErr] = useState('')
  useEffect(() => {
    let on = true
    void supabase.from('booking_requests').select('payload, party_id').eq('id', requestId).maybeSingle().then(async ({ data, error }) => {
      const r = data as { payload: Record<string, unknown>; party_id: string | null } | null
      if (!on) return
      if (error || !r) { setErr('The request could not be read just now.'); return }
      setP(r.payload ?? {})
      if (!r.party_id) return
      const { data: c } = await supabase.from('parties').select('display_name, legal_name').eq('id', r.party_id).maybeSingle()
      const n = c as { display_name: string | null; legal_name: string | null } | null
      if (on) { setWho(n?.display_name || n?.legal_name || 'Chosen'); onReady(true) }
    })
    return () => { on = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per request
  }, [requestId])
  const pick = async (id: string, name: string) => {
    setErr('')
    const { error } = await supabase.rpc('kl_agent_request_set_party', { p_request: requestId, p_party: id })
    if (error) { setErr(error.message); return }
    setWho(name); onReady(true)
  }
  const v = (k: string) => (p?.[k] == null ? '' : String(p[k]).trim())
  const rows: [string, string][] = [['Agent', agent], ['Export or import', v('direction')], ['From and to', [v('pol'), v('pod')].filter(Boolean).join(' to ')], ['Containers', [v('containerQty'), v('containerType')].filter(Boolean).join(' x ')], ['Cargo', v('commodity')], ['Weight per container', v('weightPerBoxKg') && `${v('weightPerBoxKg')} kg`],
    ['Shipper', v('shipper')], ['Consignee', v('consignee')], ['Cargo ready', v('readyDate') ? fmtDate(v('readyDate')) : ''], ['Their reference', v('customerReference')]]
  const haz = v('hazardous') === 'true'
  return (
    <div className="mt-2 space-y-2 rounded-btn border border-border bg-surface-head/50 p-2.5 text-xs" data-testid="agent-booking-ask">
      {p && <div>{rows.filter(([, x]) => x).map(([k, x]) => <p key={k} className="text-text-2"><span className="font-medium text-text">{k}:</span> {x}</p>)}</div>}
      {haz && <p className="font-semibold text-danger">Hazardous cargo. The booking needs the MSDS before it can be confirmed.</p>}
      {canPick
        ? <div className="max-w-sm"><p className="mb-1 font-semibold text-text">Customer of this booking</p>
            <PartySearchField value={who} roles={[]} commercialRole="Customer" placeholder="Search the customer" onSelect={(c) => void pick(c.id, c.name)} />
            {!who && <p className="mt-1 text-text-2">Choose the customer first. Then it can be approved.</p>}</div>
        : who && <p className="text-text-2"><span className="font-medium text-text">Customer of this booking:</span> {who}</p>}
      {err && <p role="alert" className="text-danger">{err}</p>}
    </div>
  )
}
