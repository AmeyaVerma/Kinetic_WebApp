import { useDataStore } from './useDataStore'
import { loadSlice, markKnown, syncSlice, type SliceSpec } from './snapshotSync'
import { wholeEmployee } from '../lib/hr'
import type { Employee, LeaveRequest, MnrJob, PayrollRun } from '../lib/types'

/**
 * MNR repair jobs and HR records, stored in the database (migration 0136) and
 * kept in step with the store. Importing this file starts the write-through;
 * the pages call loadMnrJobs / loadHr when they open.
 */

type S = ReturnType<typeof useDataStore.getState>

const jobs: SliceSpec<MnrJob> = {
  table: 'mnr_jobs',
  items: (s) => (s as S).mnrJobs,
  id: (j) => j.id,
  toRow: (j) => ({ id: j.id, container_no: j.containerNo, stage: j.stage, data: j, updated_at: new Date().toISOString() }),
  fromRow: (r) => r.data as MnrJob,
}

const employees: SliceSpec<Employee> = {
  table: 'employees',
  items: (s) => (s as S).employees,
  id: (e) => e.id,
  // Salary never goes into this table; it has its own, readable only by HR and Admin.
  toRow: (e) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { salaryMonthlyInr, ...rest } = e
    return { id: e.id, code: e.code, name: e.name, email: e.email, status: e.status, data: rest, updated_at: new Date().toISOString() }
  },
  fromRow: (r) => wholeEmployee(r.data as Partial<Employee>),
  same: (a, b) => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { salaryMonthlyInr: _a, ...ra } = a
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { salaryMonthlyInr: _b, ...rb } = b
    return JSON.stringify(ra) === JSON.stringify(rb)
  },
}

interface Pay { id: string; salaryMonthlyInr: number }
const pay: SliceSpec<Pay> = {
  table: 'employee_pay',
  items: (s) => (s as S).employees.map((e) => ({ id: e.id, salaryMonthlyInr: e.salaryMonthlyInr })),
  id: (p) => p.id,
  toRow: (p) => ({ employee_id: p.id, salary_monthly_inr: p.salaryMonthlyInr, updated_at: new Date().toISOString() }),
  fromRow: (r) => ({ id: r.employee_id as string, salaryMonthlyInr: Number(r.salary_monthly_inr ?? 0) }),
  same: (a, b) => a.salaryMonthlyInr === b.salaryMonthlyInr,
}

const leave: SliceSpec<LeaveRequest> = {
  table: 'leave_requests',
  items: (s) => (s as S).leaveRequests,
  id: (l) => l.id,
  toRow: (l) => ({ id: l.id, employee_id: l.employeeId, status: l.status, data: l, updated_at: new Date().toISOString() }),
  fromRow: (r) => r.data as LeaveRequest,
}

const payroll: SliceSpec<PayrollRun> = {
  table: 'payroll_runs',
  items: (s) => (s as S).payrollRuns,
  id: (p) => p.id,
  toRow: (p) => ({ id: p.id, month: p.month, status: p.status, data: p, updated_at: new Date().toISOString() }),
  fromRow: (r) => r.data as PayrollRun,
}

let loadedJobs = false
let loadedHr = false

useDataStore.subscribe((state, prev) => {
  // Only after the first load, so an empty starting list is never mistaken for deletions
  // and nothing is written before the person has read what is already stored.
  if (loadedJobs && state.mnrJobs !== prev.mnrJobs) syncSlice(jobs, state.mnrJobs)
  if (loadedHr) {
    if (state.employees !== prev.employees) {
      syncSlice(employees, state.employees)
      syncSlice(pay, pay.items(state as never))
    }
    if (state.leaveRequests !== prev.leaveRequests) syncSlice(leave, state.leaveRequests)
    if (state.payrollRuns !== prev.payrollRuns) syncSlice(payroll, state.payrollRuns)
  }
})

export async function loadMnrJobs() {
  const rows = await loadSlice(jobs)
  if (rows) {
    useDataStore.setState({ mnrJobs: rows })
    loadedJobs = true
  }
}

export async function loadHr() {
  const [emps, pays, leaves, runs] = await Promise.all([loadSlice(employees), loadSlice(pay), loadSlice(leave), loadSlice(payroll)])
  if (!emps) return
  const salary = new Map((pays ?? []).map((p) => [p.id, p.salaryMonthlyInr]))
  const merged = emps.map((e) => ({ ...e, salaryMonthlyInr: salary.get(e.id) ?? 0 }))
  markKnown(employees, merged)
  markKnown(pay, merged.map((e) => ({ id: e.id, salaryMonthlyInr: e.salaryMonthlyInr })))
  useDataStore.setState({ employees: merged, leaveRequests: leaves ?? [], payrollRuns: runs ?? [] })
  loadedHr = true
}
