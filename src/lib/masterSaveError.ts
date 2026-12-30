import { failureText } from './saveFeedbackCore'
import { supabase } from './supabaseClient'

type Failed = { message: string; code?: string } | null
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Why a new master entry was not saved, in plain words. A code that is taken names the entry that has it. */
export async function masterSaveError(err: Failed, otherwise: string, look?: { table: string; code: string }): Promise<string> {
  if (!err) return otherwise
  if (/jwt expired/i.test(err.message)) return upper(failureText(401, err))
  const code = look?.code.trim() ?? ''
  if (code && look && (err.code === '23505' || /duplicate key/i.test(err.message))) {
    const { data } = await supabase.from(look.table).select('name, code').ilike('code', code.replace(/[\\%_]/g, '\\$&')).limit(1)
    const there = (data as { name: string | null; code: string }[] | null)?.[0]
    if (there) return `${there.code} is already in the list: ${there.name || 'without a name'}. Open that one, or type another code.`
  }
  return upper(failureText(400, err))
}
