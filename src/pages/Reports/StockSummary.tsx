import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../contexts/SettingsContext';
import type { InventoryRow } from './useInventoryReport';
import { Package, DollarSign, TrendingUp, Search } from 'lucide-react';
import clsx from 'clsx';

interface Props {
  data: InventoryRow[];
  loading: boolean;
  totals: any;
}

const StockSummary: React.FC<Props> = ({ data, loading, totals }) => {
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
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { title: t('reports.total_items'), value: data.length.toString(), icon: Package, color: 'blue' },
          { title: t('reports.total_cost_value'), value: formatCurrency(totals.totalCostValue), icon: DollarSign, color: 'purple' },
          { title: t('reports.total_retail_value'), value: formatCurrency(totals.totalRetailValue), icon: TrendingUp, color: 'emerald' },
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
                  : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400'
              )}
            >
              <stat.icon size={22} strokeWidth={2.2} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide truncate">
                {stat.title}
              </p>
              <p className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight tabular-nums truncate mt-0.5">
                {stat.value}
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* Table Container */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700/80 shadow-sm overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-700/80 flex flex-col sm:flex-row justify-between sm:items-center gap-3 bg-slate-50/70 dark:bg-slate-900/50">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t('reports.inventory_valuation')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t('reports.valuation_details') || 'Stock valuation by cost and retail price'}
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
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-center">{t('inventory.stock')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-right">{t('inventory.purchase_price')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-right">{t('inventory.sale_price')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-right">{t('reports.cost_value')}</th>
                <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 text-right">{t('reports.retail_value')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 text-sm">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="px-4 py-3">
                      <div className="h-5 bg-slate-100 dark:bg-slate-700/60 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-14 text-center">
                    <Package size={36} className="mx-auto mb-3 text-slate-300 dark:text-slate-600" />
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
                      <p className="font-semibold text-slate-800 dark:text-white">{row.name}</p>
                      {row.category && (
                        <p className="text-[11px] text-slate-400">{row.category}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center tabular-nums">
                      <span
                        className={clsx(
                          'px-2.5 py-0.5 rounded-md text-xs font-semibold',
                          row.currentStock <= 0
                            ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                            : 'bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                        )}
                      >
                        {row.currentStock}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                      {formatCurrency(row.costPrice)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                      {formatCurrency(row.salePrice)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(row.totalCostValue)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                      {formatCurrency(row.totalRetailValue)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-slate-50 dark:bg-slate-900/70">
              <tr className="border-t border-slate-200 dark:border-slate-700 font-bold text-sm">
                <td colSpan={4} className="px-4 py-3.5 text-right text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('common.total')}
                </td>
                <td className="px-4 py-3.5 text-right text-slate-900 dark:text-white tabular-nums">
                  {formatCurrency(totals.totalCostValue)}
                </td>
                <td className="px-4 py-3.5 text-right text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatCurrency(totals.totalRetailValue)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
};

export default StockSummary;
