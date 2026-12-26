import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { MD_PARTS, SIMPLE_BOOKINGS_ON, type MdPart } from '../../lib/simpleView'
import { useCompanyKind } from '../../lib/company'

/**
 * Permissions page, on an Admin's card (RKS, 22 Dec): turns the simple view on or off for that person (memberships.simple_view, SQL 2650,
 * lib/simpleView.ts). Only an Admin can change it (the memberships policy) and the audit trail records it. Before SQL 2650 nothing shows.
 */
export function SimpleViewSwitch({ person }: { person: { user_id: string; name: string } }) {
  const company = useAuthStore((s) => s.activeCompanyId)
  const me = useAuthStore((s) => s.profile?.id)
  const kind = useCompanyKind()
  const [on, setOn] = useState<boolean | null>(null)
  /** null before SQL 3704: then the parts are not offered */
  const [parts, setParts] = useState<MdPart[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => {
    setOn(null); setParts(null); setMsg(null)
    if (!company) return
    let live = true
    void Promise.resolve(supabase.from('memberships').select('*').eq('user_id', person.user_id).eq('tenant_id', company).maybeSingle())
      .then(({ data, error }) => { if (!live || error || !data) return; const m = data as { simple_view: boolean; md_parts?: MdPart[] }; setOn(!!m.simple_view); setParts(m.md_parts ?? null) }, () => undefined)
    return () => { live = false }
  }, [company, person.user_id])
  if (on === null || !company) return null
  const pick = async (p: MdPart, has: boolean) => {
    const next = MD_PARTS.map((x) => x.id).filter((x) => (x === p ? has : parts!.includes(x)))
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.from('memberships').update({ md_parts: next }).eq('user_id', person.user_id).eq('tenant_id', company).select('user_id')
    setBusy(false)
    if (error || !data?.length) { setMsg({ ok: false, text: error?.message ?? 'Not saved. Only an Admin of this company can change it.' }); return }
    setParts(next)
    setMsg({ ok: true, text: `Saved. ${person.name} sees it on Home the next time they open or reload the app.` })
    if (person.user_id === me) void useAuthStore.getState().loadCompanies()
  }
  const change = async (next: boolean) => {
    setBusy(true); setMsg(null)
    // ask for the row back: a change the database does not allow touches no row and gives no error
    const { data, error } = await supabase.from('memberships').update({ simple_view: next }).eq('user_id', person.user_id).eq('tenant_id', company).select('user_id')
    setBusy(false)
    if (error || !data?.length) { setMsg({ ok: false, text: error?.message ?? 'Not saved. Only an Admin of this company can change it.' }); return }
    setOn(next)
    setMsg({ ok: true, text: `Simple view is ${next ? 'on' : 'off'} for ${person.name}. It shows the next time they open or reload the app.` })
    if (person.user_id === me) void useAuthStore.getState().loadCompanies()
  }
  return (
    <div className="mt-4 border-t border-line pt-4" data-testid="simple-view-switch">
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" className="mt-0.5 accent-primary" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} />
        <span><span className="block text-[13px] font-semibold text-heading">Simple view</span>
          <span className="block text-[12px] text-muted">{SIMPLE_BOOKINGS_ON && 'Bookings is one list with a Rates button. '}MNR shows ICD pendency and TEU totals, and Invoicing takes Inbox's place on the menu. {person.name} stays an Admin.</span></span>
      </label>
      {on && parts && <fieldset className="mt-3 pl-7" data-testid="md-parts">
        <legend className="text-[13px] font-semibold text-heading">Also on their Home</legend>
        {MD_PARTS.filter((p) => !p.kl || kind === 'kinetic').map((p) => <label key={p.id} className="flex min-h-8 cursor-pointer items-center gap-3 text-[13px] text-body">
          <input type="checkbox" className="accent-primary" checked={parts.includes(p.id)} disabled={busy} onChange={(e) => void pick(p.id, e.target.checked)} />{p.label}</label>)}
      </fieldset>}
      {msg && <p className={`mt-2 text-xs ${msg.ok ? 'text-primary' : 'text-danger'}`} role="status">{msg.text}</p>}
    </div>
  )
}
