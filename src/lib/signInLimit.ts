import { supabase } from './supabaseClient'
import { NO_LIMIT, readLimit, type SignInLimit } from './signInLimitRules'

let last: SignInLimit = NO_LIMIT
export const forgetLimit = () => { last = NO_LIMIT }

/** Asks the server how long this sign-in still lasts (SQL 2680). Null when it could not be asked. */
export async function checkSignInLimit(): Promise<SignInLimit | null> {
  try {
    const { data, error } = await supabase.rpc('sign_in_end')
    if (error) return null
    last = readLimit(data, Date.now())
    return last
  } catch { return null }
}

/** Each sign-in has its own 15 or 30 days, so Log out ends this device's sign-in only (Log out everywhere ends them all). Customers and agents:
    as before, Log out ends every one of theirs. */
export const logoutScope = (): 'local' | 'global' => (last.days !== null ? 'local' : 'global')
