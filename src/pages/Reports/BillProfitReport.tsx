import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBillProfitData, type DateRange } from './useBillProfitData';
import { format } from 'date-fns';
import { useSettings } from '../../contexts/SettingsContext';
import { TrendingUp, TrendingDown, DollarSign, Calendar, FileText, AlertTriangle } from 'lucide-react';
import StatsCard from '../../components/Reports/StatsCard';
import { useReportExport } from '../../hooks/useReportExport';
import { buildBillProfitReport, resolvePeriod } from '../../services/reports/definitions';
import ExportMenu from '../../components/Reports/ExportMenu';
import type { ExportFormat } from '../../services/reports/types';

const BillProfitReport: React.FC = () => {
 const { t } = useTranslation();
 const { formatCurrency } = useSettings();
  const { exportReport, busy } = useReportExport();
 const [range, setRange] = useState<DateRange>('week');
 const [startDate, setStartDate] = useState('');
 const [endDate, setEndDate] = useState('');

 const activeRange = (startDate && endDate) ? 'custom' : range;

 const { data, loading, totals } = useBillProfitData(activeRange, startDate, endDate);

 const ranges: { id: DateRange; label: string }[] = [
 { id: 'today', label: t('reports.period_daily') },
 { id: 'week', label: t('reports.period_weekly') },
 { id: 'month', label: t('reports.period_monthly') },
 { id: 'year', label: t('reports.period_yearly') },
 ];

 const handleRangeChange = (r: DateRange) => {
 setRange(r);
 setStartDate('');
 setEndDate('');
 };

 const handleExport = async (format: ExportFormat) => {
    const period = resolvePeriod(activeRange, startDate, endDate);
    const doc = buildBillProfitReport(data, totals, period, t);
    await exportReport(doc, format);
  };

 return (
 <div className="space-y-6 fade-in">
 {/* Header Controls */}
 <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
 <div className="flex items-center gap-2">
 <FileText className="text-slate-900 dark:text-white"size={24} />
 <h2 className="text-lg font-bold text-slate-800 dark:text-white">{t('reports.bill_wise_profit')}</h2>
 </div>

 <div className="flex flex-col md:flex-row gap-3">
 <div className="bg-slate-100 dark:bg-slate-700 p-1 rounded-lg flex">
 {ranges.map((r: any) => (
 <button type="button"
 key={r.id}
 onClick={() => handleRangeChange(r.id)}
 className={`px-3 py-1.5 rounded-md text-sm font-medium ${range === r.id && !startDate
 ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white '
 : 'text-slate-700 dark:text-slate-300 hover:text-slate-700 dark:hover:text-slate-300'
 }`}
 >
 {r.label}
 </button>
))}
 </div>

 <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-700 p-1 rounded-lg px-2">
 <Calendar size={16} className="text-slate-600"/>
 <input
 type="datetime-local"
 value={startDate}
 onChange={(e) => { setStartDate(e.target.value); setRange('custom'); }}
 className="bg-transparent border-0 p-0 text-sm w-40 focus:ring-0 text-slate-700 dark:text-slate-300 dark:[color-scheme:dark]"
 />
 <span className="text-slate-600">-</span>
 <input
 type="datetime-local"
 value={endDate}
 onChange={(e) => { setEndDate(e.target.value); setRange('custom'); }}
 className="bg-transparent border-0 p-0 text-sm w-40 focus:ring-0 text-slate-700 dark:text-slate-300 dark:[color-scheme:dark]"
 />
 </div>

 <ExportMenu onExport={handleExport} busy={busy} variant="compact" />
 </div>
 </div>

 {/* Summary Cards */}
 <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
 <StatsCard
 title={t('reports.net_sales')}
 value={formatCurrency(totals.sales)}
 icon={DollarSign}
 color="blue"
 trendType="neutral"
 />
 <StatsCard
 title={t('reports.total_cost')}
 value={formatCurrency(totals.cost)}
 icon={TrendingDown}
 color="purple"
 trendType="neutral"
 />
 <StatsCard
 title={t('reports.total_profit')}
 value={formatCurrency(totals.profit)}
 icon={TrendingUp}
 color={totals.profit >= 0 ?"green":"red"}
 trendType="neutral"
 />
 </div>

 {/* Missing Historical Cost Warning */}
 {!loading && totals.missingCostInvoiceCount > 0 && (
 <div
 role="alert"
 className="flex items-start gap-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
 >
 <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
 <div>
 <span className="font-bold">Missing Historical Cost Warning: </span>
 {totals.missingCostInvoiceCount} invoice{totals.missingCostInvoiceCount === 1 ? '' : 's'} ({totals.missingCostLineCount} line item{totals.missingCostLineCount === 1 ? '' : 's'}) representing{' '}
 <span className="font-bold">{formatCurrency(totals.unverifiedRevenue)}</span> in net sales lack stored historical cost. Today&apos;s item cost was not substituted.
 </div>
 </div>
 )}

 {/* Table */}
 <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
 <div className="p-4 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center">
 <h3 className="font-semibold text-slate-800 dark:text-white">{t('reports.transaction_details')}</h3>
 <div className="text-sm text-slate-700">{data.length} {t('common.records_found')}</div>
 </div>

 <div className="overflow-x-auto">
 <table className="w-full text-left text-sm">
 <thead className="bg-slate-50 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-medium border-b border-slate-100 dark:border-slate-700">
 <tr>
 <th className="px-4 py-3">{t('reports.date')}</th>
 <th className="px-4 py-3">{t('reports.invoice_no')}</th>
 <th className="px-4 py-3">{t('reports.customer')}</th>
 <th className="px-4 py-3 text-right">{t('reports.net_sales')}</th>
 <th className="px-4 py-3 text-right">{t('reports.cost')}</th>
 <th className="px-4 py-3 text-right">{t('reports.profit')}</th>
 <th className="px-4 py-3 text-right">{t('reports.margin')}</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
 {loading ? (
 <tr>
 <td colSpan={7} className="px-4 py-8 text-center text-slate-700">
 <div className="flex justify-center items-center gap-2">
 <div className="w-4 h-4 border-2 border-slate-900 dark:border-white border-t-transparent rounded-full"></div>
 {t('common.loading')}
 </div>
 </td>
 </tr>
) : data.length === 0 ? (
 <tr>
 <td colSpan={7} className="px-4 py-8 text-center text-slate-700">
 {t('reports.no_records')}
 </td>
 </tr>
) : (
 data.map((row: any) => (
 <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800">
 <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
 {format(row.date, 'dd MMM yyyy')}
 <div className="text-xs text-slate-600">{format(row.date, 'HH:mm')}</div>
 </td>
 <td className="px-4 py-3 font-medium text-slate-800 dark:text-white">
 {row.invoiceNumber}
 </td>
 <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
 {row.customerName}
 </td>
 <td className="px-4 py-3 text-right font-medium text-slate-700 dark:text-slate-300">
 {formatCurrency(row.netSales)}
 </td>
 <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-300">
 {formatCurrency(row.costAmount)}
 </td>
 <td className={`px-4 py-3 text-right font-bold ${row.profit >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>
 {formatCurrency(row.profit)}
 </td>
 <td className={`px-4 py-3 text-right font-medium ${row.marginPercent >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-500'}`}>
 {row.marginPercent.toFixed(1)}%
 </td>
 </tr>
))
)}
 </tbody>
 {/* Footer Totals */}
 {!loading && data.length > 0 && (
 <tfoot className="bg-slate-50 dark:bg-slate-700 font-bold text-slate-800 dark:text-white border-t border-slate-200 dark:border-slate-600">
 <tr>
 <td colSpan={3} className="px-4 py-3 text-right">{t('common.total')}</td>
 <td className="px-4 py-3 text-right">{formatCurrency(totals.sales)}</td>
 <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-300">{formatCurrency(totals.cost)}</td>
 <td className={`px-4 py-3 text-right ${totals.profit >= 0 ? 'text-green-600' : 'text-red-500'}`}>{formatCurrency(totals.profit)}</td>
 <td className="px-4 py-3 text-right">
 {totals.sales !== 0 ? ((totals.profit / totals.sales) * 100).toFixed(1) : '0.0'}%
 </td>
 </tr>
 </tfoot>
)}
 </table>
 </div>
 </div>
 </div>
);
};

export default BillProfitReport;
