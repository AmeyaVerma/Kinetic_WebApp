import type { Employee, LeaveType } from './types'

/* ── Indian leave model defaults ─────────────────────────────────
   Casual 12/yr (no carry) · Sick 12/yr (no carry, medical cert
   beyond 2 days) · Earned/Privilege 15/yr, carry-forward cap 30. */

export const LEAVE_DEFAULTS = { casual: 12, sick: 12, earned: 15 }
export const EARNED_CARRY_CAP = 30
export const SICK_CERT_THRESHOLD_DAYS = 2

export function balanceFor(e: Employee, type: LeaveType): number {
  if (type !== 'Casual' && type !== 'Sick' && type !== 'Earned') return Infinity // Loss of Pay and any type added in Settings carry no balance
  const b = type === 'Casual' ? e.leave.casual : type === 'Sick' ? e.leave.sick : e.leave.earned
  return b.entitled + b.carriedForward - b.used
}

export function daysBetween(from: string, to: string): number {
  const ms = new Date(to).getTime() - new Date(from).getTime()
  return ms < 0 ? 0 : Math.floor(ms / 86400000) + 1
}

export const EMPLOYEE_LIFECYCLE: Employee['status'][] = [
  'Onboarding',
  'Probation',
  'Active',
  'On Notice',
  'Exited',
]

