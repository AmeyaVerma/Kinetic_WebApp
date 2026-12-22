import { useSearchParams } from 'react-router-dom'
import { Tabs } from '../../components/ui/Tabs'
import { useAccess } from '../../lib/access'
import { PortalRequestsPage } from './PortalRequestsPage'
import { MailInboxPage } from '../MailInboxPage'

/**
 * 20 Dec (page plan, Ameya "Build it", his pick: Inbox on the main menu). RKS: customer and agent portal requests and the company mailbox
 * (Mail and documents) were operations work sitting in the profile menu. They are now one Inbox item on the main menu, with a tab each.
 * Same pages and rules as before: Mail and documents still needs mail.inbox.view.
 */
export function RksInboxPage() {
  const access = useAccess()
  const mail = access.can('mail.inbox.view')
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'mail' && mail ? 'mail' : 'portal'
  const setTab = (k: string) => setParams((p) => { const n = new URLSearchParams(p); if (k === 'portal') n.delete('tab'); else n.set('tab', k); return n }, { replace: true })
  return (
    <div className="space-y-5">
      {mail && <Tabs tabs={[{ key: 'portal', label: 'Portal requests' }, { key: 'mail', label: 'Mail and documents' }]} active={tab} onChange={setTab} />}
      {tab === 'mail' ? <MailInboxPage /> : <PortalRequestsPage title="Inbox" />}
    </div>
  )
}
