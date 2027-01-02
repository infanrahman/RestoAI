import React, { useState, useEffect, useTransition, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../contexts/SettingsContext';
import { useAuth } from '../../contexts/AuthContext';
import { useReportExport } from '../../hooks/useReportExport';
import {
  financialStatementsService,
  type ProfitAndLossData,
  type BalanceSheetData,
  type TrialBalanceData,
} from '../../services/reports/financialStatementsService';
import {
  buildProfitAndLossReport,
  buildBalanceSheetReport,
  buildTrialBalanceReport,
  resolvePeriod,
} from '../../services/reports/definitions';
import ExportMenu from '../../components/Reports/ExportMenu';
import type { ExportFormat } from '../../services/reports/types';
import {
  TrendingUp,
  TrendingDown,
  DollarSign,
  Scale,
  PieChart,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';
import StatsCard from '../../components/Reports/StatsCard';

type Tab = 'pnl' | 'balance_sheet' | 'trial_balance';
type DatePreset = 'today' | 'week' | 'month' | 'year' | 'custom';

export const FinancialStatements: React.FC = () => {
  const { t } = useTranslation();
  const { formatCurrency } = useSettings();
  const { activeBranchId, activeBranch } = useAuth();
  const { exportReport, busy: exportBusy } = useReportExport();

  const [activeTab, setActiveTab] = useState<Tab>('pnl');
  const [preset, setPreset] = useState<DatePreset>('month');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [loading, setLoading] = useState(true);
  const [pnlData, setPnlData] = useState<ProfitAndLossData | null>(null);
  const [balanceSheetData, setBalanceSheetData] = useState<BalanceSheetData | null>(null);
  const [trialBalanceData, setTrialBalanceData] = useState<TrialBalanceData | null>(null);

  const [, startTransition] = useTransition();

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const period = resolvePeriod(preset, startDate, endDate);
      const s = period.from;
      const e = period.to;

      const isMaster = !!activeBranch?.isMaster;
      const [pnl, bs, tb] = await Promise.all([
        financialStatementsService.getProfitAndLoss(s, e, activeBranchId, isMaster),
        financialStatementsService.getBalanceSheet(e, activeBranchId, isMaster),
        financialStatementsService.getTrialBalance(s, e, activeBranchId, isMaster),
      ]);

      startTransition(() => {
        setPnlData(pnl);
        setBalanceSheetData(bs);
        setTrialBalanceData(tb);
      });
    } catch (err) {
      console.error('Failed to load financial statements:', err);
    } finally {
      setLoading(false);
    }
  }, [preset, startDate, endDate, activeBranchId, activeBranch?.isMaster]);

  useEffect(() => {
    const timer = setTimeout(() => { void loadData(); }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  const handleExport = async (format: ExportFormat) => {
    const period = resolvePeriod(preset, startDate, endDate);
    if (activeTab === 'pnl' && pnlData) {
      const doc = buildProfitAndLossReport(pnlData, period, t);
      await exportReport(doc, format);
    } else if (activeTab === 'balance_sheet' && balanceSheetData) {
      const doc = buildBalanceSheetReport(balanceSheetData, t);
      await exportReport(doc, format);
    } else if (activeTab === 'trial_balance' && trialBalanceData) {
      const doc = buildTrialBalanceReport(trialBalanceData, period, t);
      await exportReport(doc, format);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 bg-white dark:bg-slate-800 p-5 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Scale className="text-emerald-600 dark:text-emerald-400" size={24} />
            <h2 className="text-xl font-bold text-slate-800 dark:text-white">
              {t('reports.financial_statements', 'Financial Statements & Accounting')}
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t(
              'reports.financial_statements_desc',
              'GAAP-compliant Profit & Loss, Balance Sheet, and Trial Balance computed from live records',
            )}
          </p>
        </div>

        {/* Tab Switcher & Export */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="bg-slate-100 dark:bg-slate-700/60 p-1 rounded-lg flex gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('pnl')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                activeTab === 'pnl'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {t('reports.profit_and_loss', 'Profit & Loss')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('balance_sheet')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                activeTab === 'balance_sheet'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {t('reports.balance_sheet', 'Balance Sheet')}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('trial_balance')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                activeTab === 'trial_balance'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              {t('reports.trial_balance', 'Trial Balance')}
            </button>
          </div>

          <ExportMenu onExport={handleExport} busy={exportBusy} />
        </div>
      </div>

      {/* Date Filter Bar */}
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
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
              }`}
            >
              {p === 'today' ? 'Today' : p === 'week' ? 'This Week' : p === 'month' ? 'This Month' : 'This Year'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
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

      {/* TAB CONTENT */}
      {loading ? (
        <div className="p-12 text-center text-slate-400 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
          <RefreshCw className="animate-spin inline-block mb-3" size={28} />
          <p className="text-sm">Calculating financial ledger accounts...</p>
        </div>
      ) : activeTab === 'pnl' && pnlData ? (
        <div className="space-y-6">
          {/* KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatsCard
              title={t('reports.net_sales', 'Net Sales Revenue')}
              value={formatCurrency(pnlData.netSales)}
              icon={DollarSign}
              color="green"
              trend={`Gross: ${formatCurrency(pnlData.grossSales)}`}
            />
            <StatsCard
              title={t('reports.gross_profit', 'Gross Profit')}
              value={formatCurrency(pnlData.grossProfit)}
              icon={TrendingUp}
              color={pnlData.grossProfit >= 0 ? "blue" : "red"}
              trend={`Margin: ${pnlData.grossProfitMargin.toFixed(1)}%`}
            />
            <StatsCard
              title={t('reports.operating_expenses', 'Operating Expenses')}
              value={formatCurrency(pnlData.totalOperatingExpenses)}
              icon={TrendingDown}
              color="purple"
              trend={`${pnlData.expensesByCategory.length} categories`}
            />
            <StatsCard
              title={t('reports.net_profit', 'Net Operating Profit')}
              value={formatCurrency(pnlData.netProfit)}
              icon={PieChart}
              color={pnlData.netProfit >= 0 ? "green" : "red"}
              trend={`Net Margin: ${pnlData.netProfitMargin.toFixed(1)}%`}
            />
          </div>

          {/* Statement View Card */}
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-slate-800 dark:text-white text-base">
                  Income Statement (Profit & Loss)
                </h3>
                <p className="text-xs text-slate-500">For the selected period</p>
              </div>
              <span className={`px-2.5 py-1 text-xs font-bold rounded-full ${
                pnlData.netProfit >= 0
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                  : 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300'
              }`}>
                {pnlData.netProfit >= 0 ? 'Profitable' : 'Net Loss'}
              </span>
            </div>

            <div className="p-6 divide-y divide-slate-100 dark:divide-slate-700/60 font-mono text-sm">
              {/* 1. Revenue */}
              <div className="pb-4">
                <div className="font-sans font-bold text-slate-900 dark:text-white uppercase tracking-wider text-xs mb-3 flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                  <ArrowUpRight size={16} /> 1. Operating Revenue
                </div>
                <div className="space-y-1.5 pl-4 text-slate-600 dark:text-slate-300">
                  <div className="flex justify-between">
                    <span>Gross Sales Revenue</span>
                    <span>{formatCurrency(pnlData.grossSales)}</span>
                  </div>
                  {pnlData.salesReturns > 0 && (
                    <div className="flex justify-between text-rose-600 dark:text-rose-400">
                      <span>Less: Sales Returns & Refunds</span>
                      <span>({formatCurrency(pnlData.salesReturns)})</span>
                    </div>
                  )}
                  {pnlData.discountsAllowed > 0 && (
                    <div className="flex justify-between text-amber-600 dark:text-amber-400">
                      <span>Less: Discounts Allowed</span>
                      <span>({formatCurrency(pnlData.discountsAllowed)})</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
                    <span>Net Sales Revenue</span>
                    <span>{formatCurrency(pnlData.netSales)}</span>
                  </div>
                </div>
              </div>

              {/* 2. COGS */}
              <div className="py-4">
                <div className="font-sans font-bold text-slate-900 dark:text-white uppercase tracking-wider text-xs mb-3 flex items-center gap-1.5 text-blue-600 dark:text-blue-400">
                  <ArrowDownRight size={16} /> 2. Cost of Goods Sold (COGS)
                </div>
                <div className="space-y-1.5 pl-4 text-slate-600 dark:text-slate-300">
                  <div className="flex justify-between">
                    <span>Direct Inventory Cost of Sales</span>
                    <span>{formatCurrency(pnlData.cogs)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-blue-700 dark:text-blue-300 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <span>Gross Profit ({pnlData.grossProfitMargin.toFixed(1)}% margin)</span>
                    <span>{formatCurrency(pnlData.grossProfit)}</span>
                  </div>
                </div>
              </div>

              {/* 3. Operating Expenses */}
              <div className="py-4">
                <div className="font-sans font-bold text-slate-900 dark:text-white uppercase tracking-wider text-xs mb-3 flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                  <ArrowDownRight size={16} /> 3. Operating Expenses
                </div>
                <div className="space-y-1.5 pl-4 text-slate-600 dark:text-slate-300">
                  {pnlData.expensesByCategory.length === 0 ? (
                    <div className="text-xs text-slate-400 italic">No operating expenses recorded for this period.</div>
                  ) : (
                    pnlData.expensesByCategory.map(exp => (
                      <div key={exp.category} className="flex justify-between">
                        <span>{exp.category || 'General Expenses'}</span>
                        <span>{formatCurrency(exp.amount)}</span>
                      </div>
                    ))
                  )}
                  <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
                    <span>Total Operating Expenses</span>
                    <span>{formatCurrency(pnlData.totalOperatingExpenses)}</span>
                  </div>
                </div>
              </div>

              {/* Net Profit Summary */}
              <div className="pt-5">
                <div className="p-4 bg-slate-50 dark:bg-slate-900/60 rounded-lg border border-slate-200 dark:border-slate-700 flex justify-between items-center">
                  <div>
                    <span className="font-sans font-bold text-base text-slate-900 dark:text-white block">
                      NET OPERATING PROFIT / (LOSS)
                    </span>
                    <span className="text-xs font-sans text-slate-500">
                      Net margin: {pnlData.netProfitMargin.toFixed(2)}% of net sales
                    </span>
                  </div>
                  <span
                    className={`font-mono text-2xl font-black ${
                      pnlData.netProfit >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatCurrency(pnlData.netProfit)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'balance_sheet' && balanceSheetData ? (
        <div className="space-y-6">
          {/* KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatsCard
              title={t('reports.total_assets', 'Total Assets')}
              value={formatCurrency(balanceSheetData.assets.totalAssets)}
              icon={TrendingUp}
              color="green"
              trend={`Current: ${formatCurrency(balanceSheetData.assets.totalCurrentAssets)}`}
            />
            <StatsCard
              title={t('reports.total_liabilities', 'Total Liabilities')}
              value={formatCurrency(balanceSheetData.liabilities.totalLiabilities)}
              icon={TrendingDown}
              color="purple"
              trend={`Payable: ${formatCurrency(balanceSheetData.liabilities.accountsPayable)}`}
            />
            <StatsCard
              title={t('reports.total_equity', 'Total Owner Equity')}
              value={formatCurrency(balanceSheetData.equity.totalEquity)}
              icon={PieChart}
              color="blue"
              trend={`Earnings: ${formatCurrency(balanceSheetData.equity.currentPeriodNetProfit)}`}
            />
            <StatsCard
              title={t('reports.accounting_equation', 'Balance Status')}
              value={balanceSheetData.isBalanced ? 'Balanced' : 'Discrepancy'}
              icon={balanceSheetData.isBalanced ? CheckCircle2 : AlertTriangle}
              color={balanceSheetData.isBalanced ? "green" : "red"}
              trend={
                balanceSheetData.isBalanced
                  ? 'Assets = Liab + Equity'
                  : `Diff: ${formatCurrency(balanceSheetData.discrepancy)}`
              }
            />
          </div>

          {/* Statement View Card */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Assets */}
            <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-emerald-50/50 dark:bg-emerald-950/20">
                <h3 className="font-bold text-emerald-800 dark:text-emerald-300 text-base">
                  ASSETS (الأصول)
                </h3>
              </div>
              <div className="p-6 font-mono text-sm space-y-4">
                <div>
                  <div className="font-sans font-semibold text-xs text-slate-500 uppercase tracking-wider mb-2">
                    Current Assets
                  </div>
                  <div className="space-y-2 pl-2 text-slate-600 dark:text-slate-300">
                    <div className="flex justify-between">
                      <span>Cash in Hand (Drawers)</span>
                      <span>{formatCurrency(balanceSheetData.assets.cashInHand)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Bank & Card Clearing</span>
                      <span>{formatCurrency(balanceSheetData.assets.bankAndTransit)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Accounts Receivable</span>
                      <span>{formatCurrency(balanceSheetData.assets.accountsReceivable)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Inventory at Cost</span>
                      <span>{formatCurrency(balanceSheetData.assets.inventoryAtCost)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
                      <span>Total Current Assets</span>
                      <span>{formatCurrency(balanceSheetData.assets.totalCurrentAssets)}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="font-sans font-semibold text-xs text-slate-500 uppercase tracking-wider mb-2">
                    Non-Current Assets
                  </div>
                  <div className="space-y-2 pl-2 text-slate-600 dark:text-slate-300">
                    <div className="flex justify-between">
                      <span>Fixed Assets (Equipment)</span>
                      <span>{formatCurrency(balanceSheetData.assets.fixedAssets)}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t-2 border-slate-300 dark:border-slate-600">
                  <div className="flex justify-between font-bold text-base text-emerald-700 dark:text-emerald-400">
                    <span>TOTAL ASSETS</span>
                    <span>{formatCurrency(balanceSheetData.assets.totalAssets)}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Liabilities & Equity */}
            <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
              <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-blue-50/50 dark:bg-blue-950/20">
                <h3 className="font-bold text-blue-800 dark:text-blue-300 text-base">
                  LIABILITIES & EQUITY (الخصوم وحقوق الملكية)
                </h3>
              </div>
              <div className="p-6 font-mono text-sm space-y-4">
                <div>
                  <div className="font-sans font-semibold text-xs text-slate-500 uppercase tracking-wider mb-2">
                    Current Liabilities
                  </div>
                  <div className="space-y-2 pl-2 text-slate-600 dark:text-slate-300">
                    <div className="flex justify-between">
                      <span>Accounts Payable (Suppliers)</span>
                      <span>{formatCurrency(balanceSheetData.liabilities.accountsPayable)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>VAT Output Payable</span>
                      <span>{formatCurrency(balanceSheetData.liabilities.vatPayable)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Customer Advances</span>
                      <span>{formatCurrency(balanceSheetData.liabilities.customerAdvance)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
                      <span>Total Current Liabilities</span>
                      <span>{formatCurrency(balanceSheetData.liabilities.totalCurrentLiabilities)}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="font-sans font-semibold text-xs text-slate-500 uppercase tracking-wider mb-2">
                    Owner Equity
                  </div>
                  <div className="space-y-2 pl-2 text-slate-600 dark:text-slate-300">
                    <div className="flex justify-between">
                      <span>Retained Earnings</span>
                      <span>{formatCurrency(balanceSheetData.equity.retainedEarnings)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Current Period Net Profit</span>
                      <span className={balanceSheetData.equity.currentPeriodNetProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                        {formatCurrency(balanceSheetData.equity.currentPeriodNetProfit)}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-slate-900 dark:text-white pt-2 border-t border-slate-200 dark:border-slate-700">
                      <span>Total Equity</span>
                      <span>{formatCurrency(balanceSheetData.equity.totalEquity)}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t-2 border-slate-300 dark:border-slate-600">
                  <div className="flex justify-between font-bold text-base text-blue-700 dark:text-blue-400">
                    <span>TOTAL LIABILITIES & EQUITY</span>
                    <span>{formatCurrency(balanceSheetData.totalLiabilitiesAndEquity)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'trial_balance' && trialBalanceData ? (
        <div className="space-y-6">
          {/* KPI Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatsCard
              title={t('reports.total_debit', 'Total Debit (Dr)')}
              value={formatCurrency(trialBalanceData.totalDebit)}
              icon={TrendingUp}
              color="green"
            />
            <StatsCard
              title={t('reports.total_credit', 'Total Credit (Cr)')}
              value={formatCurrency(trialBalanceData.totalCredit)}
              icon={TrendingDown}
              color="blue"
            />
            <StatsCard
              title={t('reports.ledger_balance', 'Ledger Integrity')}
              value={trialBalanceData.isBalanced ? 'Balanced' : 'Discrepancy'}
              icon={trialBalanceData.isBalanced ? CheckCircle2 : AlertTriangle}
              color={trialBalanceData.isBalanced ? "green" : "red"}
              trend={
                trialBalanceData.isBalanced
                  ? 'Dr = Cr (0.00 difference)'
                  : `Diff: ${formatCurrency(trialBalanceData.difference)}`
              }
            />
          </div>

          {/* Table */}
          <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-slate-800 dark:text-white text-base">
                  General Ledger Trial Balance
                </h3>
                <p className="text-xs text-slate-500">As of selected period end</p>
              </div>
              <span className="text-xs text-slate-500">
                {trialBalanceData.items.length} active ledger accounts
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-100/70 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 text-xs uppercase font-semibold">
                  <tr>
                    <th className="px-4 py-3">Account Code</th>
                    <th className="px-4 py-3">Account Title</th>
                    <th className="px-4 py-3">Classification</th>
                    <th className="px-4 py-3 text-right">Debit (Dr)</th>
                    <th className="px-4 py-3 text-right">Credit (Cr)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700 font-mono text-xs">
                  {trialBalanceData.items.map(item => (
                    <tr key={item.accountCode} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                      <td className="px-4 py-3 font-semibold text-slate-500">{item.accountCode}</td>
                      <td className="px-4 py-3 font-sans font-medium text-slate-900 dark:text-white">{item.accountName}</td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded text-[11px] font-sans font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                          {item.category}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-emerald-700 dark:text-emerald-400 font-semibold">
                        {item.debit > 0 ? formatCurrency(item.debit) : '-'}
                      </td>
                      <td className="px-4 py-3 text-right text-blue-700 dark:text-blue-400 font-semibold">
                        {item.credit > 0 ? formatCurrency(item.credit) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-100/80 dark:bg-slate-700/80 font-mono text-xs font-bold border-t-2 border-slate-300 dark:border-slate-600">
                  <tr>
                    <td colSpan={3} className="px-4 py-3 font-sans text-right uppercase">
                      Total Ledger Balances:
                    </td>
                    <td className="px-4 py-3 text-right text-emerald-800 dark:text-emerald-300 text-sm">
                      {formatCurrency(trialBalanceData.totalDebit)}
                    </td>
                    <td className="px-4 py-3 text-right text-blue-800 dark:text-blue-300 text-sm">
                      {formatCurrency(trialBalanceData.totalCredit)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default FinancialStatements;
