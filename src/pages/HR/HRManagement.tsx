import React, { useState, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  createRecordMetadata,
  updateRecordMetadata,
  softDeleteMetadata,
  type Employee,
  type PayrollRecord,
} from '../../services/db';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNotification } from '../../contexts/NotificationContext';
import { printEmployeePayslip } from '../../services/erpPrintService';
import {
  Users,
  Clock,
  Banknote,
  Plus,
  Sparkles,
  CheckCircle2,
  UserCheck,
  LogOut,
  FileText,
  Trash2,
  X,
  Printer,
} from 'lucide-react';
import clsx from 'clsx';

type HrTab = 'employees' | 'attendance' | 'payroll';

const HRManagement: React.FC = () => {
  const { formatCurrency } = useSettings();
  const { activeBranchId } = useAuth();
  const { addToast } = useNotification();

  const [activeTab, setActiveTab] = useState<HrTab>('employees');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);

  const employees = useLiveQuery(
    () =>
      db.employees
        .orderBy('empCode')
        .filter(e => !e.deletedAt && (!activeBranchId || e.branchId === activeBranchId))
        .toArray(),
    [activeBranchId]
  ) || [];

  const attendanceList = useLiveQuery(
    () =>
      db.attendance
        .filter(a => !a.deletedAt && (!activeBranchId || a.branchId === activeBranchId))
        .toArray(),
    [activeBranchId]
  ) || [];

  const payrollsQuery = useLiveQuery(
    () =>
      db.payrolls
        .where('monthStr')
        .equals(selectedMonth)
        .filter(p => !p.deletedAt && (!activeBranchId || p.branchId === activeBranchId))
        .toArray(),
    [activeBranchId, selectedMonth]
  );
  const payrolls = useMemo(() => payrollsQuery || [], [payrollsQuery]);

  const invoices = useLiveQuery(
    () => db.invoices.filter(i => !i.deletedAt && (!activeBranchId || i.branchId === activeBranchId)).toArray(),
    [activeBranchId]
  ) || [];

  // Employee Form Modal State
  const [isEmpModalOpen, setIsEmpModalOpen] = useState(false);
  const [empName, setEmpName] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empRole, setEmpRole] = useState<Employee['role']>('waiter');
  const [empDept, setEmpDept] = useState<Employee['department']>('cafe');
  const [baseSalary, setBaseSalary] = useState(3500);
  const [housingAllowance, setHousingAllowance] = useState(500);
  const [transportAllowance, setTransportAllowance] = useState(300);
  const [commissionRate, setCommissionRate] = useState(2);

  const handleSeedDefaultStaff = async () => {
    const sampleStaff: Employee[] = [
      {
        ...createRecordMetadata(),
        empCode: 'EMP-01',
        name: 'Ahmed Al-Harbi',
        phone: '0501122334',
        role: 'manager',
        department: 'management',
        baseSalary: 6500,
        housingAllowance: 1200,
        transportAllowance: 500,
        commissionRatePercent: 0,
        joinDate: new Date(),
        status: 'active',
      },
      {
        ...createRecordMetadata(),
        empCode: 'EMP-02',
        name: 'Marco Rossi (Head Barista)',
        phone: '0552233445',
        role: 'barista',
        department: 'cafe',
        baseSalary: 4200,
        housingAllowance: 800,
        transportAllowance: 400,
        commissionRatePercent: 1.5,
        joinDate: new Date(),
        status: 'active',
      },
      {
        ...createRecordMetadata(),
        empCode: 'EMP-03',
        name: 'Salman Khan (Senior Captain)',
        phone: '0563344556',
        role: 'waiter',
        department: 'cafe',
        baseSalary: 3200,
        housingAllowance: 600,
        transportAllowance: 300,
        commissionRatePercent: 2.5,
        joinDate: new Date(),
        status: 'active',
      },
      {
        ...createRecordMetadata(),
        empCode: 'EMP-04',
        name: 'Nadia Mansour (Front Desk PMS)',
        phone: '0544455667',
        role: 'receptionist',
        department: 'hotel_front_desk',
        baseSalary: 4500,
        housingAllowance: 900,
        transportAllowance: 400,
        commissionRatePercent: 1.0,
        joinDate: new Date(),
        status: 'active',
      },
      {
        ...createRecordMetadata(),
        empCode: 'EMP-05',
        name: 'Ramesh Thapa (Housekeeping Lead)',
        phone: '0535566778',
        role: 'housekeeping',
        department: 'housekeeping',
        baseSalary: 2800,
        housingAllowance: 500,
        transportAllowance: 300,
        commissionRatePercent: 0,
        joinDate: new Date(),
        status: 'active',
      },
    ];

    await db.employees.bulkPut(sampleStaff);
    addToast('Seeded 5 Hotel & Cafe Staff Profiles!', 'success');
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empName.trim()) return;
    const count = await db.employees.count();
    const empCode = `EMP-${String(count + 1).padStart(2, '0')}`;

    await db.employees.add({
      ...createRecordMetadata(),
      empCode,
      name: empName.trim(),
      phone: empPhone.trim(),
      role: empRole,
      department: empDept,
      baseSalary: Number(baseSalary) || 0,
      housingAllowance: Number(housingAllowance) || 0,
      transportAllowance: Number(transportAllowance) || 0,
      commissionRatePercent: Number(commissionRate) || 0,
      joinDate: new Date(),
      status: 'active',
    });

    setEmpName('');
    setEmpPhone('');
    setIsEmpModalOpen(false);
    addToast(`Added Employee ${empCode} (${empName})`, 'success');
  };

  const handleClockIn = async (emp: Employee) => {
    const existing = attendanceList.find(a => a.employeeId === emp.id && a.dateStr === todayStr);
    if (existing) {
      addToast(`${emp.name} is already clocked in today.`, 'info');
      return;
    }

    await db.attendance.add({
      ...createRecordMetadata(),
      employeeId: emp.id,
      employeeName: emp.name,
      dateStr: todayStr,
      checkInTime: new Date(),
      status: 'present',
      regularHours: 8,
      overtimeHours: 0,
      shiftName: 'Regular Shift',
    });
    addToast(`Clocked in ${emp.name} for ${todayStr}`, 'success');
  };

  const handleClockOut = async (emp: Employee) => {
    const existing = attendanceList.find(a => a.employeeId === emp.id && a.dateStr === todayStr);
    if (!existing) return;

    const nowTime = new Date().getTime();
    const checkInMs = existing.checkInTime ? new Date(existing.checkInTime).getTime() : nowTime;
    const workedHrs = Math.max(1, Number(((nowTime - checkInMs) / 3600000).toFixed(2)));
    const regHrs = Math.min(8, workedHrs);
    const otHrs = Math.max(0, Number((workedHrs - 8).toFixed(2)));

    await db.attendance.update(existing.id, {
      checkOutTime: new Date(),
      regularHours: regHrs,
      overtimeHours: otHrs,
      ...updateRecordMetadata(),
    });
    addToast(`Clocked out ${emp.name} (${workedHrs}h worked)`, 'success');
  };

  // Monthly Payroll Run Generator
  const handleRunMonthlyPayroll = async () => {
    if (employees.length === 0) {
      addToast('Add or seed employees first before running payroll.', 'warning');
      return;
    }

    // Calculate total sales in selectedMonth for commission distribution
    const monthSalesTotal = invoices
      .filter(inv => {
        if (inv.type !== 'invoice') return false;
        const d = new Date(inv.createdAt);
        const mStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        return mStr === selectedMonth;
      })
      .reduce((sum, inv) => sum + (inv.grandTotal || 0), 0);

    const existingForMonth = new Map(payrolls.map(p => [p.employeeId, p]));
    const toUpsert: PayrollRecord[] = [];

    for (const emp of employees) {
      if (emp.status !== 'active') continue;
      const existing = existingForMonth.get(emp.id);
      if (existing && existing.paymentStatus === 'paid') continue;

      const empAtt = attendanceList.filter(
        a => a.employeeId === emp.id && a.dateStr.startsWith(selectedMonth)
      );
      const daysWorked = empAtt.length > 0 ? empAtt.length : 26; // Default 26 standard working days if full month
      const totalOtHours = empAtt.reduce((s, a) => s + (a.overtimeHours || 0), 0);
      const hourlyRate = emp.baseSalary / 240; // 30 days * 8h
      const overtimePay = Number((totalOtHours * hourlyRate * 1.5).toFixed(2));
      const allowances = Number(((emp.housingAllowance || 0) + (emp.transportAllowance || 0)).toFixed(2));
      const salesCommission =
        emp.commissionRatePercent > 0
          ? Number(((monthSalesTotal * (emp.commissionRatePercent / 100)) / Math.max(1, employees.filter(e => e.commissionRatePercent > 0).length)).toFixed(2))
          : 0;
      const netPay = Number((emp.baseSalary + allowances + overtimePay + salesCommission).toFixed(2));

      toUpsert.push({
        ...(existing ? existing : createRecordMetadata()),
        payrollNumber: existing?.payrollNumber || `PAY-${selectedMonth}-${emp.empCode}`,
        monthStr: selectedMonth,
        employeeId: emp.id,
        employeeName: emp.name,
        empCode: emp.empCode,
        department: emp.department,
        daysWorked,
        baseSalary: emp.baseSalary,
        allowances,
        overtimePay,
        salesCommission,
        bonuses: 0,
        deductions: 0,
        salaryAdvanceDeducted: 0,
        netPay,
        paymentStatus: 'approved',
        createdAt: existing?.createdAt || new Date(),
        updatedAt: new Date(),
      });
    }

    if (toUpsert.length > 0) {
      await db.payrolls.bulkPut(toUpsert);
      addToast(`Generated & calculated ${toUpsert.length} payroll slip(s) for ${selectedMonth}!`, 'success');
    } else {
      addToast('All active employee payrolls for this month are already paid.', 'info');
    }
  };

  const handleDisburseSalary = async (pay: PayrollRecord) => {
    if (pay.paymentStatus === 'paid') return;

    await db.transaction('rw', [db.payrolls, db.expenses], async () => {
      await db.payrolls.update(pay.id, {
        paymentStatus: 'paid',
        paymentMode: 'bank_transfer',
        paidAt: new Date(),
        ...updateRecordMetadata(),
      });

      // Automatically record in Operating Expenses for P&L and Accounting
      await db.expenses.add({
        ...createRecordMetadata(),
        description: `Payroll Disbursement (${pay.monthStr}): ${pay.employeeName} (${pay.empCode})`,
        amount: pay.netPay,
        category: 'Salaries & Payroll',
        costCenter: pay.department === 'cafe' ? 'cafe' : pay.department === 'hotel_front_desk' || pay.department === 'housekeeping' ? 'hotel' : 'general',
        date: new Date(),
        notes: `Base: ${pay.baseSalary}, Allowances: ${pay.allowances}, Commission: ${pay.salesCommission}`,
      });
    });

    addToast(`Disbursed ${formatCurrency(pay.netPay)} to ${pay.employeeName} & posted to Ledger!`, 'success');
  };

  const totalMonthlyPayroll = useMemo(
    () => payrolls.reduce((sum, p) => sum + (p.netPay || 0), 0),
    [payrolls]
  );

  return (
    <div className="space-y-6 pb-10 max-w-[1600px] mx-auto">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-blue-600/10 border border-blue-500/20 flex items-center justify-center text-blue-600 dark:text-blue-400">
            <Users size={26} />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              HR, Staff Attendance, Commissions & Payroll
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Manage Hotel & Cafe Employees, Daily Shift Clock-In/Out, POS Sales Commissions & Automated Monthly Payroll
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {employees.length === 0 && (
            <button
              type="button"
              onClick={handleSeedDefaultStaff}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-md"
            >
              <Sparkles size={15} /> Seed 5 Hotel & Cafe Staff
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsEmpModalOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Plus size={15} /> Add Employee
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 p-3 rounded-2xl border border-slate-200 dark:border-slate-700">
        <div className="flex items-center gap-1.5 flex-wrap">
          {[
            { id: 'employees', label: `Staff Directory (${employees.length})`, icon: Users },
            { id: 'attendance', label: `Daily Attendance (${todayStr})`, icon: Clock },
            { id: 'payroll', label: `Monthly Payroll & Commissions (${payrolls.length})`, icon: Banknote },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as HrTab)}
              className={clsx(
                'px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all',
                activeTab === tab.id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
              )}
            >
              <tab.icon size={15} />
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'payroll' && (
          <div className="flex items-center gap-2">
            <input
              type="month"
              value={selectedMonth}
              onChange={e => setSelectedMonth(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold dark:text-white"
            />
            <button
              type="button"
              onClick={handleRunMonthlyPayroll}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Sparkles size={14} /> Calculate Payroll Run
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: STAFF DIRECTORY */}
      {activeTab === 'employees' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="p-3.5">Code</th>
                  <th className="p-3.5">Employee Name</th>
                  <th className="p-3.5">Role</th>
                  <th className="p-3.5">Department</th>
                  <th className="p-3.5 text-right">Base Salary</th>
                  <th className="p-3.5 text-right">Allowances</th>
                  <th className="p-3.5 text-right">Commission %</th>
                  <th className="p-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                {employees.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-10 text-center text-slate-400">
                      No employees added yet. Click "Seed 5 Hotel & Cafe Staff" above to initialize.
                    </td>
                  </tr>
                ) : (
                  employees.map(emp => (
                    <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                      <td className="p-3.5 font-mono font-bold text-blue-600 dark:text-blue-400">
                        {emp.empCode}
                      </td>
                      <td className="p-3.5 font-bold text-slate-900 dark:text-white">
                        {emp.name}
                        <span className="block text-[10px] text-slate-400 font-normal">{emp.phone}</span>
                      </td>
                      <td className="p-3.5 uppercase font-bold text-[10px]">{emp.role}</td>
                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-[10px] font-bold uppercase">
                          {emp.department.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold">
                        {formatCurrency(emp.baseSalary)}
                      </td>
                      <td className="p-3.5 text-right font-mono text-slate-500">
                        {formatCurrency((emp.housingAllowance || 0) + (emp.transportAllowance || 0))}
                      </td>
                      <td className="p-3.5 text-right font-mono text-emerald-600 font-bold">
                        {emp.commissionRatePercent}%
                      </td>
                      <td className="p-3.5 text-right">
                        <button
                          type="button"
                          onClick={async () => {
                            await db.employees.update(emp.id, softDeleteMetadata());
                            addToast('Removed employee', 'info');
                          }}
                          className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: ATTENDANCE */}
      {activeTab === 'attendance' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {employees.map(emp => {
            const todayRecord = attendanceList.find(
              a => a.employeeId === emp.id && a.dateStr === todayStr
            );

            return (
              <div
                key={emp.id}
                className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-4 shadow-sm"
              >
                <div>
                  <span className="text-[10px] font-bold uppercase text-blue-600 dark:text-blue-400">
                    {emp.empCode} • {emp.role.toUpperCase()}
                  </span>
                  <h4 className="text-base font-extrabold text-slate-900 dark:text-white mt-0.5">
                    {emp.name}
                  </h4>
                  {todayRecord ? (
                    <p className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold mt-1">
                      In: {todayRecord.checkInTime ? new Date(todayRecord.checkInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-'}
                      {todayRecord.checkOutTime &&
                        ` • Out: ${new Date(todayRecord.checkOutTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-400 mt-1">Not clocked in today</p>
                  )}
                </div>

                <div>
                  {!todayRecord ? (
                    <button
                      type="button"
                      onClick={() => handleClockIn(emp)}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <UserCheck size={14} /> Clock In
                    </button>
                  ) : !todayRecord.checkOutTime ? (
                    <button
                      type="button"
                      onClick={() => handleClockOut(emp)}
                      className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <LogOut size={14} /> Clock Out
                    </button>
                  ) : (
                    <span className="px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 text-xs font-bold flex items-center gap-1">
                      <CheckCircle2 size={14} /> Completed
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 3: PAYROLL */}
      {activeTab === 'payroll' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex items-center justify-between">
            <div>
              <span className="text-xs font-bold text-slate-500">
                Payroll Period: <strong className="text-slate-900 dark:text-white">{selectedMonth}</strong>
              </span>
            </div>
            <div className="text-right">
              <span className="text-[10px] font-bold uppercase text-slate-400 block">
                Total Monthly Payroll Liability
              </span>
              <span className="font-mono text-xl font-black text-blue-600 dark:text-blue-400">
                {formatCurrency(totalMonthlyPayroll)}
              </span>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-500 uppercase text-[10px]">
                  <tr>
                    <th className="p-3.5">Slip #</th>
                    <th className="p-3.5">Employee</th>
                    <th className="p-3.5 text-right">Base Salary</th>
                    <th className="p-3.5 text-right">Allowances</th>
                    <th className="p-3.5 text-right">Overtime</th>
                    <th className="p-3.5 text-right">Sales Commission</th>
                    <th className="p-3.5 text-right">Net Pay</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
                  {payrolls.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-10 text-center text-slate-400">
                        Click "Calculate Payroll Run" above to generate payslips and compute waiter sales commissions for {selectedMonth}.
                      </td>
                    </tr>
                  ) : (
                    payrolls.map(pay => (
                      <tr key={pay.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                        <td className="p-3.5 font-mono font-bold text-slate-500">{pay.payrollNumber}</td>
                        <td className="p-3.5 font-bold text-slate-900 dark:text-white">
                          {pay.employeeName} ({pay.empCode})
                        </td>
                        <td className="p-3.5 text-right font-mono">{formatCurrency(pay.baseSalary)}</td>
                        <td className="p-3.5 text-right font-mono">{formatCurrency(pay.allowances)}</td>
                        <td className="p-3.5 text-right font-mono text-amber-600">
                          {formatCurrency(pay.overtimePay)}
                        </td>
                        <td className="p-3.5 text-right font-mono text-emerald-600 font-bold">
                          +{formatCurrency(pay.salesCommission)}
                        </td>
                        <td className="p-3.5 text-right font-mono font-black text-sm text-slate-900 dark:text-white">
                          {formatCurrency(pay.netPay)}
                        </td>
                        <td className="p-3.5">
                          <span
                            className={clsx(
                              'px-2 py-0.5 rounded-full text-[10px] font-bold uppercase',
                              pay.paymentStatus === 'paid'
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                            )}
                          >
                            {pay.paymentStatus}
                          </span>
                        </td>
                        <td className="p-3.5 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => printEmployeePayslip(pay, formatCurrency)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1"
                              title="Print Official A4 Payslip"
                            >
                              <Printer size={13} /> Payslip
                            </button>
                            {pay.paymentStatus !== 'paid' ? (
                              <button
                                type="button"
                                onClick={() => handleDisburseSalary(pay)}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs"
                              >
                                Disburse & Post
                              </button>
                            ) : (
                              <span className="text-[11px] font-semibold text-emerald-600 flex items-center gap-1">
                                <FileText size={13} /> Paid
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ADD EMPLOYEE MODAL */}
      {isEmpModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAddEmployee}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-slate-900 dark:text-white">Add Staff Member</h3>
              <button
                type="button"
                onClick={() => setIsEmpModalOpen(false)}
                className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Full Name *</label>
                <input
                  type="text"
                  value={empName}
                  onChange={e => setEmpName(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Mobile Phone</label>
                <input
                  type="text"
                  value={empPhone}
                  onChange={e => setEmpPhone(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Role</label>
                <select
                  value={empRole}
                  onChange={e => setEmpRole(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="waiter">Waiter / Captain</option>
                  <option value="barista">Barista</option>
                  <option value="chef">Kitchen Chef</option>
                  <option value="receptionist">Hotel Receptionist</option>
                  <option value="housekeeping">Housekeeping</option>
                  <option value="cashier">POS Cashier</option>
                  <option value="manager">Manager</option>
                  <option value="accountant">Accountant</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Department</label>
                <select
                  value={empDept}
                  onChange={e => setEmpDept(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold dark:text-white"
                >
                  <option value="cafe">Cafe & Restaurant</option>
                  <option value="kitchen">Kitchen & Bar</option>
                  <option value="hotel_front_desk">Hotel Front Desk</option>
                  <option value="housekeeping">Housekeeping</option>
                  <option value="management">Management</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Base Salary</label>
                <input
                  type="number"
                  value={baseSalary}
                  onChange={e => setBaseSalary(Number(e.target.value))}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Housing Allowance</label>
                <input
                  type="number"
                  value={housingAllowance}
                  onChange={e => setHousingAllowance(Number(e.target.value))}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Transport Allowance</label>
                <input
                  type="number"
                  value={transportAllowance}
                  onChange={e => setTransportAllowance(Number(e.target.value))}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold uppercase text-slate-500 mb-1">
                  Sales Commission Share (%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={commissionRate}
                  onChange={e => setCommissionRate(Number(e.target.value))}
                  className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono font-bold dark:text-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsEmpModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-6 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold"
              >
                Save Employee
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default HRManagement;
