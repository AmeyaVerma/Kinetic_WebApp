import type { Role } from './types'
import { supabase } from './supabaseClient'

/**
 * Roles for which two-factor authentication is mandatory.
 *
 * Siddharth confirmed this: these are the people who can release a bill of
 * lading, move money, or see payroll. The spec notes five of eight internal
 * users have it switched off today.
 */
export const MFA_REQUIRED_ROLES: Role[] = ['admin', 'staff', 'finance', 'hr']

export function roleRequiresMfa(role: Role | null | undefined): boolean {
  return !!role && MFA_REQUIRED_ROLES.includes(role)
}

/**
 * W1 (Wave 2): where this session stands on two-step sign-in, for the money pages and Users and Roles.
 *  - 'ok'     the code was entered this session (Supabase assurance level aal2)
 *  - 'verify' a two-step method is set up, but the code has not been entered this session
 *  - 'setup'  no two-step method is set up yet
 *  - 'error'  the check itself failed (treated as closed: the page stays shut)
 * Supabase keeps the assurance level in the session token, so "this session" ends when the person signs out.
 */
export type TwoStepState = 'ok' | 'verify' | 'setup' | 'error'

export async function twoStepState(): Promise<TwoStepState> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
  if (error || !data) return 'error'
  if (data.currentLevel === 'aal2') return 'ok'
  return data.nextLevel === 'aal2' ? 'verify' : 'setup'
}

/** W1: the money pages and Users and Roles ask an Admin for the two-step code before they open. */
export function roleNeedsTwoStepForMoney(role: Role | null | undefined): boolean {
  return role === 'admin'
}

/** W1: where an Admin sets up two-step sign-in. */
export const TWO_STEP_SETUP_PATH = '/settings?tab=security'
