import type { Employee, LeaveType } from './types'

/* ── Indian leave model defaults ─────────────────────────────────
   Casual 12/yr (no carry) · Sick 12/yr (no carry, medical cert
   beyond 2 days) · Earned/Privilege 15/yr, carry-forward cap 30. */

export const LEAVE_DEFAULTS = { casual: 12, sick: 12, earned: 15 }
export const EARNED_CARRY_CAP = 30
export const SICK_CERT_THRESHOLD_DAYS = 2

/** A record made on the People list holds only what was typed there (name, role, phone). The leave balances, papers and the rest start at their usual values. */
export function wholeEmployee(e: Partial<Employee>): Employee {
  const start = (entitled: number) => ({ entitled, used: 0, carriedForward: 0 })
  return {
    id: '', code: '', name: '', designation: '', department: '', email: '', phone: '', dateOfJoining: '', probationEndsAt: null, reportingTo: null, platformRole: 'staff', status: 'Active', noticeEndsAt: null,
    createdAt: '', ...e, salaryMonthlyInr: 0,
    exitClearance: { handover: false, assetsReturned: false, financeSettled: false, ...e.exitClearance },
    leave: { casual: start(LEAVE_DEFAULTS.casual), sick: start(LEAVE_DEFAULTS.sick), earned: start(LEAVE_DEFAULTS.earned), ...e.leave },
    documents: Array.isArray(e.documents) ? e.documents : [],
  } as Employee
}
/** Works here today: not exited, and not marked as left on the People list. */
export const worksHere = (e: { status: string }): boolean => e.status !== 'Exited' && e.status !== 'Inactive'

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

