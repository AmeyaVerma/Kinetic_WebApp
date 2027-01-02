import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { us } from '../../lib/companyFigures'
import type { SoaNet } from '../../lib/moneyFigures'
import { useAuthStore } from '../../store/useAuthStore'
import { FigCard } from './FigCard'
import { FigTable } from './FigTable'

/** undefined = loading, null = could not be read (SQL 4089, Admins only) */
export function useSoaNet(on = true): SoaNet | null | undefined {
  const company = useAuthStore((s) => s.activeCompanyId), [n, setN] = useState<SoaNet | null | undefined>(undefined)
  useEffect(() => { if (!on) return; let live = true; setN(undefined); void Promise.resolve(supabase.rpc('agent_soa_net')).then(({ data, error }) => { if (live) setN(error ? null : (data as SoaNet)) }, () => { if (live) setN(null) }); return () => { live = false } }, [company, on])
  return n
}
/** Rebate credit with agents less what they paid on prepaid shipments (January change 39). */
export const SoaNetCard = ({ n }: { n: SoaNet | null | undefined }) => <FigCard label="Agent SOA net" testId="money-soa" loading={n === undefined} value={n ? us(n.net) : null} tone={n && n.net < 0 ? 'cf-down' : ''} sub={n && n.net < 0 ? 'We owe the agents: they paid more on prepaid shipments than our rebate credit' : 'Rebate credit with agents, less prepaid paid by them'} />
export function SoaNetTable({ n, kl, today }: { n: SoaNet; kl: boolean; today: string }) {
  return <FigTable title="Agent SOA net, by agent" testId="soa-net" period={[`As on ${today}`, 'USD']} rows={n.agents} id={(a) => a.id ?? '-'} max={10} empty="No rebate credit with an agent, and nothing paid by one on a prepaid shipment." to={(a) => (a.id ? `/agents?a=${a.id}` : null)}
    cols={[{ head: 'Agent', v: (a) => a.name, wrap: true }, { head: 'Rebate credit', num: true, v: (a) => a.credit, fmt: us }, { head: 'Paid by agent, prepaid', num: true, v: (a) => a.paid, fmt: us }, { head: 'SOA net', num: true, v: (a) => a.net, fmt: us, tone: (x) => (x < 0 ? 'cf-down' : '') }]}
    foot={<>A shipment is prepaid when its MBL is Prepaid: the amount typed on the agent's SOA counts, otherwise its buy. Months completed in the SOA are left out.{n.blank > 0 && ` ${us(n.blank)} of the credit is on bookings with no MBL terms.`}{kl && ' NVOCC freight collected by an agent is settled in the NVOCC SOA and is not in here.'}</>} />
}
