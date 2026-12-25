import { VendorGroupMasterPage } from './VendorGroupMasterPage'
import { ArrowLeft } from 'lucide-react'
import { useFfKind } from '../../lib/company'
import { RksAgentsPage } from '../RksAgentsPage'
import { BackLink } from '../../components/ui/BackLink'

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
  const ff = useFfKind()
  // Part E (final decisions): at RKS the Agents master IS the agents list (the Agents menu item goes); picking an agent opens its full page
  if (ff === 'rks') return ( // KR4: RKS and Kinetic; Kinetic's NVOCC agents stay in the list with their roles
    <div className="space-y-3">
      <BackLink to="/master" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Master Data</BackLink>
      <RksAgentsPage fromMaster />
    </div>
  )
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
