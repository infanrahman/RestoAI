// Flexible printer slots: each slot connects one Windows printer to one job.
export type PrinterPurpose = 'receipt' | 'kitchen' | 'label' | 'report' | 'other';

export interface PrinterSlot {
  id: string;
  name: string;
  purpose: PrinterPurpose;
  printerName: string; // '' = system default
  paperSize: string;
  copies: number;
  enabled: boolean;
}

const PURPOSES: PrinterPurpose[] = ['receipt', 'kitchen', 'label', 'report', 'other'];

const normalizePurpose = (p: any): PrinterPurpose =>
  PURPOSES.includes(p) ? (p as PrinterPurpose) : 'other';

export const DEFAULT_SLOTS: PrinterSlot[] = [
  { id: 'receipt', name: 'Cashier / Receipt', purpose: 'receipt', printerName: '', paperSize: '80mm', copies: 1, enabled: true },
  { id: 'kitchen', name: 'Kitchen', purpose: 'kitchen', printerName: '', paperSize: '80mm', copies: 1, enabled: false },
  { id: 'label', name: 'Barcode Label', purpose: 'label', printerName: '', paperSize: '58mm', copies: 1, enabled: false },
  { id: 'report', name: 'Reports (A4)', purpose: 'report', printerName: '', paperSize: 'a4', copies: 1, enabled: true },
];

export const buildSlotsFromLegacy = (config: any): PrinterSlot[] => {
  const thermal = config?.thermal || {};
  const regular = config?.regular || {};
  const kitchen = config?.kitchen || {};
  const barcode = config?.barcode || {};
  const isThermal = (config?.printerType || 'thermal') === 'thermal';
  return [
    {
      id: 'receipt',
      name: 'Cashier / Receipt',
      purpose: 'receipt',
      printerName: (isThermal ? thermal.printerName : regular.printerName) || '',
      paperSize: isThermal ? (thermal.paperSize === '58mm' ? '58mm' : '80mm') : 'a4',
      copies: (isThermal ? thermal.copies : regular.copies) || 1,
      enabled: true,
    },
    {
      id: 'kitchen',
      name: 'Kitchen',
      purpose: 'kitchen',
      printerName: kitchen.printerName || '',
      paperSize: kitchen.paperSize === '58mm' ? '58mm' : '80mm',
      copies: kitchen.copies || 1,
      enabled: !!kitchen.enabled,
    },
    {
      id: 'label',
      name: 'Barcode Label',
      purpose: 'label',
      printerName: barcode.printerName || '',
      paperSize: '58mm',
      copies: barcode.copies || 1,
      enabled: !!config?.enableBarcodePrinter,
    },
    {
      id: 'report',
      name: 'Reports (A4)',
      purpose: 'report',
      printerName: regular.printerName || '',
      paperSize: 'a4',
      copies: 1,
      enabled: true,
    },
  ];
};

/** Returns the saved slots, or builds them from the old fixed printer settings. */
export const getPrinterSlots = (config: any): PrinterSlot[] => {
  if (Array.isArray(config?.slots)) {
    return config.slots.map((s: any, i: number) => ({
      id: s.id || `slot-${i}`,
      name: s.name || `Printer ${i + 1}`,
      purpose: normalizePurpose(s.purpose),
      printerName: s.printerName || '',
      paperSize: s.paperSize || '80mm',
      copies: Number(s.copies) || 1,
      enabled: s.enabled !== false,
    }));
  }
  return buildSlotsFromLegacy(config);
};

/** First enabled slot for a job (receipt, kitchen, label, report, other). */
export const getSlotForPurpose = (config: any, purpose: PrinterPurpose): PrinterSlot | undefined =>
  getPrinterSlots(config).find(s => s.purpose === purpose && s.enabled);

/** All enabled slots for a job (for example several kitchen printers). */
export const getSlotsForPurpose = (config: any, purpose: PrinterPurpose): PrinterSlot[] =>
  getPrinterSlots(config).filter(s => s.purpose === purpose && s.enabled);

export const newPrinterSlot = (index: number): PrinterSlot => ({
  id: `slot-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
  name: `Printer ${index}`,
  purpose: 'other',
  printerName: '',
  paperSize: '80mm',
  copies: 1,
  enabled: true,
});

/**
 * Copies slot settings into the old thermal/regular/kitchen/barcode fields,
 * so every print function keeps working with the new slots.
 */
export const applySlotsToLegacy = (config: any) => {
  const slots = getPrinterSlots(config);
  const next: any = { ...config, slots };
  const isThermal = next.printerType !== 'regular';

  const receipt = slots.find(s => s.purpose === 'receipt' && s.enabled) || slots.find(s => s.purpose === 'receipt');
  if (receipt) {
    if (isThermal) {
      const paper = receipt.paperSize === '58mm' ? '58mm' : receipt.paperSize === 'custom' ? 'custom' : '80mm';
      next.thermal = { ...next.thermal, printerName: receipt.printerName || '', copies: receipt.copies || 1, paperSize: paper };
    } else {
      next.regular = { ...next.regular, printerName: receipt.printerName || '', copies: receipt.copies || 1 };
    }
  }

  const kitchenSlots = slots.filter(s => s.purpose === 'kitchen');
  const kitchen = kitchenSlots.find(s => s.enabled);
  next.kitchen = {
    ...next.kitchen,
    enabled: !!kitchen,
    printerName: kitchen?.printerName || '',
    paperSize: kitchen?.paperSize === '58mm' ? '58mm' : '80mm',
    copies: kitchen?.copies || 1,
  };

  const label = slots.find(s => s.purpose === 'label' && s.enabled) || slots.find(s => s.purpose === 'label');
  next.enableBarcodePrinter = !!label?.enabled;
  if (label) {
    next.barcode = { ...next.barcode, printerName: label.printerName || '', copies: label.copies || 1 };
  }

  return next;
};
