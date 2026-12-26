import { useSearchParams } from 'react-router-dom'
import { Tabs } from '../../components/ui/Tabs'
import { useAccess } from '../../lib/access'
import { PortalRequestsPage } from './PortalRequestsPage'
import { MailInboxPage } from '../MailInboxPage'
import { PortalLoginsPage } from './PortalLoginsPage'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { useCurrentUser } from '../../store/useAuthStore'

/**
 * 20 Dec (page plan, Ameya "Build it", his pick: Inbox on the main menu). RKS: customer and agent portal requests and the company mailbox
 * (Mail and documents) were operations work sitting in the profile menu. They are now one Inbox item on the main menu, with a tab each.
 * Same pages and rules as before: Mail and documents still needs mail.inbox.view.
 */
export function RksInboxPage() {
  const access = useAccess()
  // Kinetic opens this page as Portal requests; its mailbox keeps its own page
  const kinetic = useCompanyKind() === 'kinetic'
  const rules = useFeature('portal_rules')
  const mail = !kinetic && access.can('mail.inbox.view')
  const [params, setParams] = useSearchParams()
  const admin = useCurrentUser()?.role === 'admin' && rules
  const asked = params.get('tab')
  const tab = asked === 'mail' && mail ? 'mail' : asked === 'logins' && admin ? 'logins' : 'portal'
  const setTab = (k: string) => setParams((p) => { const n = new URLSearchParams(p); if (k === 'portal') n.delete('tab'); else n.set('tab', k); return n }, { replace: true })
  return (
    <div className="space-y-5">
      {(mail || admin) && <Tabs tabs={[{ key: 'portal', label: 'Portal requests' }, ...(admin ? [{ key: 'logins', label: 'Portal logins' }] : []), ...(mail ? [{ key: 'mail', label: 'Mail and documents' }] : [])]} active={tab} onChange={setTab} />}
      {tab === 'mail' ? <MailInboxPage /> : tab === 'logins' ? <PortalLoginsPage /> : <PortalRequestsPage title={kinetic ? 'Portal requests' : 'Inbox'} />}
    </div>
  )
}
