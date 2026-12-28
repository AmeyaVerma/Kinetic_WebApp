import { supabase } from './supabaseClient'

/** Deletes one saved row. '' when it is gone, else why not; a row the database quietly kept (no right to delete it) is said too, never shown as deleted. */
export async function removeRow(table: string, id: string): Promise<string> {
  const { error, count } = await supabase.from(table).delete({ count: 'exact' }).eq('id', id)
  return error ? error.message : count === 0 ? 'nothing was deleted. You may not have access to delete it, or it is already gone.' : ''
}
