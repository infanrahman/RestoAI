import React from 'react';
import type { Item } from '../../services/db';
import { useSettings } from '../../contexts/SettingsContext';
import { ImageOff, Plus, Star } from 'lucide-react';
import clsx from 'clsx';

interface ItemCardProps {
 item: Item;
 onClick: (item: Item) => void;
 onToggleFavorite?: (item: Item, e: React.MouseEvent) => void;
}

const ItemCard: React.FC<ItemCardProps> = ({ item, onClick, onToggleFavorite }) => {
 const { settings, formatCurrency } = useSettings();
 const [failedImage, setFailedImage] = React.useState<string | null>(null);
 const imgError = !!item.image && failedImage === item.image;

 const isOutOfStock = !settings.cafeMode && (item.stock || 0) <= 0;
 const isLowStock = !settings.cafeMode && !isOutOfStock && (item.stock || 0) <= (item.minStock || 5);

 return (
 <button type="button"
 onClick={() => onClick(item)}
 className="group relative bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 hover:border-blue-500/50 dark:hover:border-blue-400/50 shadow-sm hover:shadow-md p-2.5 sm:p-3.5 flex flex-col justify-between h-full w-full transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 text-left"
 >
 {/* Image Section */}
 <div className="w-full aspect-[4/3] bg-slate-50/70 dark:bg-slate-900/50 rounded-xl relative overflow-hidden shrink-0 flex items-center justify-center p-1.5 sm:p-2 mb-2 sm:mb-3">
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
 {item.image && !imgError ? (
 <img
 src={item.image}
 alt={item.name}
 className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-300 ease-out drop-shadow-sm"
 onError={() => setFailedImage(item.image ?? null)}
 />
) : (
 <div className="w-full h-full flex items-center justify-center">
 <ImageOff size={28} className="text-slate-300 dark:text-slate-600"/>
 </div>
)}
 </div>

 {/* Details Section */}
 <div className="flex-1 flex flex-col justify-between min-w-0 w-full">
 <div>
 <h3 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-white line-clamp-1 leading-snug group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
 {item.name}
 </h3>
 {item.arabicName && (
 <div className="text-[10px] sm:text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1 font-arabic font-semibold" dir="rtl">{item.arabicName}</div>
)}
 </div>
 
 <div className="mt-2 flex items-end justify-between gap-1.5 sm:gap-2">
 <div className="flex flex-col min-w-0">
 <span className="text-xs sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
 {formatCurrency(item.salePrice)}
 </span>
 <div className="flex items-center gap-1 sm:gap-1.5 mt-0.5 sm:mt-1">
 <span className={clsx(
 "w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shrink-0",
 isOutOfStock ? "bg-rose-500" : isLowStock ? "bg-amber-500" : "bg-emerald-500"
 )} />
 <span className={clsx(
 "text-[10px] sm:text-[11px] font-semibold truncate",
 isOutOfStock ? "text-rose-500" : isLowStock ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"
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

export default React.memo(ItemCard);
