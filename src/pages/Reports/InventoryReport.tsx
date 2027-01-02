import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInventoryReport, type ReportMode, type DateRange } from './useInventoryReport';
import { PieChart, Calendar, ArrowLeftRight, ArrowRight } from 'lucide-react';
import StockSummary from './StockSummary';
import ItemPerformance from './ItemPerformance';
import { useReportExport } from '../../hooks/useReportExport';
import { buildStockSummaryReport, buildItemPerformanceReport, resolvePeriod } from '../../services/reports/definitions';
import ExportMenu from '../../components/Reports/ExportMenu';
import type { ExportFormat } from '../../services/reports/types';
import clsx from 'clsx';

const InventoryReport: React.FC = () => {
 const { t } = useTranslation();
  const { exportReport, busy } = useReportExport();
 const [mode, setMode] = useState<ReportMode>('summary');
 const [range, setRange] = useState<DateRange>('week');
 const [startDate, setStartDate] = useState('');
 const [endDate, setEndDate] = useState('');

 const activeRange = (startDate && endDate) ? 'custom' : range;

 const { data, loading, totals } = useInventoryReport(mode, activeRange, startDate, endDate);

 const handleExport = async (format: ExportFormat) => {
    const doc = mode === 'summary'
      ? buildStockSummaryReport(data, t)
      : buildItemPerformanceReport(data, resolvePeriod(activeRange, startDate, endDate), t);
    await exportReport(doc, format);
  };

 return (
 <div className="space-y-8 fade-in slide-in-from-bottom-4">
 {/* Premium Header Controls */}
 <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm">
 <div className="flex flex-col xl:flex-row justify-between xl:items-center gap-4">
 <div className="flex flex-wrap items-center gap-4">
 <div className="flex gap-1.5 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200/70 dark:border-slate-700/70">
 <button type="button"
 onClick={() => setMode('summary')}
 className={clsx(
"flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors",
 mode === 'summary'
 ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white shadow-sm'
 : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
)}
 >
 <PieChart size={15} />
 {t('reports.stock_summary')}
 </button>
 <button type="button"
 onClick={() => setMode('performance')}
 className={clsx(
"flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors",
 mode === 'performance'
 ? 'bg-slate-900 text-white dark:bg-blue-600 dark:text-white shadow-sm'
 : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
)}
 >
 <ArrowLeftRight size={15} />
 {t('reports.item_performance')}
 </button>
 </div>

 {mode === 'performance' && (
 <div className="flex flex-wrap items-center gap-3">
 <div className="flex bg-slate-100 dark:bg-slate-900 p-1 rounded-xl border border-slate-200/70 dark:border-slate-700/70">
 {(['today', 'week', 'month', 'year'] as DateRange[]).map(r => (
 <button type="button"
 key={r}
 onClick={() => { setRange(r); setStartDate(''); setEndDate(''); }}
 className={clsx(
"px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors",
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
 <Calendar size={15} className="text-slate-500 dark:text-slate-400 shrink-0"/>
 <input
 type="date"
 value={startDate}
 onChange={(e) => { setStartDate(e.target.value); setRange('custom'); }}
 className="bg-transparent border-0 p-0 text-xs font-semibold focus:ring-0 text-slate-700 dark:text-slate-200 dark:[color-scheme:dark]"
 />
 <ArrowRight size={12} className="text-slate-400"/>
 <input
 type="date"
 value={endDate}
 onChange={(e) => { setEndDate(e.target.value); setRange('custom'); }}
 className="bg-transparent border-0 p-0 text-xs font-semibold focus:ring-0 text-slate-700 dark:text-slate-200 dark:[color-scheme:dark]"
 />
 </div>
 </div>
)}
 </div>

 <ExportMenu onExport={handleExport} busy={busy} variant="compact" />
 </div>
 </div>

 {/* Content Area */}
 <>
 <div
 key={mode}
 
 
 
 
 >
 {mode === 'summary' && <StockSummary data={data} loading={loading} totals={totals} />}
 {mode === 'performance' && <ItemPerformance data={data} loading={loading} totals={totals} />}
 </div>
 </>
 </div >
);
};

export default InventoryReport;
