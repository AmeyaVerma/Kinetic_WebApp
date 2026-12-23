import { supabase } from './supabaseClient'

/** rks_mnr_boxes for the Home and MNR cards. Cards that open together share one request; a card opened later reads fresh. */
type Answer = { data: unknown; error: { message: string } | null }
let running: Promise<Answer> | null = null
export function readMnrBoxes(): Promise<Answer> {
  running ??= Promise.resolve(supabase.rpc('rks_mnr_boxes')).then(({ data, error }) => ({ data, error })).finally(() => { running = null })
  return running
}
