import { useEffect, useState } from 'react'
import { Card } from '../../../components/ui/Card'
import { Chip } from '../../../components/ui/Chip'
import { fmtDate } from '../../../lib/dates'
import { klRpc } from '../klRelease'
import { num, type PortalMe } from './klPortal'
import { Msg, Note, TD, TH, Title } from './PortalBits'

/**
 * KA09 My agreement (Siddharth 19 Dec 2026: "agent agreement + statement visible, read-only"). The agent's own agency
 * agreement with Kinetic and its charges, from kl_agent_my_agreement (SQL 1650). No other agent's terms, no Kinetic buy,
 * sell or profit. Changes only by a message to Kinetic.
 */
interface Charge { charge_name: string; rate_20: number | null; rate_40: number | null; rate_text: string | null; currency: string | null; collected_by: string | null; kinetic_share_pct: number | null }
interface Agreement {
  id: string; ref: string | null; port: string | null; status: string; valid_from: string | null; valid_to: string | null; current: boolean
  currency: string | null; commission_basis: string | null; commission_value: number | null; commission_scope: string | null
  own_handling_per_box: number | null; dnd_kinetic_share_pct: number | null; free_days_dry: number | null; free_days_special: number | null
  payment_terms_days: number | null; signed_copy_name: string | null; charges: Charge[]
}

const BASIS: Record<string, string> = { pct_ocean_freight: '% of ocean freight', per_box: 'per box', per_bl: 'per BL' }
function commission(a: Agreement): string {
  if (a.commission_value == null) return 'Not set'
  if (a.commission_basis === 'pct_ocean_freight') return `${num(a.commission_value).replace(/\.00$/, '')}% of ocean freight`
  return `${a.currency ?? ''} ${num(a.commission_value)} ${BASIS[a.commission_basis ?? ''] ?? ''}`.trim()
}
const who = (v: string | null) => v === 'agent' ? 'You' : v === 'kinetic' ? 'Kinetic' : v ? v.charAt(0).toUpperCase() + v.slice(1) : ''

export function AgentAgreement({ me }: { me: PortalMe }) {
  const [list, setList] = useState<Agreement[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void klRpc('kl_agent_my_agreement', {}).then((r) => {
      if (r.missing) { setList([]); setErr('This page is not switched on yet.'); return }
      setList((r.data as Agreement[]) ?? []); setErr(r.error ?? '')
    })
  }, [])
  const current = (list ?? []).filter((a) => a.current)
  const older = (list ?? []).filter((a) => !a.current)
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-text">My agreement</h1>
        <p className="text-fs-body text-text-muted">{me.agentName} · your agency agreement with Kinetic Line, read only</p>
      </div>
      <Msg text={err} />
      {list === null ? <p className="text-fs-body text-text-muted">Loading…</p>
        : list.length === 0 ? <Card className="p-6"><p className="text-fs-body text-text-muted">No agreement is on file for your office yet. Kinetic Mumbai adds it.</p></Card>
        : [...current, ...older].map((a) => <AgreementCard key={a.id} a={a} />)}
      <Note>To change anything in your agreement, send Kinetic Mumbai a message. Kinetic updates it here once it is signed.</Note>
    </div>
  )
}

function AgreementCard({ a }: { a: Agreement }) {
  const facts: [string, string][] = [
    ['Port', a.port ?? ''],
    ['Valid', `${fmtDate(a.valid_from)}${a.valid_to ? ` to ${fmtDate(a.valid_to)}` : ', open-ended'}`],
    ['Currency', a.currency ?? ''],
    ['Commission', commission(a)],
    ...(a.own_handling_per_box != null ? [['Your handling per box', `${a.currency ?? ''} ${num(a.own_handling_per_box)}`] as [string, string]] : []),
    ...(a.dnd_kinetic_share_pct != null ? [['Detention: Kinetic\'s share', `${num(a.dnd_kinetic_share_pct).replace(/\.00$/, '')}%`] as [string, string]] : []),
    ['Free days', [a.free_days_dry != null ? `${a.free_days_dry} dry` : '', a.free_days_special != null ? `${a.free_days_special} special` : ''].filter(Boolean).join(', ') || 'As per tariff'],
    ...(a.payment_terms_days != null ? [['Payment terms', `${a.payment_terms_days} days`] as [string, string]] : []),
    ...(a.signed_copy_name ? [['Signed copy', `${a.signed_copy_name} (ask Kinetic for a copy)`] as [string, string]] : []),
  ]
  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Title>{a.ref ?? 'Agreement'}</Title>
        <Chip variant={a.current ? 'delivered' : 'booked'}>{a.current ? 'In force' : a.status === 'active' ? 'Not in force today' : a.status.charAt(0).toUpperCase() + a.status.slice(1)}</Chip>
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-fs-body sm:grid-cols-2">
        {facts.map(([k, v]) => <div key={k} className="flex gap-3"><dt className="w-44 shrink-0 text-text-muted">{k}</dt><dd className="text-text">{v}</dd></div>)}
      </dl>
      {a.charges.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] rounded-card border border-border">
            <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Charge</th><th className={`${TH} text-right`}>20 ft</th><th className={`${TH} text-right`}>40 ft</th><th className={TH}>Collected by</th><th className={`${TH} text-right`}>Kinetic share</th></tr></thead>
            <tbody>
              {a.charges.map((c, i) => (
                <tr key={`${c.charge_name}-${i}`} className="border-b border-border last:border-0">
                  <td className={TD}>{c.charge_name}{c.rate_text && <span className="block text-fs-caption text-text-muted">{c.rate_text}</span>}</td>
                  <td className={`${TD} text-right font-mono`}>{c.rate_20 != null ? `${c.currency ?? a.currency ?? ''} ${num(c.rate_20)}` : ''}</td>
                  <td className={`${TD} text-right font-mono`}>{c.rate_40 != null ? `${c.currency ?? a.currency ?? ''} ${num(c.rate_40)}` : ''}</td>
                  <td className={TD}>{who(c.collected_by)}</td>
                  <td className={`${TD} text-right font-mono`}>{c.kinetic_share_pct != null ? `${num(c.kinetic_share_pct).replace(/\.00$/, '')}%` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
