import { companyAddressKind } from './companyAddress'

/**
 * Pages open at once (Siddharth, 23 Dec: "the loading is so slow across the erp, fix it"). Each screen's code is its own download, and it used to
 * start only when the menu was tapped. Now, once the first page is up and the phone is idle, the screens on this person's menu are fetched quietly,
 * one after another; and a link starts its own page the moment a finger or the pointer goes down on it. Only code is fetched here, never data, and
 * the browser keeps it, so it is downloaded once per release. On "data saver" or a 2G line only the touched page is fetched.
 */
const PAGES: [RegExp, () => Promise<unknown>][] = [
  [/^\/home\/?$/, () => (companyAddressKind() === 'fedrex' ? import('../pages/cfs/CfsF9') : import('../pages/HomePage'))],
  [/^\/freight\/?$/, () => import('../pages/FreightPage')],
  [/^\/freight\/[0-9a-f-]{20,}/, () => import('../pages/FfDetailPage')],
  [/^\/nvocc\/?$/, () => import('../pages/NvoccPage')],
  [/^\/nvocc\/[0-9a-f-]{20,}/, () => import('../pages/BookingDetailPage')],
  [/^\/enquiries/, () => import('../pages/EnquiriesPage')],
  [/^\/mnr-tracking\/?$/, () => import('../pages/MnrTrackingPage')],
  [/^\/inbox/, () => import('../pages/rks/RksInboxPage')],
  [/^\/accounts\/?$/, () => import('../pages/AccountsPage')],
  [/^\/bl-approvals/, () => import('../pages/kinetic/BlApprovalsPage')],
  [/^\/invoice-approvals/, () => import('../pages/rks/SimpleInvoicingPage')],
  [/^\/finance/, () => import('../components/finance/section/FinancePage')],
  [/^\/approvals/, () => import('../pages/ApprovalsPage')],
  [/^\/reports/, () => import('../pages/ReportsPage')],
  [/^\/master\/?$/, () => import('../pages/MasterDataPage')],
  [/^\/fleet\/?$/, () => import('../pages/kinetic/FleetPage')],
  [/^\/(free-days|documents)/, () => import('../pages/kinetic/MergedPages')],
  [/^\/cfs\/job-orders\/?$/, () => Promise.all([import('../pages/cfs/CfsRoutes'), import('../pages/cfs/CfsJobOrdersPage')])],
  [/^\/cfs\/job-orders\/./, () => Promise.all([import('../pages/cfs/CfsRoutes'), import('../pages/cfs/CfsJobOrderPage')])],
  [/^\/cfs\/(pipeline|port|in-cfs|customs)/, () => Promise.all([import('../pages/cfs/CfsRoutes'), import('../pages/cfs/CfsYard')])],
  [/^\/cfs\/(out|empty)/, () => Promise.all([import('../pages/cfs/CfsRoutes'), import('../pages/cfs/CfsOut')])],
  [/^\/cfs\/dsr/, () => Promise.all([import('../pages/cfs/CfsRoutes'), import('../pages/cfs/CfsDsrPage')])],
  [/^\/cfs\/invoices/, () => Promise.all([import('../pages/cfs/CfsRoutes'), import('../pages/cfs/CfsBilling')])],
  [/^\/cfs\/bills/, () => Promise.all([import('../pages/cfs/CfsRoutes'), import('../pages/cfs/CfsBills')])],
]
const done = new Set<RegExp>()
/** Fetches the code of the page at this address, once. A failure is forgotten: the page asks again when it opens. */
export function warmPage(href: string): Promise<unknown> {
  const path = href.split(/[?#]/)[0]
  const hit = PAGES.find(([re]) => re.test(path))
  if (!hit || done.has(hit[0])) return Promise.resolve()
  done.add(hit[0])
  return hit[1]().catch(() => { done.delete(hit[0]) })
}

type Line = { saveData?: boolean; effectiveType?: string }
const slowLine = () => { const c = (navigator as unknown as { connection?: Line }).connection; return !!c && (!!c.saveData || /2g/.test(c.effectiveType ?? '')) }
const idle = () => new Promise<void>((r) => { const w = window as unknown as { requestIdleCallback?: (f: () => void, o: { timeout: number }) => void }; if (w.requestIdleCallback) w.requestIdleCallback(() => r(), { timeout: 2500 }); else setTimeout(r, 300) })

/** Called once by the app shell. Returns the clean-up. */
export function installPageWarming(): () => void {
  const touch = (e: Event) => {
    const a = (e.target as Element | null)?.closest?.('a[href]')
    const href = a?.getAttribute('href')
    if (href?.startsWith('/')) void warmPage(href)
    // a row that opens a booking is not a link: its page is the one the list leads to
    else if ((e.target as Element | null)?.closest?.('tbody tr, [data-row]')) {
      const p = window.location.pathname
      const next = p === '/freight' ? '/freight/00000000-0000-0000-0000-000000000000' : p === '/nvocc' ? '/nvocc/00000000-0000-0000-0000-000000000000' : p.startsWith('/cfs/') ? '/cfs/job-orders/x' : null
      if (next) void warmPage(next)
    }
  }
  document.addEventListener('pointerdown', touch, { passive: true, capture: true })
  document.addEventListener('pointerover', touch, { passive: true })
  let live = true
  const t = setTimeout(async () => {
    if (slowLine()) return
    const links = [...document.querySelectorAll<HTMLAnchorElement>('.rks-mainnav a[href^="/"], nav[aria-label="Main"] a[href^="/"]')].map((a) => a.getAttribute('href')!)
    const seen = new Set<string>(links)
    if (seen.has('/freight')) links.push('/freight/00000000-0000-0000-0000-000000000000')
    if (seen.has('/nvocc')) links.push('/nvocc/00000000-0000-0000-0000-000000000000')
    if (seen.has('/cfs/job-orders')) links.push('/cfs/job-orders/x', '/cfs/in-cfs')
    // Finance holds Invoicing in its drop-down, so it is not in the page yet
    if (seen.has('/freight') && !seen.has('/accounts') && document.querySelector('.rks-mainnav button')) links.push('/accounts')
    for (const href of links) {
      if (!live) return
      await idle()
      while (live && document.visibilityState !== 'visible') await new Promise((r) => setTimeout(r, 1500))
      await warmPage(href)
    }
  }, 1200)
  return () => { live = false; clearTimeout(t); document.removeEventListener('pointerdown', touch, { capture: true }); document.removeEventListener('pointerover', touch) }
}
