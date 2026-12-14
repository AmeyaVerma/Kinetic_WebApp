import { VendorGroupMasterPage } from './VendorGroupMasterPage'
import { RksAgentsMasterPage } from './RksAgentsMasterPage'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useCompanyKind, useFfKind } from '../../lib/company'
import { RksAgentsPage } from '../RksAgentsPage'

/**
 * Master Data -> Agents (spec v2).
 *
 * v2 puts every agent here "and only here": Parties keeps its customers,
 * shippers and consignees, and no agent is kept in Parties. This master feeds
 * the POD Agent picker, the BL's Overseas Agent box, the Arrival Notice, the
 * Delivery Order, pre-alerts, the Agent portal login and Accounts.
 *
 * Sanctions screening is shown because four of the seven agents supplied are
 * Iranian or Iran-connected, and v2 asks for the check to be recorded before
 * a booking is approved against them.
 */
export function AgentsMasterPage() {
  const kind = useCompanyKind()
  const ff = useFfKind()
  // Part E (final decisions): at RKS the Agents master IS the agents list (the Agents menu item goes); picking an agent opens its full page
  if (kind === 'rks') return (
    <div className="space-y-3">
      <Link to="/master" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Master Data</Link>
      <RksAgentsPage fromMaster />
    </div>
  )
  // KP5: the RKS agent list and add flow serves every company that runs the RKS rules (RKS and Kinetic)
  if (ff === 'rks') return <RksAgentsMasterPage />
  return (
    <VendorGroupMasterPage
      config={{
        table: 'agents',
        branchTable: 'agent_branches',
        contactTable: 'agent_contacts',
        parentKey: 'agent_id',
        compliance: true,
        title: 'Agents',
        description:
          'Overseas and origin agents. Shared by both companies as identity data only — payment terms, credit and bookings stay inside each company. Every agent picker reads this master and nothing else.',
      }}
    />
  )
}
