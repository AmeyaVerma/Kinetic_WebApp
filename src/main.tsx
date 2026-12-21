import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/glass.css' // RKS glass design (Ameya, 20 Dec); after index.css so its RKS rules win
import './styles/bookings-journey.css' // RKS Bookings count cards in the hero (Ameya, 20 Dec, Option C)
import './styles/rks-cards.css' // RKS card kit: hero figures, a page's one route card, to-do lists, week strip, split bars, meters (21 Dec)
import './styles/fedrex-glass.css' // Fedrex: the same glass layout in the Fedrex logo colours (20 Dec)
import './styles/fedrex-cards.css' // Fedrex cards: road route on Job orders, to-do, split bar, week strip, meters (Ameya, 21 Dec)
import './styles/fedrex-motion.css' // Fedrex Home card motion: meters, split bar, week marks, to-do rows, link arrow (Siddharth, 21 Dec)
import './styles/full-width.css' // RKS and Fedrex use the whole screen at any width (Siddharth, 20 Dec); after glass.css so it wins
import './styles/auth-glass.css' // sign-in pages and the company picker in the glass look (Siddharth, 20 Dec)
import './styles/motion.css' // RKS animations (Siddharth's 60, 20 Dec); RKS only, off under reduce motion
import './styles/motion-shell.css'
import './styles/motion-ops.css'
import './styles/motion-pages.css'
import './styles/motion-more-b.css'
import './styles/motion-more-c.css'
import './styles/motion-more-a.css'
import './styles/my-todos.css' // My to-do: each person's private list and its animations (Ameya, 21 Dec); every company
import './styles/company-handoff.css' // opening RKS or Fedrex: one colour screen from the picker to the app (Siddharth, 20 Dec)
import './styles/no-glow.css' // RKS + Fedrex: no glow behind menus, pop-ups and panels (Siddharth, 20 Dec); last so it wins
import App from './App'
import './store/persistedSlices'
import { supabase } from './lib/supabaseClient'
import { installErrorTracking } from './lib/errorTracking'
import { initSentry } from './lib/sentry'
import { installDateFormat } from './lib/dates'
import { registerServiceWorker } from './lib/push'
import { installVersionWatch } from './lib/appVersion'
import { installSaveFeedback } from './lib/saveFeedback'
import { installMotion } from './lib/motionKit'
import { Toaster } from './components/ui/Toast'
import { useAuthStore } from './store/useAuthStore'
import { companyKindOf } from './lib/company'
import { tabCompanyKind } from './lib/portalHost'

installErrorTracking(supabase)
// Off unless VITE_SENTRY_DSN is set (docs/SENTRY_SETUP.md).
void initSentry()
installDateFormat()
registerServiceWorker()
installVersionWatch()
// Every Save / Update / Submit press shows Saved, or why it was not saved (Ameya, Dec 17). RKS only: the open RKS company, or the RKS portal tab.
installMotion()
installSaveFeedback(() => {
  const s = useAuthStore.getState()
  return companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name) === 'rks' || tabCompanyKind() === 'rks'
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {/* At the root so sign-in, portal and CFS screens get toasts too, not only screens inside Layout. */}
    <Toaster />
  </StrictMode>,
)
