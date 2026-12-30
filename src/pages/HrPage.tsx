import { useBackState } from '../lib/backState'
import { useMemo, useState } from 'react'
import { Users, CalendarOff, ClipboardCheck, FileWarning, GraduationCap, Plus } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { StatKpi } from '../components/ui/StatKpi'
import { CsvButton } from '../components/ui/CsvButton'
import { Tabs } from '../components/ui/Tabs'
import { Modal } from '../components/ui/Modal'
import { Field, Select, TextInput } from '../components/ui/Field'
import { EmployeeDetail } from '../components/hr/EmployeeDetail'
import { useDataStore } from '../store/useDataStore'
import { balanceFor, daysBetween, worksHere, SICK_CERT_THRESHOLD_DAYS } from '../lib/hr'
import { HolidaysTab } from '../components/hr/HolidaysTab'
import { Badge } from '../components/ui/Badge'
import type { LeaveType } from '../lib/types'
import { EMPLOYEE_TONE as EMP_TONE, LEAVE_TONE } from '../lib/statusTone'
import * as kpi from '../lib/kpi'
import { useOptionList } from '../lib/optionLists'
import { useInTab } from '../components/ui/inTab'
import { useUrlParam } from '../lib/useUrlState'
import { useFeature } from '../lib/features'
import { useCompanyKind } from '../lib/company'
import { RksEmployees } from '../components/admin/RksEmployees'
import { SalaryRunsTab } from '../components/admin/RksPeopleSalary'
import { AttendanceTab, AgreementsPanel } from '../components/admin/RksHr'
import { useCurrentUser } from '../store/useAuthStore'
import { rowKeys } from '../lib/tabArrows'

/** A4 (26 Dec): Kinetic's HR is the RKS one (People, Attendance, Salary, Agreements) with its own Leave and Holidays; Admins only, and the database refuses the rest. */
const SALARY_TABS = [{ key: 'people', label: 'People' }, { key: 'attendance', label: 'Attendance' }, { key: 'salary', label: 'Salary' }, { key: 'agreements', label: 'Agreements' }]

