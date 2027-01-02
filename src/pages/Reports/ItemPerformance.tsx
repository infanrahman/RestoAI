import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../contexts/SettingsContext';
import type { InventoryRow } from './useInventoryReport';
import { TrendingUp, DollarSign, ArrowDownLeft, ArrowUpRight, Search, AlertTriangle } from 'lucide-react';
import clsx from 'clsx';

interface Props {
  data: InventoryRow[];
  loading: boolean;
  totals: any;
}

const ItemPerformance: React.FC<Props> = ({ data, loading, totals }) => {
  const { t } = useTranslation();
  const { formatCurrency } = useSettings();
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return data;
    return data.filter(
      r =>
        r.name.toLowerCase().includes(q) ||
        (r.category || '').toLowerCase().includes(q)
    );
  }, [data, search]);

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { title: t('reports.total_in'), value: totals.totalIn.toString(), icon: ArrowDownLeft, color: 'blue' },
          { title: t('reports.total_out'), value: totals.totalOut.toString(), icon: ArrowUpRight, color: 'purple' },
          { title: t('reports.total_revenue'), value: formatCurrency(totals.totalRevenue), icon: DollarSign, color: 'emerald' },
          { title: t('reports.total_profit'), value: formatCurrency(totals.totalProfit), icon: TrendingUp, color: totals.totalProfit >= 0 ? 'emerald' : 'rose' },
        ].map((stat, i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm flex items-center gap-4"
          >
            <div
              className={clsx(
                'p-3 rounded-xl shrink-0',
                stat.color === 'blue'
                  ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400'
                  : stat.color === 'purple'
                  ? 'bg-purple-50 text-purple-600 dark:bg-purple-900/30 dark:text-purple-400'
                  : stat.color === 'emerald'
                  ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400'
                  : 'bg-rose-50 text-rose-600 dark:bg-rose-900/30 dark:text-rose-400'
              )}
            >
              <stat.icon size={20} strokeWidth={2.2} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide truncate">
                {stat.title}
              </p>
              <p className="text-xl font-bold text-slate-900 dark:text-white tracking-tight tabular-nums truncate mt-0.5">
                {stat.value}
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* Missing Historical Cost Audit Warning */}
      {!loading && (totals.missingCostInvoiceCount || 0) > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <span className="font-bold">Missing Historical Cost Warning: </span>
            {totals.missingCostInvoiceCount} invoice{totals.missingCostInvoiceCount === 1 ? '' : 's'} (
            {totals.missingCostLineCount} line item{totals.missingCostLineCount === 1 ? '' : 's'}) totaling{' '}
            <span className="font-bold">{formatCurrency(totals.unverifiedRevenue || 0)}</span> in net sales lack stored
            historical cost. Today&apos;s item cost was not substituted.
          </div>
        </div>
      )}

      {/* Table Container */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-700/80 flex flex-col sm:flex-row justify-between sm:items-center gap-3 bg-slate-50/70 dark:bg-slate-900/50">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t('reports.item_performance')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('reports.performance_subtitle') || 'Product movement and profitability breakdown'}
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search item or category..."
              className="w-full pl-9 pr-3 py-2 text-xs font-medium rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left whitespace-nowrap">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700/80">
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{t('inventory.item_name')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center">{t('reports.opening')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center">{t('reports.in_qty')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center">{t('reports.out_qty')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center">{t('reports.closing')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-right">{t('reports.revenue')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-right">{t('reports.profit')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 text-sm">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="px-4 py-3">
                      <div className="h-5 bg-slate-100 dark:bg-slate-700/60 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-14 text-center">
                    <TrendingUp size={36} className="mx-auto mb-3 text-slate-300 dark:text-slate-600" />
                    <p className="text-slate-500 dark:text-slate-400 font-semibold text-xs uppercase tracking-wider">
                      {t('reports.no_records')}
                    </p>
                  </td>
                </tr>
              ) : (
                filtered.map(row => (
                  <tr
                    key={row.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-slate-800 dark:text-white">{row.name}</p>
                        {row.hasMissingCost && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                            Missing Cost
                          </span>
                        )}
                      </div>
                      {row.category && (
                        <p className="text-[11px] text-slate-400">{row.category}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center text-slate-600 dark:text-slate-300 font-semibold tabular-nums">
                      {row.openingStock}
                    </td>
                    <td className="px-4 py-3 text-center tabular-nums">
                      <span className="px-2.5 py-0.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-md text-xs font-semibold">
                        +{row.qtyIn}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center tabular-nums">
                      <span className="px-2.5 py-0.5 bg-rose-500/10 text-rose-600 dark:text-rose-400 rounded-md text-xs font-semibold">
                        -{row.qtyOut}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center tabular-nums">
                      <span className="px-2.5 py-0.5 bg-slate-100 dark:bg-slate-900 rounded-md text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {row.closingStock}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(row.revenue || 0)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <span
                        className={clsx(
                          'font-bold',
                          (row.profit || 0) >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        )}
                      >
                        {formatCurrency(row.profit || 0)}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ItemPerformance;
