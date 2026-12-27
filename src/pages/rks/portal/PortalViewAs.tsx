import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { endView, setActiveView } from '../../../lib/portalView'
import { Loading } from '../../../components/ui/Loading'
import type { AppUser } from '../../../store/useAuthStore'
import { RksPortal } from './RksPortal'
import { loadRksHome, type RksHome } from './rksPortal'
import { KlPortal } from '../../kinetic/portal/KlPortal'
import { loadPortalMe, type PortalMe } from '../../kinetic/portal/klPortal'

/** Rule 24: the real portal screens as one customer or agent login sees them, view only. The opening is written to the audit log. */
export function PortalViewAs({ user, account }: { user: AppUser; account: string }) {
  const [got, setGot] = useState<{ home: RksHome | null; agent: PortalMe | null; who: string } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    void (async () => {
      const { data, error } = await supabase.rpc('portal_view_as_start', { p_account: account })
      if (!live) return
      if (error) return setErr(error.message)
      setActiveView(account)
      const home = await loadRksHome().catch(() => null)
      const me = home ? null : (await loadPortalMe().catch(() => null))?.me
      const agent = me?.kind === 'agent' ? me : null
      if (!live) return
      if (home || agent) setGot({ home, agent, who: String(data ?? '') }); else setErr('The portal did not open for this login.')
    })()
    return () => { live = false; setActiveView(null) }
  }, [account])
  const close = () => { endView(); window.close(); window.location.assign('/') } // a tab the browser will not close goes back to the ERP
  const bar = (
    <div className="sticky top-0 z-[60] flex flex-wrap items-center justify-center gap-3 bg-warning px-4 py-1.5 text-[13px] font-semibold text-white dark:text-slate-900" role="status" data-testid="view-as-bar">
      <span>{got ? `Viewing as ${got.who} (${got.home?.partyName ?? got.agent?.agentName ?? 'agent'}). View only.` : 'Opening the portal…'}</span>
      <button type="button" className="rounded-btn border border-white/70 px-2 py-0.5" onClick={close}>Close</button>
    </div>
  )
  return <>{bar}{err ? <p className="p-8 text-center text-[13px] text-danger" role="alert">{err}</p> : got?.home ? <RksPortal user={{ ...user, name: got.who }} home={got.home} onLeave={close} /> : got?.agent ? <KlPortal user={{ ...user, name: got.who }} me={got.agent} onLeave={close} /> : <Loading />}</>
}
