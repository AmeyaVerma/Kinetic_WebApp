import { supabase } from './supabaseClient'

/** A customer of the open company by id, for a form opened with it filled in; null when it is not one this person may read. */
export async function partyPick(id: string): Promise<{ id: string; name: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const { data } = await supabase.from('parties').select('id, name').eq('id', id).maybeSingle()
  return data ? { id: data.id as string, name: data.name as string } : null
}
