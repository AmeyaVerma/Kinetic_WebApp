import { AgentLiveSection } from '../components/agents/AgentLiveSection'
import { HeroTitle } from '../components/ui/HeroTitle'
import { useInTab } from '../components/ui/inTab'

export function AgentsPage() {
  const inTab = useInTab() // shown as a tab of a merged Kinetic page: the title is above the tabs
  return (
    <div className="space-y-5">
      <HeroTitle><div>
        {!inTab && <h1 className="text-2xl font-bold">Agents</h1>}
        <p className="mt-1 text-sm text-muted">
          Every agent in the agents master with its real bookings, requests, portal logins and documents. Agents can act on
          Kinetic Line's behalf, so changes to name, tax or bank details go through a document-backed approval.
        </p>
      </div></HeroTitle>
      <AgentLiveSection />
    </div>
  )
}
