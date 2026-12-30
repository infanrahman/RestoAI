import React from 'react';
import { useTranslation } from 'react-i18next';
import { Printer, Plus, Trash2, Copy } from 'lucide-react';
import SettingsCard from '../../components/SettingsCard';
import type { PrinterConfig } from '../InvoicePrintTab';
import type { PrinterSlot, PrinterPurpose } from '../../../../services/printerSlots';

interface Props {
  config: PrinterConfig;
  updateConfig: (patch: Partial<PrinterConfig>) => void;
  printers: any[];
}

const PrinterSlotsCard: React.FC<Props> = ({ config, updateConfig, printers }) => {
  const { t } = useTranslation();
  const slots = config.slots || [];
  const isThermal = config.printerType !== 'regular';

  const purposeLabel = (p: PrinterPurpose) => {
    switch (p) {
      case 'receipt': return t('settings.printing.purpose_receipt', 'Receipt / Invoice');
      case 'kitchen': return t('settings.printing.purpose_kitchen', 'Kitchen Ticket');
      case 'label': return t('settings.printing.purpose_label', 'Barcode Label');
      case 'report': return t('settings.printing.purpose_report', 'Reports (A4)');
      default: return t('settings.printing.purpose_other', 'Other / Spare');
    }
  };

  const paperOptions = (slot: PrinterSlot): string[] => {
    if (slot.purpose === 'receipt') return isThermal ? ['80mm', '58mm'] : ['a4', 'a5'];
    if (slot.purpose === 'kitchen') return ['80mm', '58mm'];
    if (slot.purpose === 'report') return ['a4', 'a5'];
    if (slot.purpose === 'label') return [];
    return ['80mm', '58mm', 'a4', 'a5'];
  };

  const updateSlot = (id: string, patch: Partial<PrinterSlot>) => {
    updateConfig({ slots: slots.map(s => (s.id === id ? { ...s, ...patch } : s)) });
  };

  const addSlot = () => {
    // Reuse the first free default slot, otherwise add a new spare slot.
    const defaults = ['kitchen', 'label', 'report'];
    const freeId = defaults.find(d => !slots.some(s => s.id === d));
    if (freeId) {
      const presets: Record<string, PrinterSlot> = {
        kitchen: { id: 'kitchen', name: 'Kitchen', purpose: 'kitchen', printerName: '', paperSize: '80mm', copies: 1, enabled: true },
        label: { id: 'label', name: 'Barcode Label', purpose: 'label', printerName: '', paperSize: '58mm', copies: 1, enabled: true },
        report: { id: 'report', name: 'Reports (A4)', purpose: 'report', printerName: '', paperSize: 'a4', copies: 1, enabled: true },
      };
      updateConfig({ slots: [...slots, presets[freeId]] });
      return;
    }
    updateConfig({
      slots: [
        ...slots,
        {
          id: `slot-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          name: `Printer ${slots.length + 1}`,
          purpose: 'other',
          printerName: '',
          paperSize: '80mm',
          copies: 1,
          enabled: true,
        },
      ],
    });
  };

  const removeSlot = (id: string) => {
    updateConfig({ slots: slots.filter(s => s.id !== id) });
  };

  return (
    <SettingsCard
      title={t('settings.printing.slots_title', 'Printer Slots')}
      description={t('settings.printing.slots_desc', 'Add one slot for each printer and choose what it prints')}
      icon={Printer}
    >
      <div className="space-y-4">
        {slots.map((slot, index) => {
          const options = paperOptions(slot);
          const paperValue = options.length ? (options.includes(slot.paperSize) ? slot.paperSize : options[0]) : '';
          const canRemove = slot.purpose !== 'receipt' && slot.id !== 'receipt';
          const canToggle = slot.purpose === 'kitchen' || slot.purpose === 'label' || slot.purpose === 'other';
          return (
            <div
              key={slot.id}
              className={`rounded-2xl border p-4 ${slot.enabled ? 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700' : 'bg-slate-50/50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-700 opacity-70'}`}
            >
              <div className="flex items-center gap-2 mb-3">
                <div className="flex items-center justify-center w-7 h-7 rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-bold shrink-0">
                  {index + 1}
                </div>
                <input
                  type="text"
                  value={slot.name}
                  onChange={(e) => updateSlot(slot.id, { name: e.target.value })}
                  placeholder={t('settings.printing.slot_name', 'Slot name')}
                  className="flex-1 min-w-0 bg-transparent border border-transparent hover:border-slate-200 dark:hover:border-slate-600 focus:border-slate-300 dark:focus:border-slate-500 rounded-lg px-2 py-1.5 text-sm font-bold text-slate-900 dark:text-white outline-none"
                />
                {canToggle && (
                  <label className="relative inline-flex items-center cursor-pointer shrink-0" title={t('settings.printing.slot_enabled', 'Use this slot')}>
                    <input
                      type="checkbox"
                      checked={slot.enabled}
                      onChange={(e) => updateSlot(slot.id, { enabled: e.target.checked })}
                      className="sr-only peer"
                    />
                    <div className="w-10 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after: dark:border-slate-600 peer-checked:bg-slate-900 dark:peer-checked:bg-white"></div>
                  </label>
                )}
                {canRemove && (
                  <button
                    type="button"
                    onClick={() => removeSlot(slot.id)}
                    title={t('settings.printing.slot_remove', 'Remove slot')}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 shrink-0"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                    {t('settings.printing.slot_purpose', 'Used for')}
                  </label>
                  <select
                    value={slot.purpose}
                    disabled={slot.purpose === 'receipt'}
                    onChange={(e) => {
                      const purpose = e.target.value as PrinterPurpose;
                      const nextOptions = purpose === 'kitchen' ? ['80mm', '58mm']
                        : purpose === 'report' ? ['a4', 'a5']
                        : purpose === 'label' ? []
                        : purpose === 'receipt' ? (isThermal ? ['80mm', '58mm'] : ['a4', 'a5'])
                        : ['80mm', '58mm', 'a4', 'a5'];
                      const paperSize = nextOptions.length && !nextOptions.includes(slot.paperSize) ? nextOptions[0] : slot.paperSize;
                      updateSlot(slot.id, {
                        purpose,
                        paperSize,
                        enabled: purpose === 'receipt' || purpose === 'report' ? true : slot.enabled,
                      });
                    }}
                    className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 rounded-lg px-3 py-2 text-sm dark:text-white disabled:opacity-70"
                  >
                    <option value="receipt">{purposeLabel('receipt')}</option>
                    <option value="kitchen">{purposeLabel('kitchen')}</option>
                    <option value="label">{purposeLabel('label')}</option>
                    <option value="report">{purposeLabel('report')}</option>
                    <option value="other">{purposeLabel('other')}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                    {t('settings.printing.device_label', 'Printer Device')}
                  </label>
                  <select
                    value={slot.printerName}
                    onChange={(e) => updateSlot(slot.id, { printerName: e.target.value })}
                    className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 rounded-lg px-3 py-2 text-sm dark:text-white"
                  >
                    <option value="">{t('settings.printing.system_default', 'System Default')}</option>
                    {slot.printerName && !printers.some((p) => p.name === slot.printerName) && (
                      <option value={slot.printerName}>{slot.printerName}</option>
                    )}
                    {printers.map((p, idx) => (
                      <option key={idx} value={p.name}>{p.name}</option>
                    ))}
                  </select>
                </div>

                {options.length > 0 && (
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                      {t('settings.printing.paper_size', 'Paper Size')}
                    </label>
                    <select
                      value={paperValue}
                      onChange={(e) => updateSlot(slot.id, { paperSize: e.target.value })}
                      className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 rounded-lg px-3 py-2 text-sm dark:text-white"
                    >
                      {options.map((o) => (
                        <option key={o} value={o}>{o === 'a4' ? 'A4' : o === 'a5' ? 'A5' : o.toUpperCase()}</option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                    <Copy size={12} />
                    {t('settings.printing.copies_label', 'Print Copies')}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={slot.copies}
                    onChange={(e) => updateSlot(slot.id, { copies: parseInt(e.target.value) || 1 })}
                    className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-600 rounded-lg px-3 py-2 text-sm dark:text-white text-center font-bold"
                  />
                </div>
              </div>

              {slot.purpose === 'label' && (
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                  {t('settings.printing.slot_label_note', 'Label size and barcode options are in the Barcode & Label card below.')}
                </p>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={addSlot}
          className="w-full flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-2xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <Plus size={18} />
          {t('settings.printing.add_slot', 'Add Printer Slot')}
        </button>
      </div>
    </SettingsCard>
  );
};

export default PrinterSlotsCard;