export function HrPage() {
  const inTab = useInTab() // shown as a tab of a merged Kinetic page: the title is above the tabs
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const kinetic = useCompanyKind() === 'kinetic', admin = useCurrentUser()?.role === 'admin'
  const like = useFeature('salary') && kinetic && admin
  const [tab, setTab] = useUrlParam(useInTab() ? 'sub' : 'tab', like ? 'people' : 'employees', like ? (v) => v === 'leave' || v === 'holidays' || SALARY_TABS.some((t) => t.key === v) : undefined)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [leaveModal, setLeaveModal] = useState(false)
  const { employees, leaveRequests, payrollRuns, cancelLeave } = useDataStore()

  // Every card is a function in src/lib/kpi.ts that returns the rows; the tables below render the same rows.
  const [showExited, setShowExited] = useBackState('hr-page.showExited', false)
  const kpis = useMemo(
    () => ({
      headcount: kpi.headcount(employees).length,
      onLeaveToday: kpi.onLeaveToday(leaveRequests).length,
      pendingLeave: kpi.pendingLeave(leaveRequests).length,
      docsExpiring: kpi.docsExpiring(employees).length,
      probation: kpi.onProbation(employees).length,
    }),
    [employees, leaveRequests],
  )
  const listed = showExited ? employees : kpi.headcount(employees)

  const selected = employees.find((e) => e.id === selectedId) ?? null

  const employeeRows = listed.map((e) => ({
    Code: e.code,
    Name: e.name,
    Designation: e.designation,
    Department: e.department,
    'Date of Joining': e.dateOfJoining,
    'Reports To': employees.find((m) => m.id === e.reportingTo)?.name ?? '',
    'CL Left': balanceFor(e, 'Casual'),
    'SL Left': balanceFor(e, 'Sick'),
    'EL Left': balanceFor(e, 'Earned'),
    Status: e.status,
  }))

  const leaveRows = leaveRequests.map((r) => ({
    Employee: r.employeeName,
    Type: r.type,
    From: r.from,
    To: r.to,
    Days: r.days,
    'LOP Days': r.lopDays,
    Reason: r.reason,
    Status: r.status,
  }))

  const payrollRows = payrollRuns.map((p) => ({
    Month: p.month,
    Employees: p.employees,
    'Gross (INR)': p.grossInr,
    'LOP Deductions (INR)': p.lopDeductionsInr,
    Status: p.status,
  }))

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {!inTab && <h1 className="text-2xl font-bold">HR</h1>}
          <p className="mt-1 text-sm text-muted">
            {like ? 'Everyone who works for the company, with or without an ERP login: profile, KYC, agreements, attendance, leave and salary. Admins only.'
              : 'Employee register, Indian leave engine (CL 12 · SL 12 · EL 15 + carry-forward), manager approvals via the shared queue, clearance-gated exits, and the payroll register (full payroll: Phase 2).'}
          </p>
        </div>
        {(!like || tab === 'leave') && <Button onClick={() => setLeaveModal(true)}>
          <Plus size={15} /> Apply for leave
        </Button>}
      </div>

      {/* KPI row */}
      {!like && <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <StatKpi label="Headcount" value={kpis.headcount} icon={<Users size={17} />} tint="#ECFDF5" color="#10B981" />
        <StatKpi label="On leave today" value={kpis.onLeaveToday} icon={<CalendarOff size={17} />} tint="#EFF6FF" color="#3B82F6" />
        <StatKpi label="Pending approvals" value={kpis.pendingLeave} icon={<ClipboardCheck size={17} />} tint="#FFF7ED" color="#F97316" />
        <StatKpi label="Docs expiring <60d" value={kpis.docsExpiring} icon={<FileWarning size={17} />} tint="#FEE2E2" color="#DC2626" />
        <StatKpi label="On probation" value={kpis.probation} icon={<GraduationCap size={17} />} tint="#F5F3FF" color="#8B5CF6" />
      </div>}

      <Tabs
        tabs={like ? [...SALARY_TABS, { key: 'leave', label: 'Leave requests', badge: kpis.pendingLeave || undefined }, { key: 'holidays', label: 'Holiday calendar' }] : [
          { key: 'employees', label: 'Employees', badge: kpis.headcount },
          { key: 'leave', label: 'Leave requests', badge: kpis.pendingLeave },
          { key: 'holidays', label: 'Holiday calendar' },
          { key: 'payroll', label: 'Payroll', badge: undefined },
        ]}
        active={tab}
        onChange={setTab}
      />

      {like && tab === 'people' && <RksEmployees hr />}
      {like && tab === 'attendance' && <AttendanceTab />}
      {like && tab === 'salary' && <SalaryRunsTab />}
      {like && tab === 'agreements' && <AgreementsPanel />}

      {tab === 'employees' && (
        <div className="space-y-5">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-end border-b border-line px-4 py-2.5">
              <label className="mr-auto flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={showExited} onChange={(ev) => setShowExited(ev.target.checked)} /> Show people who have left</label>
              <CsvButton filename="hr-employees" label="Download employees (CSV)" rows={employeeRows} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                    <th className="px-5 py-3 font-medium">Code</th>
                    <th className="px-3 py-3 font-medium">Employee</th>
                    <th className="px-3 py-3 font-medium">Department</th>
                    <th className="px-3 py-3 font-medium">Joined</th>
                    <th className="px-3 py-3 font-medium">Reports to</th>
                    <th className="px-3 py-3 font-medium">Leave left (CL/SL/EL)</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((e) => (
                    <tr
                      key={e.id}
                      onClick={() => setSelectedId(e.id === selectedId ? null : e.id)} {...rowKeys(() => setSelectedId(e.id === selectedId ? null : e.id))}
                      className={`cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60 ${
                        selectedId === e.id ? 'bg-primary/5' : ''
                      }`}
                    >
                      <td className="px-5 py-3 font-mono text-xs font-medium text-link">{e.code}</td>
                      <td className="px-3 py-3">
                        <p className="text-[13px] font-medium text-heading">{e.name}</p>
                        <p className="text-[11px] text-muted">{e.designation}</p>
                      </td>
                      <td className="px-3 py-3 text-xs text-body">{e.department}</td>
                      <td className="px-3 py-3 font-mono text-xs text-body">{e.dateOfJoining}</td>
                      <td className="px-3 py-3 text-xs text-body">
                        {employees.find((m) => m.id === e.reportingTo)?.name ?? '—'}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-body">
                        {balanceFor(e, 'Casual')} / {balanceFor(e, 'Sick')} / {balanceFor(e, 'Earned')}
                      </td>
                      <td className="px-5 py-3">
                        <Badge tone={EMP_TONE[e.status]} label={e.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          {selected && <EmployeeDetail employee={selected} />}
        </div>
      )}

      {tab === 'leave' && (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-end border-b border-line px-4 py-2.5">
            <CsvButton filename="hr-leave-requests" label="Download leave requests (CSV)" rows={leaveRows} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">Employee</th>
                  <th className="px-3 py-3 font-medium">Type</th>
                  <th className="px-3 py-3 font-medium">Dates</th>
                  <th className="px-3 py-3 font-medium">Days</th>
                  <th className="px-3 py-3 font-medium">Reason</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody>
                {leaveRequests.map((r) => (
                  <tr key={r.id} className="border-b border-line last:border-0">
                    <td className="px-5 py-3 text-[13px] font-medium text-heading">{r.employeeName}</td>
                    <td className="px-3 py-3 text-xs text-body">
                      {r.type}
                      {r.medicalCert && <span className="ml-1.5 rounded-badge bg-ins px-1.5 py-0.5 text-[10px] font-semibold text-in">cert</span>}
                      {r.lopDays > 0 && <span className="ml-1.5 rounded-badge bg-ers px-1.5 py-0.5 text-[10px] font-semibold text-er">{r.lopDays}d LOP</span>}
                    </td>
                    <td className="px-3 py-3 font-mono text-xs text-body">{r.from} → {r.to}</td>
                    <td className="px-3 py-3 font-mono text-xs text-body">{r.days}</td>
                    <td className="px-3 py-3 text-xs text-body">{r.reason}</td>
                    <td className="px-3 py-3"><Badge tone={LEAVE_TONE[r.status]} label={r.status} /></td>
                    <td className="px-5 py-3 text-right">
                      {r.status === 'Pending' && (
                        <Button size="sm" variant="ghost" onClick={() => cancelLeave(r.id)}>Cancel</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-5 py-3 text-xs text-muted">
            {like ? 'Pending requests are decided in Approvals. Approving takes the days off the balance. The salary run counts absent days from the Attendance calendar: mark unpaid days there.'
              : 'Pending requests are decided in the shared Approvals queue — approving deducts the balance; shortfalls convert to Loss of Pay and flow to the payroll deduction.'}
          </p>
        </Card>
      )}

      {tab === 'holidays' && <HolidaysTab />}

      {tab === 'payroll' && (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-end border-b border-line px-4 py-2.5">
            <CsvButton filename="hr-payroll" label="Download payroll (CSV)" rows={payrollRows} />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">Month</th>
                  <th className="px-3 py-3 font-medium">Employees</th>
                  <th className="px-3 py-3 font-medium">Gross (INR)</th>
                  <th className="px-3 py-3 font-medium">LOP deductions</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {payrollRuns.map((p) => (
                  <tr key={p.id} className="border-b border-line last:border-0">
                    <td className="px-5 py-3 font-mono text-xs font-medium text-heading">{p.month}</td>
                    <td className="px-3 py-3 font-mono text-xs text-body">{p.employees}</td>
                    <td className="px-3 py-3 font-mono text-xs text-body">₹{p.grossInr.toLocaleString('en-IN')}</td>
                    <td className="px-3 py-3 font-mono text-xs text-body">
                      {p.lopDeductionsInr > 0 ? `−₹${p.lopDeductionsInr.toLocaleString('en-IN')}` : '—'}
                    </td>
                    <td className="px-5 py-3"><Badge tone={p.status === 'Paid' ? 'done' : 'attention'} label={p.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-5 py-3 text-xs text-muted">
            Payroll register (read-only). Full payroll processing — salary structures, statutory deductions
            (PF/ESI/PT/TDS), payslips — lands in Phase 2 per the product reference; approved-LOP days already
            feed this register.
          </p>
        </Card>
      )}

      <LeaveModal open={leaveModal} onClose={() => setLeaveModal(false)} onDone={() => { setLeaveModal(false); setTab('leave') }} />
    </div>
  )
}

/* ── Apply-for-leave modal ───────────────────────────────────── */

function LeaveModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { employees, requestLeave } = useDataStore()
  const [employeeId, setEmployeeId] = useState('')
  const leaveTypes = useOptionList('leave_types')
  const [type, setType] = useState<LeaveType>('Casual')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [medicalCert, setMedicalCert] = useState(false)

  const emp = employees.find((e) => e.id === employeeId)
  const days = from && to ? daysBetween(from, to) : 0
  const bal = emp ? balanceFor(emp, type) : Infinity
  const shortfall = Math.max(0, days - bal)
  const needsCert = type === 'Sick' && days > SICK_CERT_THRESHOLD_DAYS
  const valid = emp && days > 0 && reason && (!needsCert || medicalCert)

  const reset = () => { setEmployeeId(''); setFrom(''); setTo(''); setReason(''); setMedicalCert(false); setType('Casual') }

  return (
    <Modal
      open={open}
      onClose={() => { reset(); onClose() }}
      title="Apply for leave"
      subtitle="Routes to manager approval in the shared queue"
      footer={
        <Button
          disabled={!valid}
          className="disabled:opacity-50"
          onClick={() => {
            requestLeave({ employeeId, type, from, to, reason, medicalCert })
            reset()
            onDone()
          }}
        >
          Submit request
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Employee">
          <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">Select…</option>
            {employees.filter(worksHere).map((e) => (
              <option key={e.id} value={e.id}>{e.name}{e.department ? ` — ${e.department}` : ''}</option>
            ))}
          </Select>
        </Field>
        <Field label="Leave type">
          <Select value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
            {leaveTypes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        <Field label="From">
          <TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To">
          <TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Reason">
          <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Short reason" />
        </Field>
        {needsCert && (
          <label className="flex items-end gap-2 pb-2.5 text-xs text-heading">
            <input type="checkbox" checked={medicalCert} onChange={(e) => setMedicalCert(e.target.checked)} className="h-4 w-4 accent-acc" />
            Medical certificate attached (required for sick leave beyond {SICK_CERT_THRESHOLD_DAYS} days)
          </label>
        )}
      </div>
      {emp && days > 0 && (
        <div className="mt-4 rounded-btn border border-line bg-surface-2/60 p-3 text-xs text-body">
          {days} day(s) requested
          {type !== 'Loss of Pay' && <> · balance {bal} day(s)</>}
          {shortfall > 0 && (
            <span className="ml-2 rounded-badge bg-ers px-2 py-0.5 text-[10px] font-semibold text-er">
              {shortfall}d beyond balance — will convert to Loss of Pay on approval
            </span>
          )}
        </div>
      )}
    </Modal>
  )
}
