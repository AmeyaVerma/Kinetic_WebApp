import { supabase } from './supabaseClient'
import { companyKindOf } from './companyKind'
import { useAuthStore } from '../store/useAuthStore'
import type { MnrBox } from './rksMnr'

/** rks_mnr_boxes for the Home and MNR cards. Cards that open together share one request; a card opened later reads fresh. */
type Answer = { data: unknown; error: { message: string } | null }
let running: Promise<Answer> | null = null
export function readMnrBoxes(): Promise<Answer> {
  running ??= Promise.resolve(supabase.rpc('rks_mnr_boxes')).then(({ data, error }) => ({ data, error })).finally(() => { running = null })
  return running
}

const atKinetic = () => { const s = useAuthStore.getState(); return companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name) === 'kinetic' }
let nvRunning: Promise<Answer> | null = null
/** Kinetic's NVOCC boxes in the same shape (SQL 3140); an empty list at RKS. Shared by cards that open together. */
export function readNvBoxes(): Promise<Answer> {
  if (!atKinetic()) return Promise.resolve({ data: [], error: null })
  nvRunning ??= Promise.resolve(supabase.rpc('kl_mnr_boxes')).then(({ data, error }) => ({ data, error })).finally(() => { nvRunning = null })
  return nvRunning
}
/** Freight containers and, at Kinetic, NVOCC boxes together. One of the two failing does not hide the other. */
export async function readAllBoxes(): Promise<{ data: MnrBox[]; error: { message: string } | null }> {
  const [f, n] = await Promise.all([readMnrBoxes(), readNvBoxes()])
  return { data: [...((f.error ? null : (f.data as MnrBox[] | null)) ?? []), ...((n.error ? null : (n.data as MnrBox[] | null)) ?? [])], error: f.error && n.error ? f.error : f.error && !atKinetic() ? f.error : null }
}
/** Where a booking of the MNR list opens: NVOCC on its own Containers tab, freight on its MNR page. */
export const boxLink = (r: { ffId: string; ref: string; nv?: boolean }): string => (r.nv ? `/nvocc/${encodeURIComponent(r.ref)}?tab=container` : `/mnr-tracking/${r.ffId}`)
