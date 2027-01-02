import React from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';

interface StatsCardProps {
  title: string;
  value: string;
  icon: React.ElementType;
  trend?: string;
  trendLabel?: string;
  trendType?: 'up' | 'down' | 'neutral';
  color: 'blue' | 'green' | 'red' | 'purple';
}

const StatsCard: React.FC<StatsCardProps> = ({
  title,
  value,
  icon: Icon,
  trend,
  trendLabel,
  trendType = 'neutral',
  color,
}) => {
  const colorClasses = {
    blue: {
      iconBg: 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400',
      border: 'border-slate-200 dark:border-slate-700/80 hover:border-blue-300 dark:hover:border-blue-700',
      accent: 'bg-blue-500',
    },
    green: {
      iconBg: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400',
      border: 'border-slate-200 dark:border-slate-700/80 hover:border-emerald-300 dark:hover:border-emerald-700',
      accent: 'bg-emerald-500',
    },
    red: {
      iconBg: 'bg-rose-50 text-rose-600 dark:bg-rose-900/30 dark:text-rose-400',
      border: 'border-slate-200 dark:border-slate-700/80 hover:border-rose-300 dark:hover:border-rose-700',
      accent: 'bg-rose-500',
    },
    purple: {
      iconBg: 'bg-purple-50 text-purple-600 dark:bg-purple-900/30 dark:text-purple-400',
      border: 'border-slate-200 dark:border-slate-700/80 hover:border-purple-300 dark:hover:border-purple-700',
      accent: 'bg-purple-500',
    },
  };

  const theme = colorClasses[color];

  return (
    <div
      className={`relative overflow-hidden bg-white dark:bg-slate-800 p-5 rounded-2xl border ${theme.border} shadow-sm transition-all`}
    >
      <div className={`absolute top-0 left-0 right-0 h-0.5 ${theme.accent} opacity-75`} />

      <div className="flex justify-between items-start gap-3">
        <div className="flex flex-col gap-1.5 min-w-0">
          <p className="text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400 uppercase truncate">
            {title}
          </p>
          <h3 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight tabular-nums truncate">
            {value}
          </h3>
        </div>
        <div className={`p-2.5 rounded-xl shrink-0 ${theme.iconBg}`}>
          <Icon size={20} strokeWidth={2.2} />
        </div>
      </div>

      {trend && (
        <div className="mt-3.5 flex items-center gap-1.5 text-xs font-semibold flex-wrap">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full ${
              trendType === 'up'
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                : trendType === 'down'
                ? 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-700/70 dark:text-slate-300'
            }`}
          >
            {trendType === 'up' && <TrendingUp size={11} strokeWidth={2.5} />}
            {trendType === 'down' && <TrendingDown size={11} strokeWidth={2.5} />}
            {trend}
          </span>
          {trendLabel && (
            <span className="text-slate-500 dark:text-slate-400 font-medium">{trendLabel}</span>
          )}
        </div>
      )}
    </div>
  );
};

export default StatsCard;
