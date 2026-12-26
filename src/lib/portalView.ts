/**
 * "View as" (rule 24, SQL 3803; agents SQL 3840): an Admin opens the customer or agent portal in its own tab as one login sees it. This tab names the login in a header
 * on the portal's own calls; the database checks the Admin and makes the call read-only. No imports, so tests can run it in node.
 */
export const VIEW_AS_HEADER = 'x-sd-view-as'
export const VIEW_AS_PARAM = 'portal-view'
const KEY = 'sd-portal-view-as'
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
let active: string | null = null

/** The login this tab was opened for: from the address once, then kept for reloads of this tab. */
export function requestedView(): string | null {
  try {
    const p = new URLSearchParams(window.location.search).get(VIEW_AS_PARAM)
    if (p && UUID.test(p)) { sessionStorage.setItem(KEY, p); window.history.replaceState(null, '', '/') }
    const v = sessionStorage.getItem(KEY)
    return v && UUID.test(v) ? v : null
  } catch { return null }
}
export function endView() { active = null; try { sessionStorage.removeItem(KEY) } catch { /* private mode */ } }
/** Turned on only while the portal itself is drawn, so the staff app's own calls never carry the header. */
export function setActiveView(id: string | null) { active = id }
export const viewingPortal = () => active !== null

const PORTAL_CALL = /\/rest\/v1\/rpc\/(rks_portal_|kl_portal_|kl_agent_|portal_|set_portal_)/
const PORTAL_WRITE = /\/rpc\/(rks_portal_(decide|report|send)|kl_portal_(send|request)|kl_agent_(collect|move_send|soa_send)\b|portal_(new_thread|reply|invite|kyc_add|log|saved_party_(save|delete))|set_portal_)/
export function viewHeader(url: string, id: string | null = active): string | null {
  return id && PORTAL_CALL.test(url) && !url.includes('portal_view_as_start') ? id : null
}
/** The database refuses these as well; stopping them here gives a plain message and keeps files from being uploaded. */
export function viewBlocks(url: string, method: string, id: string | null = active): boolean {
  if (!id || url.includes('/auth/v1/')) return false
  if (PORTAL_WRITE.test(url)) return true
  if (url.includes('/functions/v1/')) return true
  return url.includes('/storage/v1/object/') && !url.includes('/object/sign/') && !['GET', 'HEAD'].includes(method.toUpperCase())
}
export const VIEW_MESSAGE = 'You are only viewing this portal, so nothing can be sent, changed or downloaded here.'
