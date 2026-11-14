import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import './store/persistedSlices'
import { supabase } from './lib/supabaseClient'
import { installErrorTracking } from './lib/errorTracking'
import { installDateFormat } from './lib/dates'

installErrorTracking(supabase)
installDateFormat()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
