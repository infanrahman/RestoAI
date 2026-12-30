import React from 'react';
import { useTranslation } from 'react-i18next';
import { FileSpreadsheet, FileText, Loader2, Printer } from 'lucide-react';
import clsx from 'clsx';
import type { ExportFormat } from '../../services/reports/types';

interface ExportMenuProps {
  onExport: (format: ExportFormat) => void;
  busy?: ExportFormat | null;
  disabled?: boolean;
  formats?: ExportFormat[];
  /** `compact` renders icon-only buttons. */
  variant?: 'default' | 'compact';
  className?: string;
}

const META: Record<ExportFormat, { icon: React.ElementType; labelKey: string; fallback: string; tone: string }> = {
  print: { icon: Printer, labelKey: 'common.print', fallback: 'Print', tone: 'text-slate-800 dark:text-white bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700' },
  pdf: { icon: FileText, labelKey: 'reports.export_pdf', fallback: 'PDF', tone: 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/20 hover:bg-rose-500/15' },
  excel: { icon: FileSpreadsheet, labelKey: 'reports.export_excel', fallback: 'Excel', tone: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20 hover:bg-emerald-500/15' },
};

/** Consistent Print / PDF / Excel actions for every report screen. */
const ExportMenu: React.FC<ExportMenuProps> = ({ onExport, busy, disabled, formats = ['print', 'pdf', 'excel'], variant = 'default', className }) => {
  const { t } = useTranslation();
  return (
    <div className={clsx('flex items-center gap-2', className)}>
      {formats.map(f => {
        const { icon: Icon, labelKey, fallback, tone } = META[f];
        const label = t(labelKey, fallback);
        const isBusy = busy === f;
        return (
          <button
            key={f}
            type="button"
            onClick={() => onExport(f)}
            disabled={disabled || !!busy}
            title={label}
            aria-label={label}
            className={clsx(
              'flex items-center gap-2 rounded-xl border font-semibold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
              variant === 'compact' ? 'p-3' : 'px-4 py-3',
              tone,
            )}
          >
            {isBusy ? <Loader2 size={18} className="animate-spin" /> : <Icon size={18} strokeWidth={2.4} />}
            {variant !== 'compact' && <span>{label}</span>}
          </button>
        );
      })}
    </div>
  );
};

export default ExportMenu;
