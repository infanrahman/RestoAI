import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Image,
  Minus,
  Plus,
  Type,
  QrCode,
  Palette,
  RotateCcw,
  FileText,
  Receipt,
  Bold,
  AlignLeft,
} from 'lucide-react';
import clsx from 'clsx';
import SettingsCard from '../../components/SettingsCard';
import type { PrinterConfig, InvoiceBranding } from '../InvoicePrintTab';

interface Props {
  config: PrinterConfig;
  updateConfig: (patch: Partial<PrinterConfig>) => void;
  readOnly?: boolean;
}

const INVOICE_FONTS: Array<{ value: string; label: string; previewFamily: string }> = [
  { value: 'default', label: 'Default (Inter / Monospace)', previewFamily: 'Inter, Arial, sans-serif' },
  { value: 'arial', label: 'Arial (Clean Sans)', previewFamily: 'Arial, Helvetica, sans-serif' },
  { value: 'tahoma', label: 'Tahoma (Best for Arabic + English)', previewFamily: 'Tahoma, Arial, sans-serif' },
  { value: 'verdana', label: 'Verdana (Wide & Clear)', previewFamily: 'Verdana, Geneva, sans-serif' },
  { value: 'segoe', label: 'Segoe UI (Modern Sans)', previewFamily: '"Segoe UI", Roboto, Arial, sans-serif' },
  { value: 'cairo', label: 'Cairo (Arabic Modern)', previewFamily: '"Cairo", Tahoma, Arial, sans-serif' },
  { value: 'georgia', label: 'Georgia (Classic Serif)', previewFamily: 'Georgia, "Times New Roman", serif' },
  { value: 'times', label: 'Times New Roman (Formal Serif)', previewFamily: '"Times New Roman", Times, serif' },
  { value: 'courier', label: 'Courier New (Receipt Monospace)', previewFamily: '"Courier New", Courier, monospace' },
  { value: 'consolas', label: 'Consolas (Crisp Monospace)', previewFamily: 'Consolas, "Courier New", monospace' },
];

const ACCENT_PRESETS = [
  { label: 'Slate', value: '#0f172a' },
  { label: 'Navy', value: '#1e3a8a' },
  { label: 'Emerald', value: '#065f46' },
  { label: 'Charcoal', value: '#18181b' },
  { label: 'Burgundy', value: '#881337' },
];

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

interface ScaleControlProps {
  label: string;
  icon: React.ElementType;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (next: number) => void;
}

const ScaleControl: React.FC<ScaleControlProps> = ({
  label,
  icon: Icon,
  value,
  min,
  max,
  step = 10,
  disabled,
  onChange,
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between">
      <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase flex items-center gap-1.5">
        <Icon size={13} className="text-slate-900 dark:text-white" />
        {label}
      </label>
      <span className="text-xs font-extrabold text-slate-900 dark:text-white">{value}%</span>
    </div>
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - step))}
        disabled={disabled || value <= min}
        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40"
      >
        <Minus size={14} />
      </button>
      <input
        type="range"
        min={min}
        max={max}
        step={5}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="flex-1 accent-slate-900 dark:accent-white"
      />
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + step))}
        disabled={disabled || value >= max}
        className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40"
      >
        <Plus size={14} />
      </button>
    </div>
  </div>
);

