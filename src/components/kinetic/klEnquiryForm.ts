import type { Enquiry } from '../../lib/enquiries'
import type { NvForm, NvPick } from '../nvocc/nvoccRules'
import { groupOfType } from '../../lib/klFreeDays.ts'

/**
 * Change 6 at Kinetic (19 Dec 2026): "Convert to NVOCC booking" on an enquiry opens the New NVOCC booking form with what the
 * enquiry holds. Pure, so it is tested offline (tests/kinetic/enquiry.test.mjs). Readings (in docs/SIDD_NOTES_KL_DEC18_FINANCE.md):
 * - Customer, shipper, POL, POD and the boxes come across as typed. FPOD is the enquiry's FPOD, else its POD (the enquiry form says
 *   FPOD is only filled "if not the POD"; the NVOCC form needs one).
 * - The enquiry has one agent. On an export it is the destination (POD) agent, on an import the origin agent; with no direction it
 *   is left for the person to place.
 * - Box lines of the same type are added together (the NVOCC form takes each type on one line only), at most 999 a line.
 * - A rate per type becomes one Sell line per type, rate x boxes, in USD or INR (F192); a quote in another currency is not carried. The
 *   freight item of the item list goes on the line; with none, the line waits for a person to choose it.
 * - Free days at destination go to the kind of container they were typed for; two different numbers for one kind are left for the person.
 * - Nothing is filled that the enquiry does not hold (vessel, dates stay as the form starts them).
 */
const pick = (id: string | null | undefined, name: string | null | undefined): NvPick => ({ id: id ?? null, name: (name ?? '').trim() })

export function nvFormFromEnquiry(e: Pick<Enquiry, 'direction' | 'customer_party_id' | 'customer_name' | 'shipper_party_id' | 'shipper_name' | 'pol_id' | 'pol' | 'pod_id' | 'pod' | 'fpod_id' | 'fpod' | 'agent_id' | 'agent_name' | 'containers'> & Partial<Pick<Enquiry, 'quoted_rate' | 'quoted_currency'>>, item?: { id: string; name: string } | null): Partial<NvForm> {
  const counts = new Map<string, number>()
  for (const c of e.containers ?? []) {
    const t = (c.type ?? '').trim()
    if (!t || !(c.n > 0)) continue
    counts.set(t, (counts.get(t) ?? 0) + Math.floor(c.n))
  }
  // F192: only once the item list was asked (item given or null), so the old take-over stays as it was
  const lines = new Map<string, { n: number; sum: number }>(), free = new Map<string, Set<number>>()
  if (item !== undefined) for (const c of e.containers ?? []) {
    const t = (c.type ?? '').trim(), rate = c.rate ?? e.quoted_rate, n = Math.floor(c.n)
    if (!t || !(n > 0)) continue
    if (rate != null && rate > 0) { const l = lines.get(t) ?? { n: 0, sum: 0 }; lines.set(t, { n: l.n + n, sum: l.sum + rate * n }) }
    if (c.free != null) { const g = groupOfType(t); free.set(g, (free.get(g) ?? new Set<number>()).add(c.free)) }
  }
  const cur = e.quoted_currency || 'USD'
  const agent = pick(e.agent_id, e.agent_name)
  const out: Partial<NvForm> = {
    direction: e.direction === 'Import' || e.direction === 'Export' ? e.direction : null,
    customer: pick(e.customer_party_id, e.customer_name),
    loading: pick(e.pol_id, e.pol),
    destination: pick(e.pod_id, e.pod),
    fpod: (e.fpod ?? '').trim() ? pick(e.fpod_id, e.fpod) : pick(e.pod_id, e.pod),
    boxes: [...counts].map(([type, n]) => ({ type, count: String(Math.min(999, n)) })),
  }
  if (lines.size && (cur === 'USD' || cur === 'INR')) out.charges = [...lines].map(([t, l]) => ({ itemId: item?.id ?? '', name: item ? `${item.name}, ${l.n} × ${t}` : `Freight, ${l.n} × ${t}: choose the item`, amount: String(Math.round(l.sum * 100) / 100), currency: cur }))
  const agreed = [...free].filter(([, d]) => d.size === 1).map(([g, d]) => [`${g}|t`, String([...d][0])] as const)
  if (agreed.length) out.freeTyped = Object.fromEntries(agreed)
  if ((e.shipper_name ?? '').trim()) out.shipper = pick(e.shipper_party_id, e.shipper_name)
  if (agent.name && e.direction === 'Export') out.destAgent = agent
  if (agent.name && e.direction === 'Import') out.originAgent = agent
  return out
}
