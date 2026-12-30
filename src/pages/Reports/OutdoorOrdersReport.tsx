import React, { useState } from 'react';
import { format } from 'date-fns';
import { MapPin, Calendar, DollarSign, Clock, Receipt, UtensilsCrossed } from 'lucide-react';
import { useOutdoorReportData, type OutdoorDateRange } from './useOutdoorReportData';
import { useSettings } from '../../contexts/SettingsContext';
import { useReportExport } from '../../hooks/useReportExport';
import { buildOutdoorOrdersReport, resolvePeriod } from '../../services/reports/definitions';
import ExportMenu from '../../components/Reports/ExportMenu';
import type { ExportFormat } from '../../services/reports/types';

const OutdoorOrdersReport: React.FC = () => {
  const { formatCurrency, settings } = useSettings();
  const { exportReport, busy } = useReportExport();
  const [range, setRange] = useState<OutdoorDateRange>('today');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const activeRange: OutdoorDateRange = startDate || endDate ? 'custom' : range;
  const { rows, summary, loading } = useOutdoorReportData(activeRange, startDate, endDate);

  const ranges: { id: OutdoorDateRange; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: 'week', label: 'This Week' },
    { id: 'month', label: 'This Month' },
    { id: 'year', label: 'This Year' },
  ];

  const handleExport = async (format: ExportFormat) => {
    const period = resolvePeriod(activeRange, startDate || undefined, endDate || undefined, 'Outdoor Orders');
    const doc = buildOutdoorOrdersReport(rows, summary, period);
    await exportReport(doc, format);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row justify-between lg:items-center gap-4 bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
        <div className="flex items-center gap-2">
          <MapPin className="text-orange-500" size={24} />
          <div>
            <h2 className="text-lg font-bold text-slate-800 dark:text-white">Outdoor Orders Report</h2>
            <p className="text-xs text-slate-500">
              Orders and invoices for outdoor tables (for example {settings.tables?.find((t: any) => /outdoor|patio/i.test(t.zone || ''))?.zone || 'Outdoor Patio'}).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="bg-slate-100 dark:bg-slate-700 p-1 rounded-lg flex">
            {ranges.map(r => (
              <button
                type="button"
                key={r.id}
                onClick={() => { setRange(r.id); setStartDate(''); setEndDate(''); }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold ${
                  activeRange === r.id
                    ? 'bg-white dark:bg-slate-600 text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-700 p-1 rounded-lg px-2">
            <Calendar size={15} className="text-slate-500" />
            <input
              type="datetime-local"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="bg-transparent border-0 p-0 text-xs w-36 focus:ring-0 text-slate-700 dark:text-slate-300"
            />
            <span className="text-slate-500">-</span>
            <input
              type="datetime-local"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="bg-transparent border-0 p-0 text-xs w-36 focus:ring-0 text-slate-700 dark:text-slate-300"
            />
          </div>
          <ExportMenu onExport={handleExport} busy={busy} variant="compact" />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold uppercase"><Receipt size={14} /> Outdoor Orders</div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">{summary.orderCount}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{summary.deviceOrders} from waiter device</div>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold uppercase"><DollarSign size={14} /> Outdoor Sales</div>
          <div className="text-2xl font-black text-blue-600 dark:text-blue-400 mt-1">{formatCurrency(summary.totalSales)}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{summary.itemsSold} item(s)</div>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold uppercase"><UtensilsCrossed size={14} /> Paid</div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">{formatCurrency(summary.paidTotal)}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Collected</div>
        </div>
        <div className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold uppercase"><Clock size={14} /> Pending</div>
          <div className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">{formatCurrency(summary.pendingTotal)}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">Not paid yet</div>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center">
          <h3 className="font-semibold text-slate-800 dark:text-white">Outdoor Invoices</h3>
          <div className="text-sm text-slate-600 dark:text-slate-300">{rows.length} record(s)</div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-medium border-b border-slate-100 dark:border-slate-700">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Token</th>
                <th className="px-4 py-3">Table / Zone</th>
                <th className="px-4 py-3">Waiter</th>
                <th className="px-4 py-3">Device</th>
                <th className="px-4 py-3 text-center">Items</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {loading ? (
                <tr><td colSpan={10} className="px-4 py-8 text-center text-slate-500">Loading...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-8 text-center text-slate-500">No outdoor orders found for this period.</td></tr>
              ) : rows.map(row => (
                <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {format(row.date, 'dd MMM yyyy')}
                    <div className="text-xs text-slate-400">{format(row.date, 'HH:mm')}</div>
                  </td>
                  <td className="px-4 py-3 font-mono font-semibold text-slate-800 dark:text-white">{row.invoiceNumber}</td>
                  <td className="px-4 py-3">
                    {row.tokenNumber ? (
                      <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 font-bold">#{row.tokenNumber}</span>
                    ) : '-'}
                  </td>
                  <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                    <div className="font-semibold">{row.tableNumber || '-'}</div>
                    <div className="text-xs text-slate-500">{row.tableZone}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{row.waiterName || '-'}</td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                    {row.deviceName ? (
                      <>
                        <div className="font-semibold">{row.deviceName}</div>
                        {row.deviceId && <div className="text-[10px] font-mono text-slate-400">{row.deviceId}</div>}
                      </>
                    ) : '-'}
                  </td>
                  <td className="px-4 py-3 text-center">{row.itemCount}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold uppercase ${
                      row.paymentStatus === 'paid'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300'
                    }`}>
                      {row.paymentStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3 uppercase text-xs text-slate-600 dark:text-slate-300">{row.paymentMode}</td>
                  <td className="px-4 py-3 text-right font-bold text-slate-900 dark:text-white">{formatCurrency(row.grandTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default OutdoorOrdersReport;
