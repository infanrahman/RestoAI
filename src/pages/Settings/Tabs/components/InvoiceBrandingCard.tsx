import React from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Minus, Plus, Type } from 'lucide-react';
import SettingsCard from '../../components/SettingsCard';
import type { PrinterConfig, InvoiceBranding } from '../InvoicePrintTab';

interface Props {
  config: PrinterConfig;
  updateConfig: (patch: Partial<PrinterConfig>) => void;
  readOnly?: boolean;
}

const INVOICE_FONTS: Array<{ value: string; label: string; previewFamily: string }> = [
  { value: 'default', label: 'Default (Inter / Monospace)', previewFamily: 'Inter, Arial, sans-serif' },
  { value: 'arial', label: 'Arial', previewFamily: 'Arial, Helvetica, sans-serif' },
  { value: 'tahoma', label: 'Tahoma', previewFamily: 'Tahoma, Arial, sans-serif' },
  { value: 'verdana', label: 'Verdana', previewFamily: 'Verdana, Geneva, sans-serif' },
  { value: 'times', label: 'Times New Roman', previewFamily: '"Times New Roman", Times, serif' },
  { value: 'courier', label: 'Courier New (Monospace)', previewFamily: '"Courier New", Courier, monospace' },
];

const MIN_LOGO_SCALE = 50;
const MAX_LOGO_SCALE = 200;
const LOGO_STEP = 10;

const readBusinessLogo = (): string => {
  try {
    const raw = localStorage.getItem('businessDetails');
    const parsed = raw ? JSON.parse(raw) : null;
    const logo = parsed?.logoUrl || parsed?.logo || '';
    return typeof logo === 'string' ? logo : '';
  } catch {
    return '';
  }
};

const InvoiceBrandingCard: React.FC<Props> = ({ config, updateConfig, readOnly = false }) => {
  const { t } = useTranslation();
  const logoUrl = React.useMemo(() => readBusinessLogo(), []);
  const previewLogoHeight = Math.round(40 * (Math.min(MAX_LOGO_SCALE, Math.max(MIN_LOGO_SCALE, Number(config.branding?.logoScale) || 100)) / 100));
  const previewLogoWidth = Math.round(100 * (Math.min(MAX_LOGO_SCALE, Math.max(MIN_LOGO_SCALE, Number(config.branding?.logoScale) || 100)) / 100));
  const branding: InvoiceBranding = config.branding || {};
  const logoScale = Math.min(MAX_LOGO_SCALE, Math.max(MIN_LOGO_SCALE, Number(branding.logoScale) || 100));
  const fontFamily = branding.fontFamily || 'default';
  const selectedFont = INVOICE_FONTS.find(f => f.value === fontFamily) || INVOICE_FONTS[0];

  const updateBranding = (patch: Partial<InvoiceBranding>) => {
    updateConfig({ branding: { ...branding, logoScale, fontFamily, ...patch } });
  };

  const changeLogoScale = (delta: number) => {
    const next = Math.min(MAX_LOGO_SCALE, Math.max(MIN_LOGO_SCALE, logoScale + delta));
    if (next !== logoScale) updateBranding({ logoScale: next });
  };

  return (
    <SettingsCard
      title={t('settings.printing.branding_title', 'Invoice Logo & Font')}
      description={t('settings.printing.branding_desc', 'Change the logo size and the text font on printed invoices and receipts')}
      icon={Image}
    >
      <div className="p-5 space-y-5">
        {readOnly && (
          <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2">
            {t('settings.printing.branding_set_on_pc', 'The PC prints the receipts. Change this on the PC. This screen follows the PC.')}
          </p>
        )}
        {/* Logo size: decrease / increase */}
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase flex items-center gap-2 mb-2">
            <Image size={14} className="text-slate-900 dark:text-white" />
            {t('settings.printing.logo_size', 'Logo Size')}
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => changeLogoScale(-LOGO_STEP)}
              disabled={readOnly || logoScale <= MIN_LOGO_SCALE}
              aria-label={t('settings.printing.logo_smaller', 'Decrease logo size')}
              className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Minus size={18} />
            </button>
            <div className="flex-1 h-10 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-sm font-extrabold text-slate-900 dark:text-white">
              {logoScale}%
            </div>
            <button
              type="button"
              onClick={() => changeLogoScale(LOGO_STEP)}
              disabled={readOnly || logoScale >= MAX_LOGO_SCALE}
              aria-label={t('settings.printing.logo_bigger', 'Increase logo size')}
              className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Plus size={18} />
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
            {t('settings.printing.logo_size_hint', 'Use − and + to make the printed logo smaller or bigger (50% to 200%).')}
          </p>
          <div className="mt-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center min-h-[60px]">
            {logoUrl ? (
              <img
                src={logoUrl}
                alt="Logo preview"
                className="object-contain"
                style={{ height: previewLogoHeight, width: previewLogoWidth, maxWidth: '100%' }}
              />
            ) : (
              <span className="text-[11px] text-slate-400">{t('settings.printing.no_logo_set', 'No business logo set. Add it in Business Profile.')}</span>
            )}
          </div>
        </div>

        {/* Font family */}
        <div>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase flex items-center gap-2 mb-2">
            <Type size={14} className="text-slate-900 dark:text-white" />
            {t('settings.printing.invoice_font', 'Invoice Font')}
          </label>
          <select
            value={fontFamily}
            disabled={readOnly}
            onChange={(e) => updateBranding({ fontFamily: e.target.value })}
            className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg p-2.5 text-sm dark:text-white"
          >
            {INVOICE_FONTS.map(font => (
              <option key={font.value} value={font.value}>{font.label}</option>
            ))}
          </select>
          <div
            className="mt-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-100 text-center"
            style={{ fontFamily: selectedFont.previewFamily }}
          >
            Tax Invoice 123.45 SAR — فاتورة ضريبية
          </div>
        </div>
      </div>
    </SettingsCard>
  );
};

export default InvoiceBrandingCard;