const InvoiceBrandingCard: React.FC<Props> = ({ config, updateConfig, readOnly = false }) => {
  const { t } = useTranslation();
  const [previewMode, setPreviewMode] = useState<'thermal' | 'a4'>('thermal');
  const logoUrl = React.useMemo(() => readBusinessLogo(), []);

  const branding: InvoiceBranding = config.branding || {};
  const logoScale = Math.min(300, Math.max(50, Number(branding.logoScale) || 100));
  const textScale = Math.min(180, Math.max(70, Number(branding.textScale) || 100));
  const headingScale = Math.min(180, Math.max(70, Number(branding.headingScale) || 100));
  const qrScale = Math.min(200, Math.max(60, Number(branding.qrScale) || 100));
  const fontFamily = branding.fontFamily || 'default';
  const fontWeight = branding.fontWeight === 'bold' ? 'bold' : 'normal';
  const accentColor = branding.accentColor || '#0f172a';
  const invoiceTitle = branding.invoiceTitle || '';
  const headerNote = branding.headerNote || '';
  const a4FooterText = branding.a4FooterText || '';

  const selectedFont = INVOICE_FONTS.find((f) => f.value === fontFamily) || INVOICE_FONTS[0];

  const updateBranding = (patch: Partial<InvoiceBranding>) => {
    updateConfig({
      branding: {
        ...branding,
        logoScale,
        textScale,
        headingScale,
        qrScale,
        fontFamily,
        fontWeight,
        accentColor,
        invoiceTitle,
        headerNote,
        a4FooterText,
        ...patch,
      },
    });
  };

  const resetDefaults = () => {
    updateConfig({
      branding: {
        logoScale: 100,
        textScale: 100,
        headingScale: 100,
        qrScale: 100,
        fontFamily: 'default',
        fontWeight: 'normal',
        accentColor: '#0f172a',
        invoiceTitle: '',
        headerNote: '',
        a4FooterText: '',
      },
    });
  };

  return (
    <SettingsCard
      title={t('settings.printing.branding_title', 'Invoice & Receipt Customization (Thermal + A4)')}
      description={t(
        'settings.printing.branding_desc',
        'Customize logo size, text & heading size, QR size, font style, colors, and custom text for both Thermal receipts and A4 invoices'
      )}
      icon={Image}
    >
      <div className="p-5 space-y-6">
        {readOnly && (
          <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2">
            {t(
              'settings.printing.branding_set_on_pc',
              'The PC prints the receipts. Change this on the PC. This screen follows the PC.'
            )}
          </p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: Controls */}
          <div className="space-y-5">
            {/* Size Sliders */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800 space-y-4">
              <ScaleControl
                label={t('settings.printing.logo_size', 'Logo Size')}
                icon={Image}
                value={logoScale}
                min={50}
                max={300}
                step={10}
                disabled={readOnly}
                onChange={(v) => updateBranding({ logoScale: v })}
              />
              <ScaleControl
                label={t('settings.printing.text_size', 'Body Text Size')}
                icon={Type}
                value={textScale}
                min={70}
                max={180}
                step={10}
                disabled={readOnly}
                onChange={(v) => updateBranding({ textScale: v })}
              />
              <ScaleControl
                label={t('settings.printing.heading_size', 'Heading & Total Size')}
                icon={Type}
                value={headingScale}
                min={70}
                max={180}
                step={10}
                disabled={readOnly}
                onChange={(v) => updateBranding({ headingScale: v })}
              />
              <ScaleControl
                label={t('settings.printing.qr_size', 'QR Code Size')}
                icon={QrCode}
                value={qrScale}
                min={60}
                max={200}
                step={10}
                disabled={readOnly}
                onChange={(v) => updateBranding({ qrScale: v })}
              />
            </div>

            {/* Font Family & Weight */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase flex items-center gap-1.5 mb-1.5">
                  <Type size={13} />
                  {t('settings.printing.invoice_font', 'Font Style (Text Kind)')}
                </label>
                <select
                  value={fontFamily}
                  disabled={readOnly}
                  onChange={(e) => updateBranding({ fontFamily: e.target.value })}
                  className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5 text-sm dark:text-white"
                >
                  {INVOICE_FONTS.map((font) => (
                    <option key={font.value} value={font.value}>
                      {font.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase flex items-center gap-1.5 mb-1.5">
                  <Bold size={13} />
                  Weight
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['normal', 'bold'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      disabled={readOnly}
                      onClick={() => updateBranding({ fontWeight: w })}
                      className={clsx(
                        'py-2 rounded-xl text-xs font-bold capitalize border transition',
                        fontWeight === w
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-transparent'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      )}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* A4 Accent Color */}
            <div>
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase flex items-center gap-1.5 mb-2">
                <Palette size={13} />
                A4 Accent Color
              </label>
              <div className="flex items-center gap-2 flex-wrap">
                {ACCENT_PRESETS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    disabled={readOnly}
                    onClick={() => updateBranding({ accentColor: preset.value })}
                    className={clsx(
                      'px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition',
                      accentColor.toLowerCase() === preset.value
                        ? 'border-slate-900 dark:border-white bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    )}
                  >
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: preset.value }} />
                    {preset.label}
                  </button>
                ))}
                <input
                  type="color"
                  disabled={readOnly}
                  value={accentColor}
                  onChange={(e) => updateBranding({ accentColor: e.target.value })}
                  title="Custom accent color"
                  className="w-8 h-8 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
            </div>

            {/* Custom Texts */}
            <div className="space-y-3">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase flex items-center gap-1.5">
                <AlignLeft size={13} />
                Custom Invoice Text Overrides (Optional)
              </label>
              <input
                type="text"
                disabled={readOnly}
                value={invoiceTitle}
                onChange={(e) => updateBranding({ invoiceTitle: e.target.value })}
                placeholder="Custom Title (e.g. TAX INVOICE / فاتورة ضريبية)"
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs dark:text-white"
              />
              <input
                type="text"
                disabled={readOnly}
                value={headerNote}
                onChange={(e) => updateBranding({ headerNote: e.target.value })}
                placeholder="Custom Header Note (e.g. Freshly Roasted Daily — Branch 1)"
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs dark:text-white"
              />
              <textarea
                disabled={readOnly}
                value={a4FooterText}
                onChange={(e) => updateBranding({ a4FooterText: e.target.value })}
                rows={2}
                placeholder="Custom A4 Footer Message (default: Thank you for your business!)"
                className="w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs dark:text-white"
              />
            </div>

            {!readOnly && (
              <button
                type="button"
                onClick={resetDefaults}
                className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center gap-1.5"
              >
                <RotateCcw size={13} />
                Reset Customization to Defaults
              </button>
            )}
          </div>

          {/* Right: Live Thermal / A4 Preview */}
          <div className="flex flex-col bg-slate-100 dark:bg-slate-950/70 rounded-2xl border border-slate-200 dark:border-slate-800 p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Live Preview
              </span>
              <div className="inline-flex rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setPreviewMode('thermal')}
                  className={clsx(
                    'px-2.5 py-1 rounded-md flex items-center gap-1 transition',
                    previewMode === 'thermal'
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'text-slate-500'
                  )}
                >
                  <Receipt size={12} /> Thermal
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('a4')}
                  className={clsx(
                    'px-2.5 py-1 rounded-md flex items-center gap-1 transition',
                    previewMode === 'a4'
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                      : 'text-slate-500'
                  )}
                >
                  <FileText size={12} /> A4
                </button>
              </div>
            </div>

            <div className="flex-1 flex items-start justify-center overflow-auto py-2">
              {previewMode === 'thermal' ? (
                <div
                  className="w-[240px] bg-white text-black p-4 rounded-lg shadow border border-slate-200 space-y-2"
                  style={{
                    fontFamily: selectedFont.previewFamily,
                    fontWeight: fontWeight === 'bold' ? 800 : 600,
                    fontSize: `${Math.round(11 * (textScale / 100) * 10) / 10}px`,
                  }}
                >
                  <div className="text-center space-y-1">
                    {logoUrl ? (
                      <img
                        src={logoUrl}
                        alt="Logo"
                        className="mx-auto object-contain"
                        style={{
                          height: Math.round(40 * (logoScale / 100)),
                          maxWidth: '100%',
                        }}
                      />
                    ) : (
                      <div
                        className="mx-auto border border-dashed border-slate-400 flex items-center justify-center text-[10px] text-slate-500"
                        style={{
                          height: Math.round(36 * (logoScale / 100)),
                          width: Math.min(200, Math.round(90 * (logoScale / 100))),
                        }}
                      >
                        [LOGO {logoScale}%]
                      </div>
                    )}
                    <div
                      className="font-extrabold uppercase"
                      style={{ fontSize: `${Math.round(14 * (headingScale / 100))}px` }}
                    >
                      MY CAFE &amp; HOTEL
                    </div>
                    {invoiceTitle && <div className="font-bold uppercase">{invoiceTitle}</div>}
                    {headerNote && <div className="text-slate-600">{headerNote}</div>}
                  </div>
                  <div className="border-t border-dashed border-black pt-2 flex justify-between">
                    <span>Cappuccino ×2</span>
                    <span>36.00</span>
                  </div>
                  <div
                    className="border-y-2 border-dashed border-black py-1.5 flex justify-between font-black"
                    style={{ fontSize: `${Math.round(14 * (headingScale / 100))}px` }}
                  >
                    <span>TOTAL</span>
                    <span>36.00 SAR</span>
                  </div>
                  <div className="flex justify-center pt-1">
                    <div
                      className="border border-slate-400 flex items-center justify-center text-[9px] text-slate-500"
                      style={{
                        width: Math.round(56 * (qrScale / 100)),
                        height: Math.round(56 * (qrScale / 100)),
                      }}
                    >
                      QR
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  className="w-full max-w-[360px] bg-white text-slate-800 p-4 rounded-xl shadow border border-slate-200 space-y-3"
                  style={{
                    fontFamily: selectedFont.previewFamily,
                    fontWeight: fontWeight === 'bold' ? 600 : 400,
                    fontSize: `${Math.round(11 * (textScale / 100) * 10) / 10}px`,
                  }}
                >
                  <div className="flex items-start justify-between border-b border-slate-200 pb-2.5 gap-2">
                    <div>
                      {logoUrl ? (
                        <img
                          src={logoUrl}
                          alt="Logo"
                          className="object-contain"
                          style={{
                            height: Math.round(36 * (logoScale / 100)),
                            maxWidth: 130,
                          }}
                        />
                      ) : (
                        <div
                          className="border border-dashed border-slate-300 flex items-center justify-center text-[9px] text-slate-400 px-2"
                          style={{ height: Math.round(32 * (logoScale / 100)) }}
                        >
                          [LOGO {logoScale}%]
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      <div
                        className="font-extrabold"
                        style={{
                          color: accentColor,
                          fontSize: `${Math.round(14 * (headingScale / 100))}px`,
                        }}
                      >
                        MY CAFE &amp; HOTEL
                      </div>
                      <div className="text-slate-500">VAT: 310122393500003</div>
                    </div>
                  </div>

                  <div className="text-center bg-slate-50 rounded-lg py-1.5 px-2">
                    <div
                      className="font-bold uppercase tracking-wider"
                      style={{
                        color: accentColor,
                        fontSize: `${Math.round(12 * (headingScale / 100))}px`,
                      }}
                    >
                      {invoiceTitle || 'Simplified Tax Invoice'}
                    </div>
                    {headerNote && <div className="text-slate-500 mt-0.5">{headerNote}</div>}
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="flex justify-between bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-500">
                      <span>Item</span>
                      <span>Total</span>
                    </div>
                    <div className="flex justify-between px-2.5 py-1.5 border-t border-slate-100">
                      <span>Cappuccino ×2</span>
                      <span>36.00 SAR</span>
                    </div>
                  </div>

                  <div
                    className="rounded-lg px-3 py-2 text-white font-bold flex justify-between"
                    style={{
                      backgroundColor: accentColor,
                      fontSize: `${Math.round(12 * (headingScale / 100))}px`,
                    }}
                  >
                    <span>Total Due</span>
                    <span>36.00 SAR</span>
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                    <div className="text-slate-500 text-[10px]">
                      {a4FooterText || 'Thank you for your business! / شكراً لتعاملكم معنا'}
                    </div>
                    <div
                      className="border border-slate-300 rounded flex items-center justify-center text-[9px] text-slate-400 shrink-0"
                      style={{
                        width: Math.round(44 * (qrScale / 100)),
                        height: Math.round(44 * (qrScale / 100)),
                      }}
                    >
                      QR
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </SettingsCard>
  );
};

export default InvoiceBrandingCard;
