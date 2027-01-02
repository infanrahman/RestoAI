import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useReportExport } from '../../hooks/useReportExport';
import {
  cashierPerformanceService,
  type CashierPerformanceReportData,
} from '../../services/reports/cashierPerformanceService';
import { buildCashierPerformanceReport, resolvePeriod } from '../../services/reports/definitions';
import ExportMenu from '../../components/Reports/ExportMenu';
import type { ExportFormat } from '../../services/reports/types';
import {
  Users,
  ShieldAlert,
  ShieldCheck,
  DollarSign,
  AlertTriangle,
  RotateCcw,
  Percent,
  Calendar,
  Search,
  RefreshCw,
  Info,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import StatsCard from '../../components/Reports/StatsCard';

type DatePreset = 'today' | 'week' | 'month' | 'year' | 'custom';

export const CashierPerformance: React.FC = () => {
  const { t } = useTranslation();
  const { formatCurrency } = useSettings();
  const { activeBranchId, activeBranch } = useAuth();
  const { exportReport, busy: exportBusy } = useReportExport();

  const [preset, setPreset] = useState<DatePreset>('month');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const [expandedCashierId, setExpandedCashierId] = useState<string | null>(null);

  const [data, setData] = useState<CashierPerformanceReportData | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const period = resolvePeriod(preset, startDate, endDate);
      const res = await cashierPerformanceService.getPerformanceReport(
        period.from,
        period.to,
        activeBranchId,
        !!activeBranch?.isMaster
      );
      setData(res);
    } catch (err) {
      console.error('Failed to load cashier performance report:', err);
    } finally {
      setLoading(false);
    }
  }, [preset, startDate, endDate, activeBranchId, activeBranch?.isMaster]);

  useEffect(() => {
    const timer = setTimeout(() => { void loadData(); }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  const handleExport = async (format: ExportFormat) => {
    if (!data) return;
    const doc = buildCashierPerformanceReport(data, t);
    await exportReport(doc, format);
  };

  const filteredCashiers = (data?.cashiers || []).filter(c => {
    const q = search.toLowerCase();
    return (
      c.user.name?.toLowerCase().includes(q) ||
      c.user.username.toLowerCase().includes(q) ||
      c.riskScore.toLowerCase().includes(q)
    );
  });

  const highRiskCount = (data?.cashiers || []).filter(c => c.riskScore === 'High').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 bg-white dark:bg-slate-800 p-5 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Users className="text-indigo-600 dark:text-indigo-400" size={24} />
            <h2 className="text-xl font-bold text-slate-800 dark:text-white">
              {t('reports.cashier_performance', 'Cashier Performance & Fraud Prevention')}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t(
              'reports.cashier_performance_desc',
              'Audit sales volume, discounts, voided receipts, refunds, and cashier risk scores',
            )}
          </p>
        </div>

        <ExportMenu onExport={handleExport} busy={exportBusy} />
      </div>

      {/* Date Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-800 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1 flex items-center gap-1">
            <Calendar size={14} /> Period:
          </span>
          {(['today', 'week', 'month', 'year'] as DatePreset[]).map(p => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setPreset(p);
                setStartDate('');
                setEndDate('');
              }}
              className={`px-3 py-1 text-xs rounded-md font-medium capitalize transition-colors ${
                preset === p && !startDate
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
              }`}
            >
              {p === 'today' ? 'Today' : p === 'week' ? 'This Week' : p === 'month' ? 'This Month' : 'This Year'}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2 text-slate-400" size={14} />
            <input
              type="text"
              placeholder="Search cashier..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="pl-8 pr-3 py-1 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-md text-slate-700 dark:text-slate-200"
            />
          </div>

          <input
            type="date"
            value={startDate}
            onChange={e => {
              setStartDate(e.target.value);
              setPreset('custom');
            }}
            className="px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-md text-slate-700 dark:text-slate-200"
          />
          <span className="text-xs text-slate-400">to</span>
          <input
            type="date"
            value={endDate}
            onChange={e => {
              setEndDate(e.target.value);
              setPreset('custom');
            }}
            className="px-2.5 py-1 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-md text-slate-700 dark:text-slate-200"
          />
          <button
            type="button"
            onClick={loadData}
            title="Refresh calculations"
            className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-white rounded-md hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {loading ? (
        <div className="p-12 text-center text-slate-400 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
          <RefreshCw className="animate-spin inline-block mb-3" size={28} />
          <p className="text-sm">Analyzing cashier transactions & audit records...</p>
        </div>
      ) : data ? (
        <div className="space-y-6">
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <StatsCard
              title={t('reports.team_sales', 'Total Team Sales')}
              value={formatCurrency(data.totalTeamSales)}
              icon={DollarSign}
              color="green"
            />
            <StatsCard
              title={t('reports.total_discounts', 'Discounts Given')}
              value={formatCurrency(data.totalTeamDiscounts)}
              icon={Percent}
              color="purple"
            />
            <StatsCard
              title={t('reports.total_refunds', 'Refunds & Returns')}
              value={formatCurrency(data.totalTeamRefunds)}
              icon={RotateCcw}
              color="blue"
            />
            <StatsCard
              title={t('reports.total_voids', 'Voided Receipts')}
              value={formatCurrency(data.totalTeamVoids)}
              icon={AlertTriangle}
              color="red"
            />
            <StatsCard
              title={t('reports.fraud_alerts', 'High Risk Alerts')}
              value={highRiskCount.toString()}
              icon={highRiskCount > 0 ? ShieldAlert : ShieldCheck}
              color={highRiskCount > 0 ? "red" : "green"}
              trend={highRiskCount > 0 ? 'Requires attention' : 'All cashiers normal'}
            />
          </div>

          {/* Cashiers Table */}
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-slate-800 dark:text-white text-base">
                  Cashier Breakdown & Risk Analysis
                </h3>
                <p className="text-xs text-slate-500">
                  Calculated against team averages for discounts, void frequency, and cash drawer variances
                </p>
              </div>
              <span className="text-xs text-slate-500 font-mono">
                {filteredCashiers.length} cashiers found
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-100/70 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 text-xs uppercase font-semibold">
                  <tr>
                    <th className="px-4 py-3">Cashier</th>
                    <th className="px-4 py-3 text-center">Shifts</th>
                    <th className="px-4 py-3 text-center">Orders</th>
                    <th className="px-4 py-3 text-right">Total Sales</th>
                    <th className="px-4 py-3 text-right">Avg Ticket</th>
                    <th className="px-4 py-3 text-right">Discounts</th>
                    <th className="px-4 py-3 text-right">Voids</th>
                    <th className="px-4 py-3 text-right">Refunds</th>
                    <th className="px-4 py-3 text-right">Drawer Variance</th>
                    <th className="px-4 py-3 text-center">Risk Score</th>
                    <th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-xs">
                  {filteredCashiers.map(c => {
                    const isExpanded = expandedCashierId === c.user.id;
                    return (
                      <React.Fragment key={c.user.id}>
                        <tr className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                          <td className="px-4 py-3">
                            <span className="font-bold text-slate-800 dark:text-white block font-sans">
                              {c.user.name || c.user.username}
                            </span>
                            <span className="text-[11px] text-slate-400 capitalize">
                              Role: {c.user.role || 'cashier'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center font-mono">{c.shiftsCount}</td>
                          <td className="px-4 py-3 text-center font-mono font-semibold">{c.totalInvoices}</td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                            {formatCurrency(c.totalSales)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-slate-600 dark:text-slate-300">
                            {formatCurrency(c.averageTicket)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-amber-700 dark:text-amber-400">
                            {formatCurrency(c.totalDiscounts)}
                            <span className="text-[10px] text-slate-400 block">
                              ({c.discountRate.toFixed(1)}%)
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-rose-600 dark:text-rose-400">
                            {c.voidCount} voids
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-blue-700 dark:text-blue-400">
                            {formatCurrency(c.returnTotalAmount)}
                            <span className="text-[10px] text-slate-400 block">
                              ({c.returnRate.toFixed(1)}%)
                            </span>
                          </td>
                          <td className={`px-4 py-3 text-right font-mono font-bold ${
                            c.totalCashDiscrepancy < 0
                              ? 'text-rose-600'
                              : c.totalCashDiscrepancy > 0
                              ? 'text-emerald-600'
                              : 'text-slate-500'
                          }`}>
                            {c.totalCashDiscrepancy > 0 ? '+' : ''}
                            {formatCurrency(c.totalCashDiscrepancy)}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                              c.riskScore === 'Low'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : c.riskScore === 'Medium'
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                            }`}>
                              {c.riskScore}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {c.riskReasons.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setExpandedCashierId(isExpanded ? null : c.user.id)}
                                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                              >
                                {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                              </button>
                            )}
                          </td>
                        </tr>

                        {/* Expanded details */}
                        {isExpanded && c.riskReasons.length > 0 && (
                          <tr className="bg-amber-50/50 dark:bg-amber-950/20">
                            <td colSpan={11} className="px-6 py-3 text-xs">
                              <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300 font-sans">
                                <Info size={16} className="mt-0.5 shrink-0" />
                                <div>
                                  <span className="font-bold block mb-1">
                                    Risk Factors Flagged for {c.user.name || c.user.username}:
                                  </span>
                                  <ul className="list-disc pl-4 space-y-1">
                                    {c.riskReasons.map((reason, i) => (
                                      <li key={i}>{reason}</li>
                                    ))}
                                  </ul>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Incidents Log */}
          {data.incidents.length > 0 && (
            <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-rose-50/50 dark:bg-rose-950/20 flex justify-between items-center">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="text-rose-600" size={18} />
                  <h3 className="font-bold text-rose-900 dark:text-rose-300 text-base">
                    High-Risk Incident & Audit Log
                  </h3>
                </div>
                <span className="text-xs text-rose-700 dark:text-rose-300 font-semibold">
                  {data.incidents.length} suspicious events flagged
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-100/70 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 text-xs uppercase font-semibold">
                    <tr>
                      <th className="px-4 py-3">Date & Time</th>
                      <th className="px-4 py-3">Cashier</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Ref No.</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3">Flag Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700 text-xs">
                    {data.incidents.map(inc => (
                      <tr key={inc.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                        <td className="px-4 py-3 font-mono text-slate-500">
                          {new Date(inc.date).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-800 dark:text-white">
                          {inc.cashierName}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded font-semibold capitalize ${
                            inc.type === 'void'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                              : inc.type === 'cash_shortage'
                              ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          }`}>
                            {inc.type.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono font-medium text-slate-600 dark:text-slate-400">
                          {inc.referenceNumber}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-rose-600">
                          {formatCurrency(inc.amount)}
                        </td>
                        <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                          {inc.notes || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};

export default CashierPerformance;
