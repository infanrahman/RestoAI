import React, { useState } from 'react';
import { Trash2, Scale, Plus, Minus, Package, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSettings } from '../../../contexts/SettingsContext';

interface CartItemProps {
 item: {
 itemId: string;
 name: string;
 quantity: number;
 price: number;
 total: number;
 unit: string;
 image?: string;
 taxType?: 'inclusive' | 'exclusive';
 trackSerial?: boolean;
 serialNumber?: string;
 selectedVariant?: string;
 selectedModifiers?: string[];
 itemNote?: string;
 };
 onRemove: () => void;
 onUpdateQuantity: (qty: number) => void;
 onUpdatePrice: (price: number) => void;
 onFetchScaleWeight?: () => void;
 onSetSerial?: () => void;
 onCustomize?: () => void;
 onOpenNumpad?: (mode: 'quantity' | 'price') => void;
}

const CartItem: React.FC<CartItemProps> = ({
 item,
 onRemove,
 onUpdateQuantity,
 onUpdatePrice,
 onFetchScaleWeight,
 onSetSerial,
 onCustomize,
 onOpenNumpad
}) => {
 const { t } = useTranslation();
 const { formatCurrency } = useSettings();
 const [isEditingPrice, setIsEditingPrice] = useState(false);
 const [imgError, setImgError] = useState(false);

 const isWeighted = item.unit?.toLowerCase() === 'kg';

 return (
 <div className="group relative bg-white dark:bg-slate-800/80 py-2.5 px-2 rounded-xl border-b last:border-b-0 border-slate-100 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-800 transition-colors">
 <div className="flex items-center justify-between gap-2.5">
 {/* Thumbnail */}
 <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-center shrink-0 overflow-hidden p-1">
 {item.image && !imgError ? (
 <img
 src={item.image}
 alt={item.name}
 className="w-full h-full object-contain"
 onError={() => setImgError(true)}
 />
 ) : (
 <span className="text-xs font-bold text-blue-600 dark:text-blue-400 uppercase">
 {item.name ? item.name.substring(0, 2) : <Package size={16} />}
 </span>
 )}
 </div>

 {/* Item Name & Unit Price */}
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-1.5">
 <h4 className="font-bold text-slate-800 dark:text-slate-100 truncate text-sm leading-tight">
 {item.name}
 </h4>
 {onCustomize && (
 <button
 type="button"
 onClick={onCustomize}
 title="Customize Size / Add-ons"
 className="p-0.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded transition-colors shrink-0"
 >
 <SlidersHorizontal size={12} />
 </button>
 )}
 </div>

 {(item.selectedVariant || (item.selectedModifiers && item.selectedModifiers.length > 0) || item.itemNote) && (
 <div className="flex flex-wrap items-center gap-1 mt-1">
 {item.selectedVariant && (
 <span className="px-1.5 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-300 text-[10px] font-bold">
 {item.selectedVariant}
 </span>
 )}
 {item.selectedModifiers?.map((mod, i) => (
 <span key={i} className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300 text-[10px] font-semibold">
 +{mod}
 </span>
 ))}
 {item.itemNote && (
 <span className="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-[10px] font-medium truncate max-w-[140px]">
 📝 {item.itemNote}
 </span>
 )}
 </div>
 )}

 <div className="flex items-center gap-1.5 mt-0.5">
 {isEditingPrice ? (
 <input
 autoFocus
 type="number"
 value={item.price}
 onBlur={() => setIsEditingPrice(false)}
 onKeyDown={(e) => { if (e.key === 'Enter') setIsEditingPrice(false); }}
 onChange={(e) => onUpdatePrice(parseFloat(e.target.value) || 0)}
 className="w-20 h-6 px-1.5 bg-white dark:bg-slate-900 border border-blue-500 rounded text-xs font-bold outline-none dark:text-white"
 />
 ) : (
 <button
 type="button"
 onClick={() => onOpenNumpad ? onOpenNumpad('price') : setIsEditingPrice(true)}
 title={t('pos.price', 'Click to edit price')}
 className="text-xs text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 font-medium transition-colors"
 >
 {formatCurrency(item.price)}
 </button>
 )}
 {isWeighted && onFetchScaleWeight && (
 <button
 type="button"
 onClick={onFetchScaleWeight}
 className="p-1 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded"
 title="Fetch Weight from Scale"
 >
 <Scale size={12} />
 </button>
 )}
 </div>
 {item.trackSerial && (
 <div className="mt-1">
 <button 
 type="button" 
 onClick={onSetSerial}
 className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${
 item.serialNumber 
 ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 border-emerald-200 dark:border-emerald-500/20' 
 : 'bg-rose-50 dark:bg-rose-500/10 text-rose-600 border-rose-200 dark:border-rose-500/20 animate-pulse'
 }`}
 >
 {item.serialNumber ? `S/N: ${item.serialNumber}` : '⚠️ MISSING SERIAL'}
 </button>
 </div>
 )}
 </div>

 {/* Pill Stepper [- qty +] */}
 <div className="flex items-center bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 rounded-full px-1 py-0.5 shrink-0">
 <button
 type="button"
 disabled={item.trackSerial}
 onClick={() => {
 if (item.quantity <= 1 && !isWeighted) {
 onRemove();
 } else {
 onUpdateQuantity(Math.max(0, Number((item.quantity - (isWeighted ? 0.1 : 1)).toFixed(3))));
 }
 }}
 className="w-6 h-6 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white disabled:opacity-40 transition-colors"
 >
 <Minus size={12} strokeWidth={2.5} />
 </button>
 <input
 type="number"
 value={item.quantity}
 step={isWeighted ? 0.001 : 1}
 disabled={item.trackSerial}
 onClick={() => { if (!item.trackSerial && onOpenNumpad) onOpenNumpad('quantity'); }}
 onChange={(e) => onUpdateQuantity(parseFloat(e.target.value) || 0)}
 className="w-9 text-center bg-transparent text-xs font-bold text-slate-800 dark:text-white outline-none cursor-pointer [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
 />
 <button
 type="button"
 disabled={item.trackSerial}
 onClick={() => onUpdateQuantity(Number((item.quantity + (isWeighted ? 0.1 : 1)).toFixed(3)))}
 className="w-6 h-6 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white disabled:opacity-40 transition-colors"
 >
 <Plus size={12} strokeWidth={2.5} />
 </button>
 </div>

 {/* Line Total */}
 <div className="text-right min-w-[68px] shrink-0">
 <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
 {formatCurrency(item.total)}
 </div>
 </div>

 {/* Trash Icon */}
 <button
 type="button"
 onClick={onRemove}
 className="p-1.5 text-rose-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20 rounded-lg transition-colors shrink-0"
 >
 <Trash2 size={15} />
 </button>
 </div>
 </div>
);
};

export default React.memo(CartItem);
