import { useCompanyKind } from './company'
import { useFeature } from './features'
import { openInTab } from './openFile'
import { supabase } from './supabaseClient'

/** The staff side of the agent portal (docs/KINETIC_PORTAL_RULES.md, SQL 3840 to 3850). RKS counts every switch as on, so the company is asked too. */
export function useAgentPortalOn(): boolean { const on = useFeature('agent_portal'); return useCompanyKind() === 'kinetic' && on }

export const AGENT_BUCKET = 'ff-doc-files'
export interface AgentFile { path: string; name: string; type?: string; size?: number }

/** A file an agent sent, in a new tab. Returns what went wrong, or null. */
export async function openAgentFile(path: string): Promise<string | null> {
  const ok = await openInTab(async () => (await supabase.storage.from(AGENT_BUCKET).createSignedUrl(path, 120)).data?.signedUrl).catch(() => false)
  return ok ? null : 'The file could not be opened just now. Try again.'
}
export async function putAgentFile(path: string, file: Blob): Promise<string | null> {
  const { error } = await supabase.storage.from(AGENT_BUCKET).upload(path, file, { contentType: file.type || 'application/pdf', upsert: false })
  return error ? `The file could not be saved: ${error.message}` : null
}

/** The EIR and the photos on a gate move an agent reported. */
export function moveFiles(payload: Record<string, unknown> | null | undefined): { eir: AgentFile | null; photos: AgentFile[] } {
  const f = (payload ?? {}) as { eir?: unknown; photos?: unknown }
  const one = (v: unknown): AgentFile | null => (v && typeof v === 'object' && typeof (v as AgentFile).path === 'string' ? { ...(v as AgentFile), name: String((v as AgentFile).name ?? 'File') } : null)
  return { eir: one(f.eir), photos: (Array.isArray(f.photos) ? f.photos : []).map(one).filter((x): x is AgentFile => !!x) }
}
