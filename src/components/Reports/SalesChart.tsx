import React from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { useSettings } from '../../contexts/SettingsContext';

interface SalesChartProps {
  data: { date: string; amount: number }[];
}

const SalesChart: React.FC<SalesChartProps> = ({ data }) => {
  const { settings, formatCurrency } = useSettings();
  const symbol = settings.currency || 'SAR';
  const hasSales = data.some(d => (Number(d.amount) || 0) !== 0);

  if (!data.length || !hasSales) {
    return (
      <div className="h-full min-h-[280px] w-full flex flex-col items-center justify-center text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 p-6">
        <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 mb-3">
          <BarChart3 size={24} />
        </div>
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
          No sales recorded for this period
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Try selecting a wider date range or complete a sale in POS.
        </p>
      </div>
    );
  }

  const formatCompactTick = (value: number) => {
    const abs = Math.abs(value);
    if (abs >= 1_000_000) return `${symbol} ${(value / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${symbol} ${(value / 1_000).toFixed(1)}k`;
    return `${symbol} ${value}`;
  };

  return (
    <div className="h-full min-h-[300px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 20, left: 8, bottom: 0 }}>
          <defs>
            <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#2563eb" stopOpacity={0.35} />
              <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#94a3b8" opacity={0.2} />
          <XAxis
            dataKey="date"
            axisLine={false}
            tickLine={false}
            tick={{ fill: '#64748B', fontSize: 11 }}
            dy={8}
            minTickGap={16}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fill: '#64748B', fontSize: 11 }}
            tickFormatter={formatCompactTick}
            width={74}
          />
          <Tooltip
            contentStyle={{
              borderRadius: '12px',
              border: '1px solid rgba(148, 163, 184, 0.25)',
              backgroundColor: 'rgba(15, 23, 42, 0.94)',
              color: '#f8fafc',
              boxShadow: '0 8px 20px -4px rgb(0 0 0 / 0.25)',
              fontSize: '12px',
            }}
            labelStyle={{ color: '#94a3b8', marginBottom: '4px', fontWeight: 600 }}
            itemStyle={{ color: '#60a5fa', fontWeight: 700 }}
            formatter={(value: any) => [formatCurrency(Number(value || 0)), 'Sales']}
          />
          <Area
            type="monotone"
            dataKey="amount"
            stroke="#2563eb"
            strokeWidth={2.5}
            fillOpacity={1}
            fill="url(#colorSales)"
            animationDuration={500}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

export default SalesChart;
