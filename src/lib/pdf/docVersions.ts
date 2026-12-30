import { logExport } from '../exportLog'
import { supabase } from '../supabaseClient'

/** Keeps one generated PDF: the file in the private bucket, and a row with the frozen values it was printed from. */
export async function storeDocVersion(v: { bookingId: string; docType: string; group: string; version: number; snapshot: unknown; fileName: string; blob: Blob }): Promise<number> {
  const path = v.bookingId + '/' + v.docType + '/' + v.version + '_' + v.fileName
  const { error: upErr } = await supabase.storage
    .from('generated-documents')
    .upload(path, v.blob, { contentType: 'application/pdf', upsert: false })
  if (upErr) throw new Error(upErr.message)

  const { data: auth } = await supabase.auth.getUser()
  const { error: insErr } = await supabase.from('document_versions').insert({
    booking_id: v.bookingId,
    doc_type: v.docType,
    equipment_group: v.group,
    version: v.version,
    snapshot: v.snapshot as Record<string, unknown>,
    file_name: v.fileName,
    storage_path: path,
    generated_by: auth?.user?.id ?? null,
  })
  if (insErr) throw new Error(insErr.message)
  return v.version
}

export function downloadPdf(blob: Blob, fileName: string) {
  logExport('pdf', fileName)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000) // let go at once, the browser can save it under a random name
}

/** The POD agent as it prints in the BL's Overseas Agent box: name, then the
    first branch's address, in capitals. Read from the Agents master. */
export async function agentBoxText(agentId: string | null | undefined): Promise<string> {
  if (!agentId) return ''
  const { data } = await supabase
    .from('agents')
    .select('name, agent_branches(address_raw, city, country)')
    .eq('id', agentId)
    .maybeSingle()
  if (!data) return ''
  const a = data as unknown as {
    name: string
    agent_branches?: { address_raw: string | null; city: string | null; country: string | null }[]
  }
  const br = a.agent_branches?.[0]
  const addr = br?.address_raw || [br?.city, br?.country].filter(Boolean).join(', ')
  return [a.name, addr].filter(Boolean).join('\n').toUpperCase()
}
