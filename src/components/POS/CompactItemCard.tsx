import React from 'react';
import type { Item } from '../../services/db';
import { useSettings } from '../../contexts/SettingsContext';
import { Plus, Package, Star } from 'lucide-react';
import clsx from 'clsx';

interface CompactItemCardProps {
  item: Item;
  onClick: (item: Item) => void;
  onToggleFavorite?: (item: Item, e: React.MouseEvent) => void;
}

const CompactItemCard: React.FC<CompactItemCardProps> = ({ item, onClick, onToggleFavorite }) => {
  const { settings, formatCurrency } = useSettings();
  const isOutOfStock = !settings.cafeMode && (item.stock || 0) <= 0;
  const isLowStock = !settings.cafeMode && !isOutOfStock && (item.stock || 0) <= (item.minStock || 5);

  return (
    <button type="button"
      onClick={() => onClick(item)} 
      className="bg-white dark:bg-slate-800 p-2.5 sm:p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 text-left flex flex-col justify-between h-full w-full group relative overflow-hidden transition-all duration-200 hover:border-blue-500/50 dark:hover:border-blue-400/50 shadow-sm hover:shadow-md hover:-translate-y-0.5 active:translate-y-0"
    >
      {/* Visual Placeholder Top Area */}
      <div className="w-full aspect-[4/3] bg-slate-50/80 dark:bg-slate-900/50 rounded-xl relative flex items-center justify-center mb-2 sm:mb-3 group-hover:bg-blue-50/50 dark:group-hover:bg-blue-950/20 transition-colors">
        {onToggleFavorite && (
          <span
            role="button"
            tabIndex={-1}
            onClick={(e) => onToggleFavorite(item, e)}
            title={item.isFavorite ? 'Remove from Favorites' : 'Pin to Favorites'}
            className={clsx(
              "absolute top-1.5 right-1.5 z-10 w-6 h-6 rounded-full flex items-center justify-center transition-all",
              item.isFavorite
                ? "bg-amber-400/20 text-amber-500 opacity-100"
                : "bg-white/80 dark:bg-slate-800/80 text-slate-300 hover:text-amber-400 opacity-0 group-hover:opacity-100"
            )}
          >
            <Star size={13} className={clsx(item.isFavorite && "fill-amber-400")} />
          </span>
        )}
        <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-white dark:bg-slate-800 shadow-sm flex items-center justify-center text-blue-600 dark:text-blue-400 font-bold text-base sm:text-lg uppercase">
          {item.name ? item.name.substring(0, 2) : <Package size={20} />}
        </div>
      </div>

      <div className="w-full flex-1 flex flex-col justify-between min-w-0">
        <div>
          <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-white line-clamp-1 leading-snug group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
            {item.name}
          </h3>
          {item.arabicName && (
            <p className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-semibold line-clamp-1" dir="rtl">{item.arabicName}</p>
          )}
        </div>

        <div className="mt-2 flex items-end justify-between gap-1.5 sm:gap-2">
          <div className="flex flex-col min-w-0">
            <span className="font-extrabold text-xs sm:text-base text-slate-900 dark:text-white tracking-tight leading-none truncate">
              {formatCurrency(item.salePrice)}
            </span>
            <div className="mt-1 sm:mt-1.5 flex items-center gap-1 sm:gap-1.5">
              <div className={clsx(
                "w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shrink-0", 
                isOutOfStock ? 'bg-rose-500' : 
                isLowStock ? 'bg-amber-500' : 
                'bg-emerald-500'
              )} />
              <span className={clsx(
                "text-[10px] sm:text-[11px] font-semibold truncate",
                isOutOfStock ? 'text-rose-500' : 
                isLowStock ? 'text-amber-600 dark:text-amber-400' : 
                'text-emerald-600 dark:text-emerald-400'
              )}>
                {isOutOfStock ? 'Out of Stock' : isLowStock ? `Low (${item.stock})` : 'In Stock'}
              </span>
            </div>
          </div>

          <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-blue-600 group-hover:bg-blue-700 text-white flex items-center justify-center shrink-0 shadow-sm shadow-blue-600/20 group-active:scale-90 transition-all">
            <Plus size={15} strokeWidth={2.5} />
          </div>
        </div>
      </div>
    </button>
  );
};

export default React.memo(CompactItemCard);
