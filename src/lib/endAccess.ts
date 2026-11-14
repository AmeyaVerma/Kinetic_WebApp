import { supabase } from './supabaseClient'

/** An employee who has exited loses their login and every open session (H11). Returns how many logins were switched off. */
export async function endAccessFor(email: string, employeeId: string): Promise<number> {
  // The database only switches off the login of an employee recorded as exited, so
  // that record is written first (the store's own write-through is slightly later).
  const { error: statusErr } = await supabase.from('employees').update({ status: 'Exited' }).eq('id', employeeId)
  if (statusErr) {
    console.error('could not record the exit', statusErr.message)
    return 0
  }
  const { data, error } = await supabase.rpc('end_employee_access', { p_email: email })
  if (error) {
    console.error('end_employee_access failed', error.message)
    return 0
  }
  return (data as number) ?? 0
}
