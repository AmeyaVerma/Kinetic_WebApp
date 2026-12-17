import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import './store/persistedSlices'
import { supabase } from './lib/supabaseClient'
import { installErrorTracking } from './lib/errorTracking'
import { initSentry } from './lib/sentry'
import { installDateFormat } from './lib/dates'
import { registerServiceWorker } from './lib/push'
import { installVersionWatch } from './lib/appVersion'
import { installSaveFeedback } from './lib/saveFeedback'
import { Toaster } from './components/ui/Toast'

installErrorTracking(supabase)
// Off unless VITE_SENTRY_DSN is set (docs/SENTRY_SETUP.md).
void initSentry()
installDateFormat()
registerServiceWorker()
installVersionWatch()
// Every Save / Update / Submit press shows Saved, or why it was not saved (Ameya, Dec 17).
installSaveFeedback()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    {/* At the root so sign-in, portal and CFS screens get toasts too, not only screens inside Layout. */}
    <Toaster />
  </StrictMode>,
)
