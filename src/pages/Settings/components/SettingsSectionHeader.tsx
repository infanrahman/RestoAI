import React from 'react';
import { Sparkles } from 'lucide-react';

interface SettingsSectionHeaderProps {
 title: string;
 description?: string;
 className?: string;
}

const SettingsSectionHeader: React.FC<SettingsSectionHeaderProps> = ({ title, description, className =""}) => {
 return (
 <div className={`mb-5 md:mb-6 relative ${className}`}>
 <div className="flex items-center gap-3 md:gap-4">
 <div className="h-7 md:h-9 w-1.5 bg-slate-900 dark:bg-white rounded-full shrink-0"/>
 <div className="min-w-0">
 <h2 className="text-xl md:text-2xl lg:text-3xl font-semibold text-slate-900 dark:text-white tracking-tight uppercase leading-tight break-words">{title}</h2>
 {description && (
 <p className="text-[10px] md:text-xs font-bold text-slate-600 dark:text-slate-400 mt-1 md:mt-2 flex items-center gap-1.5 md:gap-2 uppercase tracking-wider">
 <Sparkles size={12} className="md:w-[14px] md:h-[14px] text-amber-500"/>
 {description}
 </p>
)}
 </div>
 </div>
 </div>
);
};

export default SettingsSectionHeader;
