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

installErrorTracking(supabase)
// Off unless VITE_SENTRY_DSN is set (docs/SENTRY_SETUP.md).
void initSentry()
installDateFormat()
registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
