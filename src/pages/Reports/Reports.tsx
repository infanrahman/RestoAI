import React, { useState } from 'react';
import { useReportData, type DateRange } from './useReportData';
import StatsCard from '../../components/Reports/StatsCard';
import SalesChart from '../../components/Reports/SalesChart';
import VatReport from './VatReport';
import BillProfitReport from './BillProfitReport';
import InventoryReport from './InventoryReport';
import DayBook from './DayBook';
import FinancialStatements from './FinancialStatements';
import ZReport from './ZReport';
import CashierPerformance from './CashierPerformance';
import OutdoorOrdersReport from './OutdoorOrdersReport';
import DailySummaryModal from './DailySummaryModal';
import {
  DollarSign,
  PieChart,
  Calendar,
  TrendingDown,
  FileText,
  LayoutDashboard,
  ShieldOff,
  TrendingUp,
  Package,
  ArrowRight,
  Scale,
  Clock,
  Users,
  Send,
  MapPin,
  Receipt,
  X,
  AlertTriangle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { format } from 'date-fns';
import { useReportExport } from '../../hooks/useReportExport';
import { buildOverviewReport, resolvePeriod } from '../../services/reports/definitions';
import ExportMenu from '../../components/Reports/ExportMenu';
import type { ExportFormat } from '../../services/reports/types';
import { useAuth } from '../../contexts/AuthContext';
import { useSettings } from '../../contexts/SettingsContext';
import clsx from 'clsx';

type ReportTabId =
  | 'overview'
  | 'daybook'
  | 'financials'
  | 'zreport'
  | 'cashier'
  | 'outdoor'
  | 'profit'
  | 'inventory'
  | 'vat';

const Reports: React.FC = () => {
  const { t } = useTranslation();
  const { settings, formatCurrency } = useSettings();
  const [activeTab, setActiveTab] = useState<ReportTabId>('overview');
  const [showDailyModal, setShowDailyModal] = useState(false);
  const [range, setRange] = useState<DateRange>('week');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const { hasPermission } = useAuth();
  const { exportReport, busy } = useReportExport();

  const overview = useReportData(range, startDate, endDate, activeTab === 'overview');
  const {
    grossSales,
    salesReturns,
    totalSales,
    outputVat,
    netSales,
    totalCOGS,
    totalExpenses,
    expensesByCategory,
    excludedInventoryPurchases,
    excludedInventoryPurchaseCount,
    netProfit,
    grossProfit,
    grossMarginPct,
    netMarginPct,
    salesByDate,
    currentStockValue,
    isHistoricalPeriod,
    salesCount,
    returnCount,
    unpaidInvoiceCount,
    unpaidAmount,
    hasMissingHistoricalCosts,
    missingCostLineCount,
    missingCostInvoiceCount,
    loading,
  } = overview;

  const getPeriodLabel = () => {
    if (startDate && endDate) {
      const p = resolvePeriod('custom', startDate, endDate);
      if (p.from && p.to) {
        return `${format(p.from, 'dd MMM yyyy')} to ${format(p.to, 'dd MMM yyyy')}`;
      }
    }
    return range.toUpperCase();
  };

  const handleExport = async (exportFormat: ExportFormat) => {
    const periodData = resolvePeriod(range, startDate, endDate, getPeriodLabel());
    const doc = buildOverviewReport(overview, periodData, t);
    await exportReport(doc, exportFormat);
  };

  if (!hasPermission('reports_view')) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-8 bg-slate-50 dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
        <ShieldOff size={48} className="text-slate-300 mb-4" />
        <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">
          {t('common.access_denied')}
        </h2>
        <p className="text-slate-500 dark:text-slate-400 mt-1">{t('reports.access_denied_msg')}</p>
      </div>
    );
  }

  const tabs: { id: ReportTabId; icon: React.ElementType; label: string }[] = [
    { id: 'overview', icon: LayoutDashboard, label: t('reports.overview') },
    { id: 'daybook', icon: Calendar, label: t('reports.day_book') },
    { id: 'financials', icon: Scale, label: t('reports.financial_statements', 'Financials') },
    { id: 'zreport', icon: Clock, label: t('reports.z_report', 'Z-Report') },
    { id: 'cashier', icon: Users, label: t('reports.cashier_performance', 'Cashier Audit') },
    { id: 'outdoor', icon: MapPin, label: t('reports.outdoor_orders', 'Outdoor Orders') },
    { id: 'profit', icon: TrendingUp, label: t('reports.bill_wise_profit') },
    { id: 'inventory', icon: Package, label: t('reports.inventory_report') },
    { id: 'vat', icon: FileText, label: t('reports.vat_report') },
  ];

  return (
    <div className="space-y-6 pb-8">
      {/* Compact, Clean Header Bar */}
      <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row justify-between md:items-center gap-4">
          <div className="flex items-center gap-3.5">
            <div className="p-2.5 bg-slate-900 dark:bg-blue-600 text-white rounded-xl shrink-0">
              <LayoutDashboard size={22} strokeWidth={2.2} />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                {t('reports.title')}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                {t('reports.insights_and_analytics')}
              </p>
            </div>
          </div>

          {activeTab === 'overview' && (
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => setShowDailyModal(true)}
                className="flex items-center gap-2 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm transition-colors"
              >
                <Send size={14} />
                <span>{t('reports.send_daily_summary', 'Daily Summary')}</span>
              </button>
              <ExportMenu onExport={handleExport} busy={busy} />
            </div>
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar border-t border-slate-100 dark:border-slate-700/60 pt-3.5">
          {tabs.map(({ id, icon: Icon, label }) => {
            const isActive = activeTab === id;
            return (
              <button
                type="button"
                key={id}
                onClick={() => setActiveTab(id)}
                className={clsx(
                  'flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors shrink-0',
                  isActive
                    ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white'
                )}
              >
                <Icon size={15} strokeWidth={2.2} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Overview Date Filters */}
        {activeTab === 'overview' && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200/70 dark:border-slate-700/70">
              {(['today', 'week', 'month', 'year'] as DateRange[]).map(r => (
                <button
                  type="button"
                  key={r}
                  onClick={() => {
                    setRange(r);
                    setStartDate('');
                    setEndDate('');
                  }}
                  className={clsx(
                    'px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors',
                    range === r && !startDate
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  )}
                >
                  {t(`reports.range_${r}`)}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-900 rounded-xl px-3 py-1.5 border border-slate-200/80 dark:border-slate-700/70">
              <Calendar size={15} className="text-slate-500 dark:text-slate-400 shrink-0" />
              <input
                type="date"
                value={startDate}
                onChange={e => {
                  setStartDate(e.target.value);
                  setRange('custom');
                }}
                aria-label="Start date"
                className="bg-transparent border-0 p-0 text-xs font-semibold focus:ring-0 text-slate-700 dark:text-slate-200 dark:[color-scheme:dark]"
              />
              <ArrowRight size={13} className="text-slate-400 shrink-0" />
              <input
                type="date"
                value={endDate}
                onChange={e => {
                  setEndDate(e.target.value);
                  setRange('custom');
                }}
                aria-label="End date"
                className="bg-transparent border-0 p-0 text-xs font-semibold focus:ring-0 text-slate-700 dark:text-slate-200 dark:[color-scheme:dark]"
              />
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                    setRange('week');
                  }}
                  title="Clear custom dates"
                  className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Active Tab Content */}
      <div key={activeTab}>
        {activeTab === 'overview' && (
          <div className="space-y-6">
            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-28 rounded-2xl bg-slate-100 dark:bg-slate-800 animate-pulse border border-slate-200/60 dark:border-slate-700/50"
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
                <StatsCard
                  title={t('reports.total_revenue')}
                  value={formatCurrency(totalSales)}
                  icon={DollarSign}
                  color="blue"
                  trend={`${salesCount} ${salesCount === 1 ? 'sale' : 'sales'}${returnCount ? ` · ${returnCount} ret` : ''}`}
                  trendLabel={unpaidInvoiceCount > 0 ? `${unpaidInvoiceCount} unpaid` : undefined}
                  trendType="neutral"
                />
                <StatsCard
                  title={t('reports.gross_profit')}
                  value={formatCurrency(grossProfit)}
                  icon={TrendingUp}
                  color="purple"
                  trend={`${grossMarginPct.toFixed(1)}% margin`}
                  trendType={grossProfit >= 0 ? 'up' : 'down'}
                />
                <StatsCard
                  title={t('reports.net_profit')}
                  value={formatCurrency(netProfit)}
                  icon={PieChart}
                  color={netProfit >= 0 ? 'green' : 'red'}
                  trend={`${netMarginPct.toFixed(1)}% margin`}
                  trendType={netProfit >= 0 ? 'up' : 'down'}
                />
                <StatsCard
                  title={t('reports.expenses')}
                  value={formatCurrency(totalExpenses)}
                  icon={TrendingDown}
                  color="red"
                  trend={expensesByCategory.length ? `${expensesByCategory.length} categories` : undefined}
                  trendType="neutral"
                />
                <StatsCard
                  title={t('reports.stock_value')}
                  value={formatCurrency(currentStockValue)}
                  icon={Package}
                  color="blue"
                  trend={isHistoricalPeriod ? 'Current (today)' : 'On-hand at cost'}
                  trendType="neutral"
                />
              </div>
            )}

            {/* Missing Historical Cost Audit Warning */}
            {!loading && hasMissingHistoricalCosts && (
              <div
                role="alert"
                className="flex items-start gap-3 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div>
                  <span className="font-bold">Missing Historical Cost Warning: </span>
                  {missingCostLineCount} sold line item{missingCostLineCount === 1 ? '' : 's'} across{' '}
                  {missingCostInvoiceCount} invoice{missingCostInvoiceCount === 1 ? '' : 's'} do not have a stored
                  historical purchase cost. Missing costs are not invented or replaced with today&apos;s item price, so
                  Gross Profit and Net Profit exclude those missing costs.
                </div>
              </div>
            )}

            {/* Sales Trend & Summary P&L Grid */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              {/* Sales Trend Chart Card */}
              <div className="xl:col-span-2 bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 rounded-xl">
                      <TrendingUp size={20} strokeWidth={2.2} />
                    </div>
                    <div>
                      <h3 className="font-bold text-base text-slate-900 dark:text-white">
                        {t('reports.sales_trend')}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {t('reports.historical_sales_performance')}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-200/70 dark:border-slate-700/70">
                    <Receipt size={14} className="text-blue-600 dark:text-blue-400" />
                    <span>{getPeriodLabel()}</span>
                  </div>
                </div>

                <div className="h-[340px]">
                  {loading ? (
                    <div className="h-full w-full rounded-xl bg-slate-100 dark:bg-slate-900/60 animate-pulse" />
                  ) : (
                    <SalesChart data={salesByDate} />
                  )}
                </div>
              </div>

              {/* Summary P&L Breakdown (matches PDF/Excel export 1:1) */}
              <div className="bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm flex flex-col justify-between">
                <div>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white">
                    Summary Profit &amp; Loss
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Matches exported PDF &amp; Excel breakdown
                  </p>

                  <div className="mt-5 space-y-2.5 text-sm">
                    <div className="flex justify-between items-center text-slate-700 dark:text-slate-300">
                      <span>Gross Sales (incl. VAT)</span>
                      <span className="font-semibold tabular-nums">{formatCurrency(grossSales)}</span>
                    </div>
                    <div className="flex justify-between items-center text-slate-500 dark:text-slate-400 text-xs">
                      <span className="pl-2">Less: Sales Returns (incl. VAT)</span>
                      <span className="font-medium tabular-nums">-{formatCurrency(salesReturns)}</span>
                    </div>
                    <div className="flex justify-between items-center text-slate-500 dark:text-slate-400 text-xs">
                      <span className="pl-2">Less: Output VAT Collected</span>
                      <span className="font-medium tabular-nums">-{formatCurrency(outputVat)}</span>
                    </div>
                    <div className="flex justify-between items-center pt-2 border-t border-slate-100 dark:border-slate-700/70 font-semibold text-slate-900 dark:text-white">
                      <span>Net Sales (excl. VAT)</span>
                      <span className="tabular-nums">{formatCurrency(netSales)}</span>
                    </div>
                    <div className="flex justify-between items-center text-slate-500 dark:text-slate-400 text-xs">
                      <span className="pl-2">Less: Historical COGS</span>
                      <span className="font-medium tabular-nums">-{formatCurrency(totalCOGS)}</span>
                    </div>
                    <div className="flex justify-between items-center pt-2 border-t border-slate-100 dark:border-slate-700/70 font-semibold text-slate-900 dark:text-white">
                      <span>Gross Profit</span>
                      <span
                        className={clsx(
                          'tabular-nums',
                          grossProfit >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        )}
                      >
                        {formatCurrency(grossProfit)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-slate-500 dark:text-slate-400 text-xs">
                      <span className="pl-2">Less: Operating Expenses</span>
                      <span className="font-medium tabular-nums">-{formatCurrency(totalExpenses)}</span>
                    </div>
                    {expensesByCategory.length > 0 && (
                      <div className="pl-4 space-y-1 text-[11px] text-slate-400 dark:text-slate-500">
                        {expensesByCategory.slice(0, 4).map(cat => (
                          <div key={cat.category} className="flex justify-between">
                            <span>{cat.category}</span>
                            <span className="tabular-nums">{formatCurrency(cat.amount)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {excludedInventoryPurchaseCount > 0 && (
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 pt-1">
                        Excluded {formatCurrency(excludedInventoryPurchases)} in inventory purchases (already in COGS).
                      </p>
                    )}
                    {unpaidInvoiceCount > 0 && (
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        Includes {unpaidInvoiceCount} unpaid/partial invoice{unpaidInvoiceCount === 1 ? '' : 's'} ({formatCurrency(unpaidAmount)} due).
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t-2 border-slate-200 dark:border-slate-700 flex justify-between items-center">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Net Profit / (Loss)
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Net margin: {netMarginPct.toFixed(1)}%
                    </p>
                  </div>
                  <span
                    className={clsx(
                      'text-xl font-bold tabular-nums',
                      netProfit >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    )}
                  >
                    {formatCurrency(netProfit)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'vat' && <VatReport />}

        {activeTab === 'profit' &&
          (settings.enableBillWiseProfit ? (
            <BillProfitReport />
          ) : (
            <div className="p-12 text-center text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 font-semibold text-sm">
              <ShieldOff size={36} className="mx-auto mb-3 opacity-30" />
              {t('reports.feature_disabled')}
            </div>
          ))}

        {activeTab === 'inventory' &&
          (settings.enableStockReport ? (
            <InventoryReport />
          ) : (
            <div className="p-12 text-center text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 font-semibold text-sm">
              <ShieldOff size={36} className="mx-auto mb-3 opacity-30" />
              {t('reports.feature_disabled')}
            </div>
          ))}

        {activeTab === 'daybook' && <DayBook />}
        {activeTab === 'financials' && <FinancialStatements />}
        {activeTab === 'zreport' && <ZReport />}
        {activeTab === 'cashier' && <CashierPerformance />}
        {activeTab === 'outdoor' && <OutdoorOrdersReport />}
      </div>

      <DailySummaryModal isOpen={showDailyModal} onClose={() => setShowDailyModal(false)} />
    </div>
  );
};

export default Reports;
