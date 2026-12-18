import { supabase } from '../../../lib/supabaseClient'
import type { ReportSetup } from './opsReportData'

/**
 * Saved report setups for the master report builder. They live in the table ops_report_setups (SQL file 0790). Until that file is
 * applied the table does not exist, so setups are kept in this browser instead and the screen says so.
 */
export interface SavedSetup { id: string; name: string; setup: ReportSetup; shared: boolean; mine: boolean; createdAt: string }
export type SetupStore = 'database' | 'browser'

const localKey = (tenantId: string) => `ops-report-setups:${tenantId}`
const readLocal = (tenantId: string): SavedSetup[] => {
  try { return (JSON.parse(localStorage.getItem(localKey(tenantId)) ?? '[]') as SavedSetup[]).map((s) => ({ ...s, mine: true })) } catch { return [] }
}
const writeLocal = (tenantId: string, list: SavedSetup[]) => { try { localStorage.setItem(localKey(tenantId), JSON.stringify(list)) } catch { /* storage full or blocked */ } }

export async function listSetups(tenantId: string, userId: string): Promise<{ store: SetupStore; list: SavedSetup[] }> {
  const { data, error } = await supabase.from('ops_report_setups').select('id, name, setup, shared, user_id, created_at').eq('tenant_id', tenantId).order('name').limit(500)
  if (error) return { store: 'browser', list: readLocal(tenantId) }
  const list = ((data ?? []) as { id: string; name: string; setup: ReportSetup; shared: boolean; user_id: string; created_at: string }[])
    .map((r) => ({ id: r.id, name: r.name, setup: r.setup, shared: r.shared, mine: r.user_id === userId, createdAt: r.created_at }))
  return { store: 'database', list }
}

export async function saveSetup(store: SetupStore, tenantId: string, userId: string, name: string, setup: ReportSetup, shared: boolean): Promise<string> {
  if (store === 'browser') {
    const list = readLocal(tenantId).filter((s) => s.name.toLowerCase() !== name.toLowerCase())
    list.push({ id: `local-${Date.now()}`, name, setup, shared: false, mine: true, createdAt: new Date().toISOString() })
    writeLocal(tenantId, list)
    return ''
  }
  const { error } = await supabase.from('ops_report_setups').upsert({ tenant_id: tenantId, user_id: userId, name, setup, shared }, { onConflict: 'tenant_id,user_id,name' })
  return error ? 'The report setup could not be saved.' : ''
}

export async function deleteSetup(store: SetupStore, tenantId: string, id: string): Promise<string> {
  if (store === 'browser') { writeLocal(tenantId, readLocal(tenantId).filter((s) => s.id !== id)); return '' }
  const { error } = await supabase.from('ops_report_setups').delete().eq('id', id)
  return error ? 'The report setup could not be removed.' : ''
}
