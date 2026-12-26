import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/**
 * Inbox stays off the RKS menu while nothing can be in it (audit F178): no customer login and no mailbox is connected. The first portal request or mail puts
 * it back by itself. Asked once per company for 5 minutes; the page itself always opens by its address.
 */
let kept: { key: string; at: number; p: Promise<boolean> } | null = null
async function ask(company: string, logins: boolean): Promise<boolean> {
  const [a, b, c] = await Promise.all([
    supabase.from('portal_threads').select('id').eq('tenant_id', company).limit(1),
    supabase.from('rks_mail_inbox').select('id').eq('tenant_id', company).limit(1),
    // the list of logins is a tab of Inbox: customer logins at RKS (Admins only read these), any portal login at Kinetic
    logins ? supabase.from('memberships').select('id').eq('tenant_id', company).in('role', ['customer', 'agent']).limit(1)
      : supabase.from('portal_accounts').select('id').eq('tenant_id', company).eq('kind', 'customer').limit(1),
  ])
  return !!a.data?.length || !!b.data?.length || !!c.data?.length
}
export function useInboxLive(company: string | null | undefined, on: boolean, /** Kinetic: a portal login alone brings it back too */ logins = false): boolean {
  const [live, setLive] = useState(false)
  useEffect(() => {
    if (!on || !company) { setLive(false); return }
    let here = true
    if (!kept || kept.key !== company || Date.now() - kept.at > 300_000) kept = { key: company, at: Date.now(), p: ask(company, logins).catch(() => false) }
    void kept.p.then((x) => { if (here) setLive(x) })
    return () => { here = false }
  }, [company, on, logins])
  return live
}
