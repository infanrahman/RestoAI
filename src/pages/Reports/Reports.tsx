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
  Download,
  Sparkles,
  ArrowRight,
  Scale,
  Clock,
  Users,
  Send,
  MapPin,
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

const Reports: React.FC = () => {
 const { t } = useTranslation();
 const { settings, formatCurrency } = useSettings();
 const [activeTab, setActiveTab] = useState<'overview' | 'daybook' | 'financials' | 'zreport' | 'cashier' | 'profit' | 'inventory' | 'vat' | 'outdoor'>('overview');
  const [showDailyModal, setShowDailyModal] = useState(false);
 const [range, setRange] = useState<DateRange>('week');
 const [startDate, setStartDate] = useState('');
 const [endDate, setEndDate] = useState('');
 const { hasPermission } = useAuth();
  const { exportReport, busy } = useReportExport();

 const {
 totalSales,
 totalExpenses,
 netProfit,
 grossProfit,
 salesByDate,
 currentStockValue
 } = useReportData(range, startDate, endDate);

 const getPeriodLabel = () => {
 if (startDate && endDate) {
 return`${format(new Date(startDate), 'dd MMM yyyy')} to ${format(new Date(endDate), 'dd MMM yyyy')}`;
 }
 return range.toUpperCase();
 };

 const handleExport = async (format: ExportFormat) => {
    const periodData = resolvePeriod(range, startDate, endDate, getPeriodLabel());
    const doc = buildOverviewReport({
      totalSales,
      grossProfit,
      totalExpenses,
      netProfit,
      currentStockValue,
      salesByDate
    }, periodData, t);
    await exportReport(doc, format);
  };

 if (!hasPermission('reports_view')) {
 return (
 <div className="flex flex-col items-center justify-center h-[calc(100vh-10rem)] text-center p-8 bg-slate-50 dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
 <ShieldOff size={48} className="text-slate-300 mb-4"/>
 <h2 className="text-xl font-bold text-slate-700 dark:text-slate-300">{t('common.access_denied')}</h2>
 <p className="text-slate-700">{t('reports.access_denied_msg')}</p>
 </div>
);
 }

 const tabs = [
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
 <div className="space-y-8 pb-10">
 {/* Premium Header Bar */}
 <div className="bg-white dark:bg-slate-800 p-8 rounded-2xl border border-white/50 dark:border-slate-700/30 relative overflow-hidden group">
 {/* Decorative background glow */}
 
 
 <div className="flex flex-col gap-8 relative z-10">
 <div className="flex flex-col md:flex-row justify-between md:items-center gap-6">
 <div>
 <h1 className="text-4xl font-semibold dark:text-white flex items-center gap-4 tracking-tight uppercase">
 <div className="p-4 bg-slate-800 dark:bg-slate-700 text-white rounded-2xl">
 <LayoutDashboard size={32} strokeWidth={2.5} />
 </div>
 <span>{t('reports.title')}</span>
 </h1>
 <p className="text-slate-700 dark:text-slate-300 font-bold mt-2 ml-2 text-xs uppercase tracking-wider flex items-center gap-2">
 <Sparkles size={14} className="text-amber-500"/>
 {t('reports.insights_and_analytics')}
 </p>
 </div>
 
 {activeTab === 'overview' && (
  <div className="flex items-center gap-3">
    <button
      type="button"
      onClick={() => setShowDailyModal(true)}
      className="flex items-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm transition-all"
    >
      <Send size={15} />
      <span>{t('reports.send_daily_summary', 'Daily Summary')}</span>
    </button>
    <ExportMenu onExport={handleExport} busy={busy} />
  </div>
)}
 </div>

 <div className="h-px from-slate-200 dark:from-slate-700/50 via-transparent to-transparent w-full"/>

 <div className="flex flex-col xl:flex-row justify-between xl:items-center gap-8">
 {/* Custom Tab Navigation */}
 <div className="flex flex-wrap items-center gap-3 bg-slate-100 dark:bg-slate-900 p-2 rounded-2xl border border-slate-200/50 dark:border-slate-800/50">
 {tabs.map(({ id, icon: Icon, label }) => (
 <button type="button"
 key={id}
 onClick={() => setActiveTab(id as typeof activeTab)}
 className={clsx(
"flex items-center gap-3 px-6 py-3.5 rounded-2xl text-xs font-semibold uppercase tracking-wider relative overflow-hidden",
 activeTab === id
 ? 'bg-white text-slate-900 dark:text-white '
 : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
)}
 >
 <Icon size={18} strokeWidth={2.5} />
 {label}
 {activeTab === id && (
 <div className="absolute inset-0 bg-slate-900/10 dark:bg-white/10 dark:bg-white/10"/>
)}
 </button>
))}
 </div>

 {/* Premium Date Filters */}
 {activeTab === 'overview' && (
 <div className="flex flex-wrap items-center gap-4">
 <div className="flex bg-slate-100 dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200/50 dark:border-slate-800">
 {(['today', 'week', 'month', 'year'] as DateRange[]).map((r: any) => (
 <button type="button"
 key={r}
 onClick={() => { setRange(r); setStartDate(''); setEndDate(''); }}
 className={clsx(
"px-5 py-2.5 text-[10px] font-semibold uppercase tracking-wider rounded-xl",
 range === r && !startDate
 ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white dark:text-white '
 : 'text-slate-600 hover:text-slate-600 dark:hover:text-slate-200'
)}
 >
 {t(`reports.range_${r}`)}
 </button>
))}
 </div>
 <div className="flex items-center gap-4 bg-white dark:bg-slate-900 rounded-2xl p-2 px-5 border border-slate-200/50 dark:border-slate-800">
 <Calendar size={18} className="text-slate-900 dark:text-white shrink-0"/>
 <div className="flex items-center gap-3">
 <input
 type="datetime-local"
 value={startDate}
 onChange={(e) => { setStartDate(e.target.value); setRange('custom'); }}
 className="bg-transparent border-0 p-0 text-xs font-semibold uppercase tracking-tight w-[150px] focus:ring-0 text-slate-700 dark:text-slate-300 dark:[color-scheme:dark]"
 />
 <ArrowRight size={14} className="text-slate-300"/>
 <input
 type="datetime-local"
 value={endDate}
 onChange={(e) => { setEndDate(e.target.value); setRange('custom'); }}
 className="bg-transparent border-0 p-0 text-xs font-semibold uppercase tracking-tight w-[150px] focus:ring-0 text-slate-700 dark:text-slate-300 dark:[color-scheme:dark]"
 />
 </div>
 </div>
 </div>
)}
 </div>
 </div>
 </div>

 <>
 <div
 key={activeTab}
 
 
 
 
 >
 {activeTab === 'overview' && (
 <div className="space-y-8">
 <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-6">
 <StatsCard
 title={t('reports.total_revenue')}
 value={formatCurrency(totalSales)}
 icon={DollarSign}
 color="blue"
 trendType="neutral"
 />
 <StatsCard
 title={t('reports.gross_profit')}
 value={formatCurrency(grossProfit)}
 icon={TrendingUp}
 color="purple"
 trendType="neutral"
 />
 <StatsCard
 title={t('reports.net_profit')}
 value={formatCurrency(netProfit)}
 icon={PieChart}
 color="green"
 trendType="neutral"
 />
 <StatsCard
 title={t('reports.expenses')}
 value={formatCurrency(totalExpenses)}
 icon={TrendingDown}
 color="red"
 trendType="neutral"
 />
 <StatsCard
 title={t('reports.stock_value')}
 value={formatCurrency(currentStockValue)}
 icon={Package}
 color="blue"
 trendType="neutral"
 />
 </div>

 {/* Main Chart Section */}
 <div className="bg-white dark:bg-slate-800 p-10 rounded-2xl border border-white/50 dark:border-slate-700/30 relative overflow-hidden group">
 
 
 <div className="flex items-center justify-between mb-10 relative z-10">
 <div className="flex items-center gap-4">
 <div className="p-4 bg-slate-900 dark:bg-white text-white rounded-xl border border-slate-900/20 dark:border-white/20">
 <Calendar size={28} strokeWidth={2.5} />
 </div>
 <div>
 <h3 className="font-semibold text-2xl dark:text-white tracking-tight uppercase">{t('reports.sales_trend')}</h3>
 <p className="text-[10px] font-semibold text-slate-600 uppercase tracking-wider mt-1">{t('reports.historical_sales_performance')}</p>
 </div>
 </div>
 <div className="flex items-center gap-2 px-5 py-2.5 bg-slate-100 dark:bg-slate-900 rounded-2xl border border-slate-200/50 dark:border-slate-800 font-semibold text-[10px] uppercase tracking-wider text-slate-700">
 <Download size={14} /> {t('common.export')}
 </div>
 </div>
 
 <div className="relative z-10 h-[450px]">
 <SalesChart data={salesByDate} />
 </div>
 </div>
 </div>
)}

 {activeTab === 'vat' && <VatReport />}

 {activeTab === 'profit' && (
 settings.enableBillWiseProfit ? <BillProfitReport /> :
 <div className="p-16 text-center text-slate-600 bg-white dark:bg-slate-800 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700/50 font-semibold uppercase tracking-wider text-xs">
 <ShieldOff size={40} className="mx-auto mb-4 opacity-20"/>
 {t('reports.feature_disabled')}
 </div>
)}

 {activeTab === 'inventory' && (
 settings.enableStockReport ? <InventoryReport /> :
 <div className="p-16 text-center text-slate-600 bg-white dark:bg-slate-800 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700/50 font-semibold uppercase tracking-wider text-xs">
 <ShieldOff size={40} className="mx-auto mb-4 opacity-20"/>
 {t('reports.feature_disabled')}
 </div>
)}

 {activeTab === 'daybook' && <DayBook />}
        {activeTab === 'financials' && <FinancialStatements />}
        {activeTab === 'zreport' && <ZReport />}
        {activeTab === 'cashier' && <CashierPerformance />}
        {activeTab === 'outdoor' && <OutdoorOrdersReport />}
      </div>
      <DailySummaryModal isOpen={showDailyModal} onClose={() => setShowDailyModal(false)} />
 </>
 </div>
);
};

export default Reports;
