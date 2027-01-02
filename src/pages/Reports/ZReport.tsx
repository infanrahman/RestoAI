import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useReportExport } from '../../hooks/useReportExport';
import { zReportService, type ZReportData } from '../../services/reports/zReportService';
import { buildZReport } from '../../services/reports/definitions';
import ExportMenu from '../../components/Reports/ExportMenu';
import type { ExportFormat } from '../../services/reports/types';
import type { Shift } from '../../services/db';
import {
  FileText,
  Clock,
  User,
  DollarSign,
  AlertCircle,
  CheckCircle2,
  ArrowUpRight,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import StatsCard from '../../components/Reports/StatsCard';

export const ZReport: React.FC = () => {
  const { t } = useTranslation();
  const { formatCurrency } = useSettings();
  const { activeBranchId, activeBranch } = useAuth();
  const { exportReport, busy: exportBusy } = useReportExport();

  const [shifts, setShifts] = useState<Shift[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState<string>('');
  const [zData, setZData] = useState<ZReportData | null>(null);
  const [loading, setLoading] = useState(true);

  // Load shifts list (branch-aware)
  useEffect(() => {
    let cancelled = false;
    const fetchShifts = async () => {
      try {
        const list = await zReportService.getShiftsList(40, activeBranchId, !!activeBranch?.isMaster);
        if (cancelled) return;
        setShifts(list);
        if (list.length > 0) {
          setSelectedShiftId(list[0].id);
        } else {
          setSelectedShiftId('');
          setZData(null);
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load shifts:', err);
      }
    };
    fetchShifts();
    return () => { cancelled = true; };
  }, [activeBranchId, activeBranch?.isMaster]);

  // Load Z-Report for selected shift
  useEffect(() => {
    if (!selectedShiftId) return;
    let cancelled = false;
    const fetchReport = async () => {
      setLoading(true);
      try {
        const data = await zReportService.generateZReport(selectedShiftId, activeBranchId, !!activeBranch?.isMaster);
        if (!cancelled) setZData(data);
      } catch (err) {
        console.error('Failed to load Z report data:', err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchReport();
    return () => { cancelled = true; };
  }, [selectedShiftId, activeBranchId, activeBranch?.isMaster]);

  const handleExport = async (format: ExportFormat) => {
    if (!zData) return;
    const doc = buildZReport(zData, t);
    await exportReport(doc, format);
  };

  return (
    <div className="space-y-6">
      {/* Top Controls Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 bg-white dark:bg-slate-800 p-5 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="text-blue-600 dark:text-blue-400" size={24} />
            <h2 className="text-xl font-bold text-slate-800 dark:text-white">
              {zData?.isLive
                ? t('reports.x_report_title', 'X-Reading (Live Shift Audit)')
                : t('reports.z_report_title', 'Z-Report (End of Shift / Day)')}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t(
              'reports.z_report_desc',
              'Shift closure reconciliation, counted cash vs expected cash by payment method, and drawer audit',
            )}
          </p>
        </div>

        {/* Shift Selector & Export */}
        <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
          <div className="flex items-center gap-2 flex-1 lg:flex-initial">
            <label className="text-xs font-semibold text-slate-500 whitespace-nowrap">
              Select Shift:
            </label>
            <select
              value={selectedShiftId}
              onChange={e => setSelectedShiftId(e.target.value)}
              className="px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-800 dark:text-slate-200 font-medium focus:ring-2 focus:ring-blue-500"
            >
              {shifts.map(s => {
                const isCurrent = s.status === 'open';
                const dateStr = new Date(s.openTime).toLocaleDateString();
                const timeStr = new Date(s.openTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                return (
                  <option key={s.id} value={s.id}>
                    {isCurrent ? '🟢 [LIVE] ' : '🔒 '}
                    Shift #{(s as any).shiftNumber || s.id.slice(0, 6)} ({s.username}) - {dateStr} {timeStr}
                  </option>
                );
              })}
            </select>
          </div>

          <ExportMenu onExport={handleExport} busy={exportBusy} />
        </div>
      </div>

      {loading ? (
        <div className="p-12 text-center text-slate-400 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
          <RefreshCw className="animate-spin inline-block mb-3" size={28} />
          <p className="text-sm">Compiling shift audit & drawer reconciliation...</p>
        </div>
      ) : zData ? (
        <div className="space-y-6">
          {/* Shift Metadata Banner */}
          <div className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-4 ${
            zData.isLive
              ? 'bg-amber-50 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/40 text-amber-900 dark:text-amber-200'
              : 'bg-slate-50 dark:bg-slate-700/30 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
          }`}>
            <div className="flex flex-wrap items-center gap-6 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="font-bold uppercase tracking-wider text-[11px] text-slate-500">Status:</span>
                <span className={`px-2 py-0.5 rounded font-bold ${
                  zData.isLive
                    ? 'bg-amber-500 text-white animate-pulse'
                    : 'bg-emerald-600 text-white'
                }`}>
                  {zData.isLive ? 'OPEN (X-Reading)' : 'CLOSED (Z-Report Final)'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <User size={14} className="text-slate-400" />
                <span className="text-slate-500">Cashier:</span>
                <span className="font-bold">{zData.shift.username || 'Cashier'}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Clock size={14} className="text-slate-400" />
                <span className="text-slate-500">Opened:</span>
                <span className="font-medium">{new Date(zData.shift.openTime).toLocaleString()}</span>
              </div>
              {zData.shift.closeTime && (
                <div className="flex items-center gap-1.5">
                  <Clock size={14} className="text-slate-400" />
                  <span className="text-slate-500">Closed:</span>
                  <span className="font-medium">{new Date(zData.shift.closeTime).toLocaleString()}</span>
                </div>
              )}
            </div>

            <div className="text-xs font-semibold text-slate-500">
              Duration: {zData.durationHours.toFixed(1)} hours
            </div>
          </div>

          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatsCard
              title={t('reports.net_sales', 'Net Shift Sales')}
              value={formatCurrency(zData.netSales)}
              icon={DollarSign}
              color="green"
              trend={`Gross: ${formatCurrency(zData.grossSales)}`}
            />
            <StatsCard
              title={t('reports.total_invoices', 'Orders & Invoices')}
              value={zData.invoiceCount.toString()}
              icon={FileText}
              color="blue"
              trend={`Returns: ${zData.returnCount}`}
            />
            <StatsCard
              title={t('reports.vat_collected', 'VAT Output Tax')}
              value={formatCurrency(zData.totalVat)}
              icon={Wallet}
              color="purple"
            />
            <StatsCard
              title={t('reports.drawer_variance', 'Drawer Variance')}
              value={formatCurrency(zData.cashReconciliation.variance)}
              icon={
                zData.cashReconciliation.status === 'exact'
                  ? CheckCircle2
                  : zData.cashReconciliation.status === 'over'
                  ? ArrowUpRight
                  : AlertCircle
              }
              color={
                zData.cashReconciliation.status === 'exact'
                  ? 'green'
                  : zData.cashReconciliation.status === 'over'
                  ? 'blue'
                  : 'red'
              }
              trend={
                zData.cashReconciliation.status === 'exact'
                  ? 'Drawer Balanced (Exact)'
                  : zData.cashReconciliation.status === 'over'
                  ? 'Cash Over (+)'
                  : 'Cash Short (-)'
              }
            />
          </div>

          {/* Drawer Reconciliation Card */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex justify-between items-center">
                <h3 className="font-bold text-slate-800 dark:text-white text-base">
                  Physical Cash Drawer Reconciliation
                </h3>
                <span className={`px-2.5 py-0.5 text-xs font-bold rounded-full ${
                  zData.cashReconciliation.status === 'exact'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                    : zData.cashReconciliation.status === 'over'
                    ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300'
                    : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                }`}>
                  {zData.cashReconciliation.status.toUpperCase()}
                </span>
              </div>

              <div className="p-6 font-mono text-sm divide-y divide-slate-100 dark:divide-slate-700/60">
                <div className="space-y-2 pb-4 text-slate-600 dark:text-slate-300">
                  <div className="flex justify-between">
                    <span className="font-sans">Opening Cash Float:</span>
                    <span>{formatCurrency(zData.cashReconciliation.openingFloat)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span className="font-sans">(+) Cash Sales Collected:</span>
                    <span>+{formatCurrency(zData.cashReconciliation.cashSales)}</span>
                  </div>
                  {zData.cashReconciliation.cashIn > 0 && (
                    <div className="flex justify-between text-blue-700 dark:text-blue-400">
                      <span className="font-sans">(+) Cash Additions (Paid In):</span>
                      <span>+{formatCurrency(zData.cashReconciliation.cashIn)}</span>
                    </div>
                  )}
                  {zData.cashReconciliation.cashOut > 0 && (
                    <div className="flex justify-between text-rose-700 dark:text-rose-400">
                      <span className="font-sans">(-) Cash Drops & Expenses (Paid Out):</span>
                      <span>-{formatCurrency(zData.cashReconciliation.cashOut)}</span>
                    </div>
                  )}
                </div>

                <div className="py-4 space-y-2 font-bold text-slate-900 dark:text-white">
                  <div className="flex justify-between text-base">
                    <span className="font-sans">Expected Cash in Drawer:</span>
                    <span>{formatCurrency(zData.cashReconciliation.expectedCash)}</span>
                  </div>
                  <div className="flex justify-between text-base">
                    <span className="font-sans">Actual Counted Cash:</span>
                    <span>{formatCurrency(zData.cashReconciliation.actualCash)}</span>
                  </div>
                </div>

                <div className="pt-4">
                  <div className={`p-4 rounded-lg flex justify-between items-center ${
                    zData.cashReconciliation.status === 'exact'
                      ? 'bg-emerald-50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                      : zData.cashReconciliation.status === 'over'
                      ? 'bg-blue-50 dark:bg-blue-950/20 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                      : 'bg-rose-50 dark:bg-rose-950/20 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                  }`}>
                    <div>
                      <span className="font-sans font-bold text-sm block">
                        DRAWER OVER / SHORT VARIANCE
                      </span>
                      <span className="text-xs font-sans opacity-80">
                        {zData.cashReconciliation.status === 'exact'
                          ? 'Zero variance. Perfect drawer reconciliation.'
                          : zData.cashReconciliation.status === 'over'
                          ? 'Drawer has surplus physical cash.'
                          : 'Drawer is short. Cashier discrepancy noted.'}
                      </span>
                    </div>
                    <span className="text-xl font-black">
                      {zData.cashReconciliation.variance > 0 ? '+' : ''}
                      {formatCurrency(zData.cashReconciliation.variance)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Payment Method Breakdown */}
            <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50">
                <h3 className="font-bold text-slate-800 dark:text-white text-base">
                  Payment Methods
                </h3>
              </div>
              <div className="p-4 divide-y divide-slate-100 dark:divide-slate-700">
                {zData.payments.map(p => (
                  <div key={p.mode} className="py-3 flex justify-between items-center text-sm">
                    <div>
                      <span className="font-semibold text-slate-800 dark:text-white capitalize block">
                        {p.mode}
                      </span>
                      <span className="text-xs text-slate-400 font-mono">
                        {p.count} transactions
                      </span>
                    </div>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {formatCurrency(p.amount)}
                    </span>
                  </div>
                ))}
                <div className="pt-3 flex justify-between items-center text-sm font-bold text-slate-900 dark:text-white">
                  <span>Total Payments</span>
                  <span className="font-mono text-emerald-600 dark:text-emerald-400">
                    {formatCurrency(zData.payments.reduce((s, p) => s + p.amount, 0))}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Cash Entries Movement Log (if any) */}
          {zData.cashEntries.length > 0 && (
            <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50">
                <h3 className="font-bold text-slate-800 dark:text-white text-base">
                  Drawer Paid-In & Paid-Out Movements
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-100/70 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 text-xs uppercase font-semibold">
                    <tr>
                      <th className="px-4 py-3">Time</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Reason / Description</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-xs">
                    {zData.cashEntries.map(c => (
                      <tr key={c.id}>
                        <td className="px-4 py-3 font-mono text-slate-500">
                          {new Date(c.date).toLocaleTimeString()}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded font-semibold ${
                            c.type === 'in'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                          }`}>
                            {c.type === 'in' ? 'Cash In (Deposit)' : 'Cash Out (Expense/Drop)'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{c.description || '-'}</td>
                        <td className={`px-4 py-3 text-right font-mono font-bold ${
                          c.type === 'in' ? 'text-emerald-600' : 'text-rose-600'
                        }`}>
                          {c.type === 'in' ? '+' : '-'}
                          {formatCurrency(c.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="p-12 text-center text-slate-400 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
          No shifts found. Start a POS shift to generate Z-Reports.
        </div>
      )}
    </div>
  );
};

export default ZReport;
