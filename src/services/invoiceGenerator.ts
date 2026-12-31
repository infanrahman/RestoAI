import { format } from 'date-fns';
import QRCode from 'qrcode';
import { generateZatcaQR, formatZatcaDate } from './zatca';
import type { Invoice, Purchase } from './db';
import { printContent } from './printerService';
import { getPrinterSlots, getSlotForPurpose } from './printerSlots';
import JsBarcode from 'jsbarcode';
import { Capacitor } from '@capacitor/core';

export interface BusinessDetails {
 name: string;
 address: string;
 phone: string;
 email: string;
 gstin?: string; // VAT/GST/Tax ID
 logoUrl?: string; // Base64
 country?: string;
 taxName?: string; // 'VAT' | 'GST'
 taxRate?: number; // Added for passing rate
 crNo?: string; // Commercial Registration
 pincode?: string;
 vatNo?: string; // Backup for gstin
 primaryTitle?: string;
 secondaryTitle?: string;
}

// --- Branding options (logo size, text sizes, font, colors & custom texts) from Settings > Invoice & Print ---
export const INVOICE_FONT_STACKS: Record<string, string> = {
 arial: "Arial, 'Helvetica Neue', Helvetica, sans-serif",
 tahoma: "Tahoma, Arial, sans-serif",
 verdana: "Verdana, Geneva, sans-serif",
 segoe: "'Segoe UI', Roboto, Arial, sans-serif",
 cairo: "'Cairo', 'Tahoma', 'Segoe UI', Arial, sans-serif",
 georgia: "Georgia, 'Times New Roman', serif",
 times: "'Times New Roman', Times, serif",
 courier: "'Courier New', Courier, monospace",
 consolas: "Consolas, 'Courier New', monospace",
};

const clampScale = (val: any, min: number, max: number, fallback: number = 100) =>
 Math.min(max, Math.max(min, Number(val) || fallback)) / 100;

const escapeHtmlSafe = (val: string) =>
 val.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Logo scale, text/heading/QR scales, font stack, weight, accent color & custom text overrides. */
export const getInvoiceBranding = (fullConfig: any) => {
 const b = fullConfig?.branding || {};
 const scale = clampScale(b.logoScale, 50, 300, 100);
 const textScale = clampScale(b.textScale, 70, 180, 100);
 const headingScale = clampScale(b.headingScale, 70, 180, 100);
 const qrScale = clampScale(b.qrScale, 60, 200, 100);
 const fontKey = String(b.fontFamily || 'default');
 const fontWeight: 'normal' | 'bold' = b.fontWeight === 'bold' ? 'bold' : 'normal';
 const accentColor = typeof b.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.accentColor)
 ? b.accentColor
 : '#0f172a';
 const invoiceTitle = typeof b.invoiceTitle === 'string' ? b.invoiceTitle.trim() : '';
 const headerNote = typeof b.headerNote === 'string' ? b.headerNote.trim() : '';
 const a4FooterText = typeof b.a4FooterText === 'string' ? b.a4FooterText.trim() : '';
 return {
 scale,
 textScale,
 headingScale,
 qrScale,
 fontKey,
 fontStack: INVOICE_FONT_STACKS[fontKey] || null,
 fontWeight,
 accentColor,
 invoiceTitle,
 headerNote,
 a4FooterText,
 };
};

// --- HTML GENERATOR ---
export const getInvoiceHTML = async (
  invoice: Invoice,
  businessRaw: BusinessDetails | null,
  qrCodeOverride?: string,
  settingsOverride?: { currency?: string; decimals?: number; dateFormat?: string },
  printerConfigOverride?: Record<string, any>
): Promise<string | null> => {

 // Safety Fallback for Business Details
 const business: BusinessDetails = businessRaw || {
 name: '',
 address: '',
 phone: '',
 email: '',
 gstin: '',
 country: ''
 };

 // Generate Barcode for Sales Orders
 let barcodeImg = '';
 if (invoice.type === 'order') {
   try {
     const canvas = document.createElement('canvas');
     JsBarcode(canvas, invoice.invoiceNumber, {
       format: "CODE128",
       displayValue: true,
       fontSize: 14,
       margin: 5,
       width: 1.8,
       height: 40
     });
     barcodeImg = canvas.toDataURL('image/png');
   } catch (e) {
     console.error("Barcode generation failed for A4 invoice", e);
   }
 }

  // 1. Load Settings — accept caller-provided overrides to avoid localStorage divergence,
  // fall back to localStorage for backward-compatible callers that don't pass settings.
  const savedConfig = printerConfigOverride ?? (localStorage.getItem('printerConfig') ? JSON.parse(localStorage.getItem('printerConfig')!) : {});
  
  const fullConfig = savedConfig;

  const branding = getInvoiceBranding(fullConfig);
  const a4FontStack = branding.fontStack || "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
  const a4LogoHeight = Math.round(80 * branding.scale);
  const a4LogoWidth = Math.round(200 * branding.scale);
  const a4QrSize = Math.round(140 * branding.qrScale);
  const a4Px = (base: number, mult: number = branding.textScale) => `${Math.round(base * mult * 10) / 10}px`;
  const a4BodyWeight = branding.fontWeight === 'bold' ? '600' : '400';

  const config = fullConfig.regular || {};
  // const pageSize = config.pageSize || fullConfig.pageSize || 'a4';
  // const orientation = config.orientation || 'portrait';

  // Global Settings
  const printCompanyName = fullConfig.printCompanyName ?? true;
  const printLanguage = fullConfig.printLanguage || 'english';
  const showTerms = fullConfig.showTerms || false;
  const termsContent = fullConfig.termsContent || '';


  // Parse App Settings for Formatting — use caller-provided override when available
  const savedAppSettingsRaw = localStorage.getItem('appSettings');
  const savedAppSettingsParsed = savedAppSettingsRaw ? JSON.parse(savedAppSettingsRaw) : { currency: '$', decimals: 2, dateFormat: 'dd/MM/yyyy' };
  const appSettings = settingsOverride ? { ...savedAppSettingsParsed, ...settingsOverride } : savedAppSettingsParsed;

  // Helper Formatters (H10 & H11 Fix)
  const formatCurrency = (amount: any) => {
    const val = Number(amount);
    const num = isNaN(val) ? 0 : val;
    return (appSettings.currency || '$') + num.toFixed(appSettings.decimals ?? 2);
  };
  const formatDate = (date: any) => {
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return '---';
      return format(d, (appSettings.dateFormat || 'dd/MM/yyyy') + ' hh:mm a');
    } catch {
      return '---';
    }
  };


 // If Thermal, we actually usually delegate, but if we need HTML for download, we generate it.
 // Ideally we should have a thermal-specific HTML generator, but for now we'll use a standard one
 // or return null if we want to force native thermal handling (which we might not want for download).

 const isBilingual = printLanguage === 'bilingual';
 const isRtl = printLanguage === 'arabic' || printLanguage === 'ar';
 const tLabel = (en: string, ar: string) => isBilingual ?`${en} / <span class="ar">${ar}</span>`: (isRtl ? ar : en);

 const appliedTaxRate = invoice.taxRate ?? (business.taxRate || 15);

 const getOrderTypeLabel = (type: string, tFunc: (en: string, ar: string) => string) => {
 if (appSettings.customOrderTypes?.[type]) return appSettings.customOrderTypes[type].label;
 return type === 'dine_in' ? tFunc('DINE-IN', 'محلي') : type === 'parcel' ? tFunc('PARCEL', 'سفري') : type === 'pickup' ? tFunc('PICKUP', 'استلام') : tFunc('DELIVERY', 'توصيل');
 };

 // Logic to toggle VAT columns
 const showVatColumn = invoice.taxAmount > 0;

 // Calculations
 const displayBase = invoice.subTotal;
 const displayTax = invoice.taxAmount;
 const displayNet = invoice.grandTotal;

 // QR Code
 let qrImg = '';
 // Consolidate all possible VAT fields
 const vatNumberRaw = business.gstin || business.vatNo || (business as any).vat || (business as any).taxRegNo || '';
 const vatNumber = vatNumberRaw.trim();

 // Phase 2 Check
 const zatcaConfig = (window.electron && window.electron.zatca)
 ? await window.electron.zatca.getConfig()
 : JSON.parse(localStorage.getItem('zatca_config') || 'null');
 const isZatcaPhase2 = zatcaConfig && zatcaConfig.status === 'LIVE' && zatcaConfig.privateKey;

 const isOrder = invoice.type === 'order';

 if (vatNumber && showVatColumn && !isOrder) {
 try {
 if (qrCodeOverride) {
 qrImg = qrCodeOverride;
 } else if (isZatcaPhase2) {
 try {
 // Cache the import or use pre-loaded if possible
 const { generateZatcaXML } = await import('./zatcaXml');
 const isLive = zatcaConfig.status === 'LIVE';
 const activeCsid = isLive ? zatcaConfig.productionCsid : zatcaConfig.complianceCsid;
 const { qr } = await generateZatcaXML(
 invoice, 
 { ...business, gstin: vatNumber }, 
 zatcaConfig.privateKey,
 activeCsid || '',
 invoice.zatcaHash || undefined // Pass stored hash if available
);

 // Use top-level QRCode import
 qrImg = await QRCode.toDataURL(qr);
 } catch (ph2Error) {
 console.error("ZATCA Phase 2 QR Generation Failed, falling back to Phase 1:", ph2Error);
 // Standard Fallback (Phase 1)
 qrImg = await generateZatcaQR(
 business.name,
 vatNumber,
 formatZatcaDate(new Date(invoice.createdAt)),
 invoice.grandTotal.toFixed(2),
 invoice.taxAmount.toFixed(2)
);
 }
 } else {
 // Phase 1 (Standard)
 qrImg = await generateZatcaQR(
 business.name,
 vatNumber,
 formatZatcaDate(new Date(invoice.createdAt)),
 invoice.grandTotal.toFixed(2),
 invoice.taxAmount.toFixed(2)
);
 }
 } catch (e) {
 console.error("QR Generation Failed Completely", e);
 }
 }

 return `
  <!DOCTYPE html>
  <html>
  <head>
  <meta charset="UTF-8">
  <style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
  @media print {
  @page { size: ${config.pageSize === 'letter' ? 'Letter' : 'A4'} ${config.orientation === 'landscape' ? 'landscape' : 'portrait'}; margin: 0; }
  body { margin: 10mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  * { text-shadow: none !important; box-shadow: none !important; }
  body, .invoice-table th, .invoice-table td, .total-row, .footer, .terms { background-color: white !important; color: black !important; }
  .invoice-table th { border-bottom: 2px solid black !important; font-weight: 800 !important; background: #f8fafc !important; color: #0f172a !important; }
  .invoice-table td { border-bottom: 1px solid #e2e8f0 !important; }
  .total-row.final { border: 2px solid black !important; background: #f1f5f9 !important; color: black !important; }
  }
  body { font-family: ${a4FontStack}; font-weight: ${a4BodyWeight}; color: #334155; background: #fff; padding: 30px; max-width: 800px; margin: 0 auto; line-height: 1.5; }
  .ar { font-family: 'Tahoma', sans-serif; direction: rtl; }
  .inv-header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #cbd5e1; padding-bottom: 20px; margin-bottom: 20px; }
  .inv-header .logo img { height: ${a4LogoHeight}px; width: ${a4LogoWidth}px; max-width: ${a4LogoWidth}px; object-fit: contain; }
  .inv-header .company { text-align: right; }
  .inv-header .primary-title { font-size: ${a4Px(26, branding.headingScale)}; font-weight: 800; color: ${branding.accentColor}; margin-bottom: 4px; letter-spacing: -0.5px; }
  .inv-header .secondary-title { font-size: ${a4Px(16, branding.headingScale)}; font-weight: 600; color: #64748b; margin-bottom: 4px; }
  .inv-header .company-name { font-size: ${a4Px(22, branding.headingScale)}; font-weight: 800; color: ${branding.accentColor}; margin-bottom: 4px; }
  .inv-header .company div { font-size: ${a4Px(13)}; color: #64748b; line-height: 1.6; }
  .inv-header .company strong { color: #334155; }
  .inv-title { text-align: center; padding: 12px 0; margin-bottom: 25px; border-bottom: 1px solid #e2e8f0; background: #f8fafc; border-radius: 8px; }
  .inv-title h2 { margin: 0; font-size: ${a4Px(18, branding.headingScale)}; font-weight: 700; color: ${branding.accentColor}; letter-spacing: 1.5px; text-transform: uppercase; }
  .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 30px; }
  .meta-box { border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; background: #ffffff; box-shadow: 0 1px 3px rgba(0,0,0,0.02); }
  .meta-box .title { font-size: ${a4Px(11)}; text-transform: uppercase; font-weight: 700; color: #64748b; margin-bottom: 12px; letter-spacing: 0.8px; border-bottom: 1px solid #f1f5f9; padding-bottom: 8px; }
  .meta-row { display: flex; justify-content: space-between; margin-bottom: 6px; font-size: ${a4Px(13)}; color: #475569; }
  .meta-row strong { color: #0f172a; font-weight: 600; }
  .invoice-table { width: 100%; border-collapse: separate; border-spacing: 0; margin-bottom: 30px; border-radius: 8px; overflow: hidden; border: 1px solid #e2e8f0; }
  .invoice-table th { background: #f8fafc; color: #475569; text-align: left; padding: 12px 16px; font-size: ${a4Px(12)}; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #e2e8f0; }
  .invoice-table th.right { text-align: right; }
  .invoice-table td { padding: 12px 16px; border-bottom: 1px solid #f1f5f9; font-size: ${a4Px(13.5)}; color: #334155; }
  .invoice-table td.right { text-align: right; }
  .invoice-table tbody tr:last-child td { border-bottom: none; }
  .invoice-table tbody tr:hover td { background: #f8fafc; }
  .totals-container { display: flex; justify-content: flex-end; margin-bottom: 30px; }
  .totals-box { width: 320px; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; padding: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.02); }
  .total-row { display: flex; justify-content: space-between; padding: 8px 0; font-size: ${a4Px(13.5)}; color: #475569; }
  .total-row.final { background: ${branding.accentColor}; color: #fff; font-weight: 700; font-size: ${a4Px(16, branding.headingScale)}; padding: 16px; border-radius: 8px; margin-top: 12px; align-items: center; }
  .total-row.discount { color: #ef4444; }
  .footer { margin-top: 40px; text-align: center; font-size: ${a4Px(13)}; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 20px; }
  .terms { background: #f8fafc; padding: 16px; border-radius: 8px; font-size: ${a4Px(12)}; color: #64748b; margin-top: 24px; border: 1px solid #e2e8f0; line-height: 1.6; }
  .qr-section { text-align: center; margin-top: 20px; }
  .qr-section img { width: ${a4QrSize}px; height: ${a4QrSize}px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 8px; background: #fff; box-shadow: 0 2px 4px rgba(0,0,0,0.05); }
  .bilingual-text { display: flex; align-items: baseline; gap: 5px; }
  </style>
 </head>
 <body>
 <!-- HEADER -->
 <div class="inv-header">
 <div class="logo">
 ${business.logoUrl ?`<img src="${business.logoUrl}"/>`: ''}
 </div>
 <div class="company">
    ${business.primaryTitle ? `<div class="primary-title">${business.primaryTitle}</div>` : ''}
    ${business.secondaryTitle ? `<div class="secondary-title">${business.secondaryTitle}</div>` : ''}
    ${printCompanyName && business.name ? `<div class="company-name">${business.name}</div>` : ''}
    ${business.address || business.pincode ? `<div>${business.address}${business.pincode ? ` - ${business.pincode}` : ''}</div>` : ''}
    ${business.phone ? `<div>${tLabel('Tel', 'هاتف')}: ${business.phone}</div>` : ''}
    ${business.email ? `<div>${tLabel('Email', 'بريد')}: ${business.email}</div>` : ''}
    ${vatNumber && vatNumber.trim() ? `<div><strong>${tLabel('VAT Reg No', 'الرقم الضريبي')}: ${vatNumber.trim()}</strong></div>` : ''}
    ${business.crNo ? `<div>${tLabel('CR No', 'سجل تجاري')}: ${business.crNo}</div>` : ''}
 </div>
 </div>

 <!-- INVOICE TITLE (ZATCA Mandatory) -->
 <div class="inv-title">
 <h2>${branding.invoiceTitle ? escapeHtmlSafe(branding.invoiceTitle) : (invoice.type === 'order' ? tLabel('SALES ORDER / PENDING', 'امر بيع / معلق') : tLabel('Simplified Tax Invoice', 'فاتورة ضريبية مبسطة'))}</h2>
 ${branding.headerNote ? `<div style="margin-top: 4px; font-size: ${a4Px(12)}; color: #64748b;">${escapeHtmlSafe(branding.headerNote)}</div>` : ''}
 </div>

 <!-- META -->
 <div class="meta-grid">
 <div class="meta-box">
 <div class="title">${tLabel('Invoice Details', 'تفاصيل الفاتورة')}</div>
 <div class="meta-row">
 <span>${tLabel('Invoice No', 'رقم الفاتورة')}</span>
 <strong>${invoice.invoiceNumber || invoice.id || '-'}</strong>
 </div>
 ${invoice.tokenNumber ?`
 <div style="text-align: center; margin: 10px 0;">
 <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; color: #1e40af;">${tLabel('Token Number', 'رقم الطلب')}</div>
 <div style="font-size: 32px; font-weight: 900; color: #1e40af;">#${invoice.tokenNumber}</div>
 </div>`: ''}
 <div class="meta-row">
 <span>${tLabel('Date & Time', 'التاريخ والوقت')}</span>
 <span>${formatDate(invoice.createdAt)}</span>
 </div>
  ${invoice.orderType ?`<div class="meta-row">
  <span>${tLabel('Order Type', 'نوع الطلب')}</span>
  <strong>${getOrderTypeLabel(invoice.orderType, tLabel)}${(invoice as any).tableNumber ? ` — ${(invoice as any).tableNumber}` : ''}</strong>
  </div>`: ''}
 <div class="meta-row">
 <span>${tLabel('Payment', 'طريقة الدفع')}</span>
 <span style="text-transform:uppercase">${invoice.paymentMode}</span>
 </div>
 ${invoice.dueDate ? `<div class="meta-row">
 <span>${tLabel('Due Date', 'تاريخ الاستحقاق')}</span>
 <span>${formatDate(invoice.dueDate).split(' ')[0]}</span>
 </div>` : ''}
 ${barcodeImg ? `
 <div style="text-align: center; margin-top: 12px; padding-top: 8px; border-top: 1px dashed #e2e8f0;">
   <img src="${barcodeImg}" style="max-height: 45px; max-width: 100%;" />
 </div>` : ''}
 </div>
 
 <div class="meta-box">
 <div class="title">${tLabel('Bill To', 'فاتورة إلى')}</div>
 <div class="meta-row">
 <span>${tLabel('Customer', 'العميل')}</span>
 <strong>${invoice.customerName}</strong>
 </div>
 ${invoice.customerPhone ?`<div class="meta-row">
 <span>${tLabel('Phone', 'الهاتف')}</span>
 <span>${invoice.customerPhone}</span>
 </div>`: ''}
 ${invoice.customerAddress ?`<div class="meta-row">
 <span>${tLabel('Address', 'العنوان')}</span>
 <span>${invoice.customerAddress}</span>
 </div>`: ''}
 ${invoice.customerVatNumber ?`<div class="meta-row">
 <span>${tLabel('VAT No', 'الرقم الضريبي')}</span>
 <span>${invoice.customerVatNumber}</span>
 </div>`: ''}
 </div>
 </div>

 <!-- ITEMS TABLE -->
 <table class="invoice-table">
 <thead>
 <tr>
 <th>#</th>
 <th>${tLabel('Description', 'الوصف')}</th>
 <th class="right">${tLabel('Qty', 'الكمية')}</th>
 <th class="right">${tLabel('Unit Price', 'سعر الوحدة')}</th>
 ${showVatColumn ?`<th class="right">${tLabel('Taxable Amt', 'المبلغ الخاضع للضريبة')}</th>`: ''}
 ${showVatColumn ?`<th class="right">${tLabel('VAT ' + appliedTaxRate + '%', 'ضريبة ' + appliedTaxRate + '%')}</th>`: ''}
 <th class="right">${tLabel('Total', 'الإجمالي')}</th>
 </tr>
 </thead>
 <tbody>
 ${invoice.items.map((item, idx) => {
 const taxableAmount = item.netAmount ?? (item.price * item.quantity);
 const itemTax = item.taxAmount ?? 0;
 const lineTotal = item.total ?? (taxableAmount + itemTax);

 return`
 <tr>
 <td>${idx + 1}</td>
 <td>
 ${item.name}
 ${isBilingual && (item.arabicName || item.nameAr) ?`<div class="ar">${item.arabicName || item.nameAr}</div>`: ''}
 ${item.serialNumber ? `<div style="font-size: 11px; color: #64748b; margin-top: 2px;">S/N: ${item.serialNumber}</div>` : ''}
 </td>
 <td class="right">${item.quantity}${item.unit === 'kg' ? ' kg' : ''}</td>
 <td class="right">${formatCurrency(item.price)}</td>
 ${showVatColumn ?`<td class="right">${formatCurrency(taxableAmount)}</td>`: ''}
 ${showVatColumn ?`<td class="right">${formatCurrency(itemTax)}</td>`: ''}
 <td class="right">${formatCurrency(lineTotal)}</td>
 </tr>`;
 }).join('')}
 </tbody>
 </table>

 <!-- TOTALS -->
 <div class="totals-container">
 <div class="totals-box">
 <div class="total-row">
 <span>${tLabel('Subtotal', 'المجموع الفرعي')}</span>
 <span>${formatCurrency(displayBase)}</span>
 </div>
 
 ${(invoice.discountAmount || 0) > 0 ?`
 <div class="total-row discount">
 <span>${tLabel('Discount', 'الخصم')}</span>
 <span>-${formatCurrency(invoice.discountAmount)}</span>
 </div>
 <div class="total-row"style="font-weight:700;">
 <span>${tLabel('Taxable Amount', 'المبلغ الخاضع للضريبة')}</span>
 <span>${formatCurrency(invoice.subTotal - (invoice.discountAmount || 0))}</span>
 </div>
`: ''}
 
 ${showVatColumn ?`
 <div class="total-row">
 <span>${tLabel('VAT (' + appliedTaxRate + '%)', 'الضريبة ' + appliedTaxRate + '%')}</span>
 <span>${formatCurrency(displayTax)}</span>
 </div>
`: ''}

 <div class="total-row final">
 <span>${tLabel('Total Amount Due', 'المبلغ المستحق')}</span>
 <span>${formatCurrency(displayNet)}</span>
 </div>
 
 ${invoice.paidAmount !== undefined ?`
 <div class="total-row"style="border:none; margin-top:5px; font-size:13px;">
 <span>${tLabel('Paid', 'المدفوع')}</span>
 <span>${formatCurrency(invoice.paidAmount)}</span>
 </div>
 ${invoice.remainingAmount > 0 ?`
 <div class="total-row"style="border:none; color:#dc2626; font-weight:700;">
 <span>${tLabel('Balance Due', 'المبلغ المتبقي')}</span>
 <span>${formatCurrency(invoice.remainingAmount)}</span>
 </div>`: ''}
`: ''}
 </div>
 </div>

 <!-- QR CODE -->
 ${qrImg ?`<div class="qr-section"><img src="${qrImg}"/></div>`: ''}

 ${showTerms && termsContent ?`
 <div class="terms">
 <strong>${tLabel('Terms & Conditions', 'الشروط والأحكام')}</strong><br/>
 ${termsContent}
 </div>
`: ''}

 <div class="footer">
 <p>${branding.a4FooterText ? escapeHtmlSafe(branding.a4FooterText).replace(/\n/g, '<br/>') : 'Thank you for your business! / شكراً لتعاملكم معنا'}</p>
 </div>
 </body>
 </html>
`;
};



export const getThermalInvoiceHTML = async (invoice: Invoice, businessRaw: BusinessDetails | null, qrCodeOverride?: string): Promise<string | null> => {
  if (!invoice) return null;
  const business = businessRaw || { name: '', address: '', phone: '' } as BusinessDetails;

 // --- APP SETTINGS ---
 const savedAppSettings = localStorage.getItem('appSettings');
 const appSettings = savedAppSettings ? JSON.parse(savedAppSettings) : { currency: 'SAR', decimals: 2, dateFormat: 'dd/MM/yyyy' };

 const savedConfig = localStorage.getItem('printerConfig');
 const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};
 const branding = getInvoiceBranding(fullConfig);
 const thermalFontStack = branding.fontStack || "'Courier New', Courier, monospace";
 const thermalLogoHeight = Math.round(50 * branding.scale);
 const thermalLogoWidth = Math.min(280, Math.round(140 * branding.scale));
 const thermalQrSize = Math.round(90 * branding.qrScale);
 const printLanguage = fullConfig.printLanguage || 'english';
 const isBilingual = printLanguage === 'bilingual';
 const isRtl = printLanguage === 'arabic' || printLanguage === 'ar';
 const t = (en: string, ar: string) => isBilingual ?`${en} / <span dir="rtl"style="font-family: Arial, sans-serif;">${ar}</span>`: (isRtl ? ar : en);

  const formatDate = (date: any) => {
    try {
      const d = new Date(date);
      if (isNaN(d.getTime())) return '---';
      return format(d, (appSettings.dateFormat || 'dd/MM/yyyy') + ' hh:mm a');
    } catch {
      return '---';
    }
  };

 const template = fullConfig.thermalTemplate || {
 showLogo: true,
 showBusinessName: true,
 showAddress: true,
 showContact: true,
 showVatNo: true,
 showArabicName: true,
 showLineVat: true,
 showToken: true,
 footerText: 'Thank you for your visit!\nPowered by Billing Pro',
 fontSize: 'normal'
 };

 const tBase = template.fontSize === 'small' ? 9 : template.fontSize === 'large' ? 13 : 11;
 const tScale = (tBase / 11) * branding.textScale;
 const tPx = (base: number, mult: number = tScale) => `${Math.round(base * mult * 10) / 10}px`;
 const tHeadScale = (tBase / 11) * branding.headingScale;
 const tWeight = branding.fontWeight === 'bold' ? '900' : '700';

 const showVatColumn = (invoice.taxAmount || 0) > 0;

 const getOrderTypeLabel = (type: string, tFunc: (en: string, ar: string) => string) => {
 if (appSettings.customOrderTypes?.[type]) return appSettings.customOrderTypes[type].label;
 return type === 'dine_in' ? tFunc('DINE-IN', 'محلي') : type === 'parcel' ? tFunc('PARCEL', 'سفري') : type === 'pickup' ? tFunc('PICKUP', 'استلام') : tFunc('DELIVERY', 'توصيل');
 };

 try {

  // --- BARCODE FOR SALES ORDERS ---
  let barcodeImg = '';
  if (invoice.type === 'order') {
    try {
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        JsBarcode(canvas, invoice.invoiceNumber, {
          format: "CODE128",
          displayValue: true,
          fontSize: 14,
          margin: 5,
          width: 2,
          height: 40
        });
        barcodeImg = canvas.toDataURL('image/png');
      }
    } catch (e) {
      console.error("Barcode generation failed for thermal invoice", e);
    }
  }

 // --- QR CODE ---
 let qrImg = '';
 const vatNumberRaw = business.gstin || business.vatNo || (business as any).vat || (business as any).taxRegNo || '';
 const vatNumber = vatNumberRaw.trim();
 const zatcaConfig = (window.electron && window.electron.zatca)
 ? await window.electron.zatca.getConfig()
 : JSON.parse(localStorage.getItem('zatca_config') || 'null');
 const isZatcaPhase2 = zatcaConfig && zatcaConfig.status === 'LIVE' && zatcaConfig.privateKey;

 const isOrder = invoice.type === 'order';

 if (vatNumber && !isOrder) {
 try {
 if (qrCodeOverride) {
 qrImg = qrCodeOverride;
 } else if (isZatcaPhase2) {
 try {
 const { generateZatcaXML } = await import('./zatcaXml');
 const isLive2 = zatcaConfig.status === 'LIVE';
 const activeCsid2 = isLive2 ? zatcaConfig.productionCsid : zatcaConfig.complianceCsid;
 const { qr } = await generateZatcaXML(
 invoice, 
 { ...business, gstin: vatNumber }, 
 zatcaConfig.privateKey,
 activeCsid2 || '',
 invoice.zatcaHash || undefined
);
 qrImg = await QRCode.toDataURL(qr, { margin: 0 });
 } catch (ph2Error) {
 console.error("ZATCA Phase 2 QR Generation Failed (Thermal), falling back to Phase 1:", ph2Error);
 qrImg = await generateZatcaQR(
 business.name,
 vatNumber,
 formatZatcaDate(new Date(invoice.createdAt)),
 invoice.grandTotal.toFixed(2),
 invoice.taxAmount.toFixed(2)
);
 }
 } else {
 qrImg = await generateZatcaQR(
 business.name,
 vatNumber,
 formatZatcaDate(new Date(invoice.createdAt)),
 invoice.grandTotal.toFixed(2),
 invoice.taxAmount.toFixed(2)
);
 }
 } catch (e) { console.error("QR Code Error in Thermal", e); }
 }

 return`
 <!DOCTYPE html>
 <html>
 <head>
 <meta charset="UTF-8">
 <style>
 @page { margin: 0; padding: 0; size: 80mm auto; }
 * { box-sizing: border-box; margin: 0; padding: 0; }
 
 body {
 font-family: ${thermalFontStack};
 width: 72mm;
 max-width: 72mm;
 margin: 0 auto;
 padding: 2mm 4mm;
 background: #fff;
 color: #000000 !important;
 font-weight: ${tWeight} !important;
 font-size: ${tPx(11)};
 line-height: 1.25;
 overflow: hidden;
 word-wrap: break-word;
 overflow-wrap: break-word;
 -webkit-print-color-adjust: exact;
 print-color-adjust: exact;
 }

 .container {
 width: 100%;
 max-width: 100%;
 padding: 0;
 overflow: hidden;
 }

 .center { text-align: center; }
 .right { text-align: right; }
 .bold { font-weight: 900 !important; font-size: ${tPx(13)} !important; }
 
 /* Spacers */
 .hr { border-bottom: 1px dashed #000; margin: 5px 0; width: 100%; }
 .spacer { margin-bottom: 5px; }

 /* Header Section */
 .primary-title { font-size: ${tPx(16, tHeadScale)}; font-weight: bold; text-transform: uppercase; margin-bottom: 2px; word-break: break-word; }
 .secondary-title { font-size: ${tPx(12, tHeadScale)}; font-weight: normal; margin-bottom: 3px; word-break: break-word; }
 .header-title { font-size: ${tPx(14, tHeadScale)}; font-weight: bold; text-transform: uppercase; margin-bottom: 3px; word-break: break-word; }
 .header-info { font-size: ${tPx(11)}; color: #000; word-break: break-word; }

 /* Grid Layout for Rows */
 .row { display: flex; justify-content: space-between; width: 100%; max-width: 100%; overflow: hidden; gap: 4px; }
 .col { flex: 1; min-width: 0; }
 
 /* Items */
 .item-line { margin-bottom: 2px; max-width: 100%; overflow: hidden; }
 .item-name { width: 100%; display: block; font-weight: 900 !important; font-size: ${tPx(12)}; word-break: break-word; overflow-wrap: break-word; }
 .item-meta { display: flex; justify-content: space-between; font-size: ${tPx(11)}; margin-left: 5px; font-weight: 800; max-width: 100%; }
 .item-calc { color: #000000 !important; font-weight: 900; white-space: nowrap; }

 /* Totals */
 .totals-row { display: flex; justify-content: space-between; margin-bottom: 2px; font-weight: 900; font-size: ${tPx(12)}; max-width: 100%; overflow: hidden; }
 .totals-row span { min-width: 0; }
 .grand-total { border-top: 2px dashed #000; border-bottom: 2px dashed #000; padding: 5px 0; margin: 5px 0; font-size: ${tPx(15, tHeadScale)}; font-weight: 900 !important; }
 
 /* QR */
 .qr-code { display: block; margin: 10px auto; width: ${thermalQrSize}px; height: ${thermalQrSize}px; }
 
 /* Footer */
 .footer { text-align: center; font-size: ${tPx(10)}; margin-top: 10px; color: #000; }
 </style>
 </head>
 <body>
 <div class="container">
 <!-- Header -->
 <div class="center">
 ${template.showLogo && business.logoUrl ?`<img src="${business.logoUrl}" style="height: ${thermalLogoHeight}px; width: ${thermalLogoWidth}px; max-width: 100%; object-fit: contain; display: block; margin: 0 auto 5px;"/>`: ''}
 ${business.primaryTitle ?`<div class="primary-title">${business.primaryTitle}</div>`: ''}
 ${business.secondaryTitle ?`<div class="secondary-title">${business.secondaryTitle}</div>`: ''}
 ${template.showBusinessName && business.name ? `<div class="header-title">${business.name}</div>` : ''}
 ${branding.invoiceTitle ? `<div class="header-info" style="font-weight:900; text-transform:uppercase; margin:2px 0;">${escapeHtmlSafe(branding.invoiceTitle)}</div>` : ''}
 ${branding.headerNote ? `<div class="header-info">${escapeHtmlSafe(branding.headerNote)}</div>` : ''}
 ${template.showAddress && business.address ? `<div class="header-info">${business.address}</div>` : ''}
 ${template.showVatNo && vatNumber && vatNumber.trim() ? `<div class="header-info">VAT: ${vatNumber.trim()}</div>` : ''}
 ${template.showContact && business.crNo ? `<div class="header-info">${t('CR No', 'سجل تجاري')}: ${business.crNo}</div>` : ''}
 ${template.showContact && business.phone ? `<div class="header-info">Tel: ${business.phone}</div>` : ''}
 ${template.showContact && business.email ? `<div class="header-info">${business.email}</div>` : ''}
 </div>

 <div class="hr"></div>

 <!-- Invoice Meta -->
 <div class="row">
 <span>${t('Inv', 'فاتورة')}: ${invoice.invoiceNumber}</span>
 <span>${formatDate(invoice.createdAt)}</span>
 </div>
 ${template.showToken && invoice.tokenNumber ?`<div style="text-align: center; margin: 10px 0; line-height: 1.1;">
 <div style="font-size: 12px; font-weight: bold; text-transform: uppercase;">${t('TOKEN NUMBER', 'رقم الطلب')}</div>
 <div style="font-size: 36px; font-weight: 900;">#${invoice.tokenNumber}</div>
 </div>`: ''}
 
 ${invoice.type === 'order' ?`
 <div style="text-align: center; margin: 10px 0; border: 2px solid #000; padding: 5px;">
 <div style="font-size: 16px; font-weight: 900;">${t('SALES ORDER / PENDING', 'امر بيع / معلق')}</div>
 </div>
 ${barcodeImg ? `<div style="text-align: center; margin: 10px 0;"><img src="${barcodeImg}" style="max-width: 100%; height: auto;" /></div>` : ''}
`: ''}

  ${invoice.orderType ?`<div style="text-align: center; font-size: 18px; font-weight: bold; margin: 5px 0; padding: 4px; border: 2px solid #000; border-radius: 4px; text-transform: uppercase;">${getOrderTypeLabel(invoice.orderType, t)}${(invoice as any).tableNumber ? ` — ${(invoice as any).tableNumber}` : ''}</div>`: ''}
 
 <!-- Customer -->
 ${invoice.customerName ?`
 <div class="hr"></div>
 <div>${t('Cust', 'العميل')}: ${invoice.customerName}</div>
 ${invoice.customerPhone ?`<div>${t('Tel', 'جوال')}: ${invoice.customerPhone}</div>`: ''}
 ${invoice.customerVatNumber ?`<div>${t('VAT', 'الرقم الضريبي')}: ${invoice.customerVatNumber}</div>`: ''}
`: ''}

 <div class="hr"></div>

 <!-- Items Header (Simple) -->
 <div class="row"style="margin-bottom: 3px; font-size: 10px; font-weight: bold; text-decoration: underline;">
 <span style="flex:2">${t('ITEM / WT', 'الصنف / الوزن')}</span>
 <span style="flex:1; text-align:right">${t('TOTAL', 'المجموع')}</span>
 </div>

 <!-- Items -->
 ${invoice.items.map(item => {
 const taxableAmount = item.netAmount ?? (item.price * item.quantity);
 const lineTotal = item.total ?? (taxableAmount + (item.taxAmount || 0));
 const itemTax = item.taxAmount || 0;

 return`
 <div class="item-line">
 <div class="item-name">${item.name}</div>
 ${(template.showArabicName && isBilingual && (item.arabicName || item.nameAr)) ?`<div style="font-size: 10px; margin-bottom:1px;">${item.arabicName || item.nameAr}</div>`: ''}
 ${item.serialNumber ? `<div style="font-size: 9px; color: #555; margin-bottom:1px;">S/N: ${item.serialNumber}</div>` : ''}
 <div class="item-meta">
 <span class="item-calc">${item.quantity}${item.unit === 'kg' ? 'kg' : ''} x ${Number(taxableAmount / item.quantity).toFixed(2)} ${template.showLineVat && showVatColumn && itemTax > 0 ?`(+VAT ${Number(itemTax).toFixed(2)})`: ''}</span>
 <span>${Number(lineTotal).toFixed(2)}</span>
 </div>
 </div>
`;
 }).join('')}

 <div class="hr"></div>

 <!-- Totals -->
 <div class="totals-row">
 <span>${t('Gross Total', 'المجموع الإجمالي')}</span>
 <span>${Number(invoice.subTotal).toFixed(2)}</span>
 </div>
 
 ${(invoice.discountAmount || 0) > 0 ?`
 <div class="totals-row">
 <span>${t('Discount', 'إجمالي الخصم')}</span>
 <span>-${Number(invoice.discountAmount).toFixed(2)}</span>
 </div>
`: ''}

 ${(invoice.taxAmount || 0) > 0 ?`
 <div class="totals-row"style="font-weight:bold; border-top: 1px dashed #000; padding-top: 2px;">
 <span>${t('Net (Pre-VAT)', 'الإجمالي بعد الخصم')}</span>
 <span>${Number(invoice.subTotal - (invoice.discountAmount || 0)).toFixed(2)}</span>
 </div>

 <div class="totals-row">
 <span>${t('VAT', 'ضريبة')} (${invoice.taxRate ?? (business.taxRate || 15)}%)</span>
 <span>${Number(invoice.taxAmount).toFixed(2)}</span>
 </div>
`: ''}

 <div class="row grand-total"style="margin-top: 5px; padding-top: 5px; font-size: 15px;">
 <span>${t('TOTAL', 'الإجمالي')}</span>
 <span>${appSettings.currency} ${Number(invoice.grandTotal).toFixed(2)}</span>
 </div>

 <div class="totals-row"style="font-size: 11px; margin-top: 10px;">
 <span>${t('Paid', 'المدفوع')}</span>
 <span>${Number(invoice.paidAmount ?? invoice.grandTotal).toFixed(2)}</span>
 </div>

 ${(invoice.remainingAmount || 0) > 0 ?`
 <div class="totals-row"style="font-weight:bold;">
 <span>${t('Balance Due', 'المتبقي')}</span>
 <span>${Number(invoice.remainingAmount).toFixed(2)}</span>
 </div>`: ''}
 
 <!-- QR -->
 ${qrImg ?`<img src="${qrImg}"class="qr-code"/>`: ''}
 
 <div class="footer">
 ${template.footerText.replace(/\n/g, '<br/>')}
 </div>
 </div>
 </body>
 </html>
`;
 } catch (fatalError) {
 console.error("FATAL ERROR in Thermal HTML generation, returning fallback:", fatalError);
 return getMinimalThermalReceiptHTML(invoice, business);
 }
};

/**
 * A fail-safe, minimal HTML receipt if the main generator crashes.
 * Contains only critical data to ensure a receipt is ALWAYS printed.
 */
const getMinimalThermalReceiptHTML = (invoice: Invoice, business: BusinessDetails) => {
 return`
 <!DOCTYPE html>
 <html>
 <head><meta charset="UTF-8"><style>
 body { font-family: monospace; width: 72mm; margin: 0 auto; padding: 5mm; }
 .center { text-align: center; }
 .hr { border-bottom: 1px dashed #000; margin: 5px 0; }
 .bold { font-weight: bold; font-size: 14px; }
 </style></head>
 <body>
 <div class="center">
 <div class="bold">${business.name}</div>
 <div>${business.phone || ''}</div>
 <div class="hr"></div>
 <div>INVOICE: ${invoice.invoiceNumber}</div>
 <div>DATE: ${new Date(invoice.createdAt).toLocaleString()}</div>
 <div class="hr"></div>
 <div style="font-size: 24px; font-weight: bold; margin: 10px 0;">TOTAL: SAR ${Number(invoice.grandTotal).toFixed(2)}</div>
 <div class="hr"></div>
 <div style="font-size: 10px;">Fallback Receipt Generated due to error.</div>
 </div>
 </body></html>
`;
};

export const generateInvoicePDF = async (invoice: Invoice, businessRaw: BusinessDetails | null, qrCodeOverride?: string) => {

 // Safety Fallback
 const business: BusinessDetails = businessRaw || {
 name: '',
 address: '',
 phone: '',
 email: ''
 };

 // 1. Load Config
 const savedConfig = localStorage.getItem('printerConfig');
 const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};

 // 2. Determine Type (Thermal vs A4/Regular)
 const useThermal = fullConfig.printerType === 'thermal';
 const receiptSlot = getSlotForPurpose(fullConfig, 'receipt');
 let html: string | null = '';
 let printerName = '';
 let pageSize = 'A4';

 if (useThermal) {
 console.log("Generating Thermal Invoice (HTML)...");
 html = await getThermalInvoiceHTML(invoice, business, qrCodeOverride);
 printerName = receiptSlot?.printerName || fullConfig.thermal?.printerName || fullConfig.selectedPrinter || '';
 pageSize = receiptSlot?.paperSize === '58mm' ? '58mm' : '80mm';
 } else {
 console.log("Generating A4 Invoice (HTML)...");
 html = await getInvoiceHTML(invoice, business, qrCodeOverride);
 printerName = receiptSlot?.printerName || fullConfig.regular?.printerName || fullConfig.selectedPrinter || '';
 pageSize = 'A4';
 }

 if (!html) {
 console.error("Failed to generate invoice HTML");
 return;
 }

 // 3. Print — respect copies from config
 const copies = receiptSlot?.copies || (useThermal
 ? (fullConfig.thermal?.copies || 1)
 : (fullConfig.regular?.copies || 1));

 console.log(`Printing customer receipt: printer="${printerName}", copies=${copies}, pageSize=${pageSize}`);

 await printContent(html, {
 selectedPrinter: printerName,
 silent: true,
 pageSize: pageSize,
 copies: copies
 });
};

// --- DOWNLOAD FUNCTION (Electron) ---
export const downloadInvoicePDF = async (invoice: Invoice, businessRaw: BusinessDetails | null, silent: boolean = false) => {
 const business: BusinessDetails = businessRaw || {
 name: 'Business', address: '', phone: '', email: ''
 };

 const html = await getInvoiceHTML(invoice, business);

 if (!html) return false;

 if (window.electron && window.electron.downloadPDF) {
 return await window.electron.downloadPDF(html,`Invoice - ${invoice.invoiceNumber}.pdf`, silent);
 } 
 
 if (Capacitor.isNativePlatform()) {
    try {
        const { Filesystem, Directory } = await import('@capacitor/filesystem');
        const { Share } = await import('@capacitor/share');
        const { jsPDF } = await import('jspdf');
        const html2canvas = (await import('html2canvas')).default;

        const tempDiv = document.createElement('div');
        tempDiv.style.width = '794px';
        tempDiv.style.position = 'absolute';
        tempDiv.style.top = '-99999px';
        tempDiv.innerHTML = html;
        document.body.appendChild(tempDiv);
        
        // Wait for images to load
        await new Promise(r => setTimeout(r, 500));

        const canvas = await html2canvas(tempDiv, { scale: 2, useCORS: true });
        document.body.removeChild(tempDiv);
        
        const imgData = canvas.toDataURL('image/png');
        const pdf = new jsPDF('p', 'mm', 'a4');
        const pdfWidth = pdf.internal.pageSize.getWidth();
        const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
        
        pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
        
        const pdfBase64 = pdf.output('datauristring').split(',')[1];
        const fileName = `Invoice-${invoice.invoiceNumber.replace(/[/\\?%*:|"<>]/g, '-')}.pdf`;
        
        const result = await Filesystem.writeFile({
            path: fileName,
            data: pdfBase64,
            directory: Directory.Documents,
        });
        
        await Share.share({
            title: fileName,
            url: result.uri,
            dialogTitle: 'Save or Share PDF'
        });
        return true;
    } catch (e) {
        console.error("PDF Generation error", e);
        alert("Failed to generate PDF. Falling back to print.");
        await generateInvoicePDF(invoice, business);
        return false;
    }
 }

 // Web Fallback
 const iframe = document.createElement('iframe');
 iframe.style.position = 'fixed';
 iframe.style.right = '0';
 iframe.style.bottom = '0';
 iframe.style.width = '0';
 iframe.style.height = '0';
 iframe.style.border = '0';
 document.body.appendChild(iframe);

 const doc = iframe.contentWindow?.document;
 if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        setTimeout(() => document.body.removeChild(iframe), 1000);
    }, 500);
 }
 return true;
};


// --- PAYMENT RECEIPT HTML GENERATOR ---
export const getPaymentReceiptHTML = async (
 payment: { amount: number, date: Date, mode: string, note?: string, id?: string | number },
 customer: { name: string, phone?: string, balance?: number },
 businessRaw: BusinessDetails | null
): Promise<string | null> => {

 const business = businessRaw || { name: 'Business', address: '', phone: '', email: '' };

 // Load Settings
 const savedConfig = localStorage.getItem('printerConfig');
 
 const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};
 const useThermal = fullConfig.printerType === 'thermal';
 const branding = getInvoiceBranding(fullConfig);
 const payLogoHeight = Math.round((useThermal ? 50 : 80) * branding.scale);
 const payLogoWidth = Math.round((useThermal ? 140 : 200) * branding.scale);

 // App Settings
 const savedAppSettings = localStorage.getItem('appSettings');
 const appSettings = savedAppSettings ? JSON.parse(savedAppSettings) : { currency: 'SAR', decimals: 2, dateFormat: 'dd/MM/yyyy' };

 const formatCurrency = (amount: number) => appSettings.currency + ' ' + Number(amount).toFixed(appSettings.decimals);
 const formatDate = (date: Date) => {
 try {
 return format(date, appSettings.dateFormat + ' hh:mm a');
 } catch (e) { return date.toISOString(); }
 };

 // --- LANGUAGE & RTL ---
 const printLanguage = fullConfig.printLanguage || 'english';
 const isBilingual = printLanguage === 'bilingual';
 const isRtl = printLanguage === 'arabic' || printLanguage === 'ar';

 const t = (en: string, ar: string) => isBilingual ?`${en} / ${ar}`: (isRtl ? ar : en);

 // --- COLORS ---
 const primaryColor = '#2563eb';

 // Styles
 const css = useThermal ?`
 @page { margin: 0; size: 80mm auto; }
 body { 
 font-family: 'Segoe UI', Tahoma, sans-serif; 
 font-size: 13px; margin: 0; padding: 10px; width: 72mm; 
 color: #000;
 direction: ${isRtl ? 'rtl' : 'ltr'};
 }
 .header { text-align: center; padding-bottom: 10px; margin-bottom: 15px; border-bottom: 2px solid #000; }
 .business-title { font-weight: 800; font-size: 16px; text-transform: uppercase; margin-bottom: 4px; }
 .business-meta { font-size: 11px; color: #555; }
 
 .title { text-align: center; font-weight: 800; font-size: 14px; margin: 10px 0 15px; text-transform: uppercase; letter-spacing: 1px; }
 
 .grid { display: flex; flex-direction: column; gap: 8px; }
 .row { display: flex; justify-content: space-between; align-items: center; }
 .label { font-size: 11px; color: #444; font-weight: 500; }
 .value { font-weight: 700; font-size: 12px; }
 
 .box-amount { 
 margin: 15px 0; padding: 10px; 
 border: 2px solid #000; border-radius: 6px; 
 text-align: center; 
 }
 .amount-lbl { font-size: 11px; text-transform: uppercase; font-weight: 700; margin-bottom: 2px; }
 .amount-val { font-size: 20px; font-weight: 900; }
 
 .footer { text-align: center; margin-top: 20px; font-size: 10px; color: #666; font-style: italic; }
`:`
 @page { size: A5; margin: 20mm; }
 body { font-family: 'Segoe UI', Tahoma, sans-serif; font-size: 14px; color: #333; direction: ${isRtl ? 'rtl' : 'ltr'}; }
 .header { text-align: center; border-bottom: 3px solid ${primaryColor}; padding-bottom: 20px; margin-bottom: 30px; }
 .business-title { font-size: 24px; font-weight: bold; color: ${primaryColor}; margin-bottom: 5px; }
 .business-meta { font-size: 12px; color: #666; }
 .title { font-size: 22px; font-weight: 800; text-transform: uppercase; margin: 20px 0 30px; letter-spacing: 2px; text-align: center; color: #1e293b; }
 
 .box { border: 1px solid #e2e8f0; padding: 30px; border-radius: 12px; max-width: 500px; margin: 0 auto; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1); }
 .row { display: flex; justify-content: space-between; margin-bottom: 15px; border-bottom: 1px dashed #e2e8f0; padding-bottom: 8px; }
 .row:last-child { border-bottom: none; }
 .label { font-weight: 600; color: #64748b; }
 .value { font-weight: 700; color: #0f172a; }
 
 .highlight-row { background: #f8fafc; padding: 15px; border-radius: 8px; margin: 20px 0; text-align: center; display: block; border: 1px solid #e2e8f0; }
 .amount { font-size: 28px; color: ${primaryColor}; font-weight: 900; display: block; margin-top: 5px; }
 
 .footer { text-align: center; margin-top: 40px; color: #94a3b8; font-size: 12px; }
`;

 return`
 <!DOCTYPE html>
 <html dir="${isRtl ? 'rtl' : 'ltr'}">
 <head>
 <meta charset="UTF-8">
 <style>${css}</style>
 </head>
 <body>
 <div class="header">
 ${business.logoUrl && useThermal ?`<img src="${business.logoUrl}" style="height: ${payLogoHeight}px; width: ${payLogoWidth}px; max-width: 100%; object-fit: contain; display: block; margin: 0 auto 5px;"/>`: ''}
 ${business.logoUrl && !useThermal ?`<img src="${business.logoUrl}" style="height: ${payLogoHeight}px; width: ${payLogoWidth}px; max-width: ${payLogoWidth}px; object-fit: contain; display: block; margin: 0 auto;"/>`: ''}
 
 <div class="business-title">${business.name}</div>
 <div class="business-meta">
 ${business.address}<br>
 ${business.phone ?`${t('Tel', 'هاتف')}: ${business.phone}`: ''}
 </div>
 </div>

 <div class="title">${t('Payment Receipt', 'سند قبض')}</div>

 <div class="${useThermal ? 'grid' : 'box'}">
 
 ${useThermal ?`
 <div class="box-amount">
 <div class="amount-lbl">${t('Amount Received', 'المبلغ المستلم')}</div>
 <div class="amount-val">${formatCurrency(payment.amount)}</div>
 </div>
`: ''}

 <div class="row">
 <span class="label">${t('Date', 'التاريخ')}</span>
 <span class="value">${formatDate(new Date(payment.date))}</span>
 </div>
 <div class="row">
 <span class="label">${t('Receipt No', 'رقم السند')}</span>
 <span class="value">#${payment.id || '-'}</span>
 </div>
 <div class="row">
 <span class="label">${t('Received From', 'استلمنا من')}</span>
 <span class="value">${customer.name}</span>
 </div>
 <div class="row">
 <span class="label">${t('Payment Mode', 'طريقة الدفع')}</span>
 <span class="value"style="text-transform: uppercase">${payment.mode}</span>
 </div>
 ${payment.note ?`
 <div class="row">
 <span class="label">${t('Note', 'ملاحظة')}</span>
 <span class="value">${payment.note}</span>
 </div>`: ''}

 ${!useThermal ?`
 <div class="highlight-row">
 <span>${t('Amount Received', 'المبلغ المستلم')}</span>
 <span class="amount">${formatCurrency(payment.amount)}</span>
 </div>
`: ''}

 ${customer.balance !== undefined ?`
 <div class="row"style="margin-top: 10px; border-top: 1px solid #000; padding-top: 5px;">
 <span class="label">${t('Current Balance', 'الرصيد الحالي')}</span>
 <span class="value">${formatCurrency(customer.balance)}</span>
 </div>
`: ''}
 </div>

 <div class="footer">
 <p>${t('Thank you for your payment!', 'شكراً لسدادكم!')}</p>
 </div>
 </body>
 </html>
`;
};

export const generatePaymentReceiptPDF = async (payment: any, businessRaw: BusinessDetails | null, customerName: string) => {
    const business: BusinessDetails = businessRaw || { name: 'Business', address: '', phone: '', email: '' };
    const savedConfig = localStorage.getItem('printerConfig');
    const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};
    const useThermal = fullConfig.printerType === 'thermal';
    let html: string | null = '';
    let printerName = '';
    let pageSize = 'A4';

    const custObj = { name: customerName };
    html = await getPaymentReceiptHTML(payment, custObj, business);
    
    const receiptSlot = getSlotForPurpose(fullConfig, 'receipt');
    if (useThermal) {
        printerName = receiptSlot?.printerName || fullConfig.thermal?.printerName || fullConfig.selectedPrinter || '';
        pageSize = receiptSlot?.paperSize === '58mm' ? '58mm' : '80mm';
    } else {
        printerName = receiptSlot?.printerName || fullConfig.regular?.printerName || fullConfig.selectedPrinter || '';
        pageSize = 'A4';
    }

    if (!html) return;

    await printContent(html, {
        selectedPrinter: printerName,
        silent: true,
        pageSize: pageSize,
        copies: receiptSlot?.copies || 1
    });
};

export const getPaymentReportHTML = (
    payments: any[], 
    business: BusinessDetails, 
    filters: any,
    useThermal: boolean
) => {
    const savedAppSettings = localStorage.getItem('appSettings');
    const appSettings = savedAppSettings ? JSON.parse(savedAppSettings) : { currency: 'SAR', decimals: 2, dateFormat: 'dd/MM/yyyy' };
    const formatCurrency = (amount: number) => appSettings.currency + ' ' + Number(amount).toFixed(appSettings.decimals);
    const formatDate = (date: Date) => format(date, (appSettings.dateFormat || 'dd/MM/yyyy') + ' hh:mm a');

    const cssA4 = `
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        @media print {
            @page { size: A4 portrait; margin: 10mm; }
            body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
        body { font-family: 'Inter', sans-serif; padding: 30px; color: #334155; }
        .header { text-align: center; border-bottom: 2px solid #e2e8f0; padding-bottom: 20px; margin-bottom: 20px; }
        .title { font-size: 24px; font-weight: 800; color: #0f172a; margin-bottom: 5px; }
        .filters { display: flex; justify-content: space-between; background: #f8fafc; padding: 15px; border-radius: 8px; margin-bottom: 20px; font-size: 13px; }
        .table { width: 100%; border-collapse: collapse; margin-bottom: 30px; font-size: 13px; }
        .table th { background: #f1f5f9; text-align: left; padding: 10px; font-weight: 600; color: #475569; border-bottom: 2px solid #cbd5e1; }
        .table td { padding: 10px; border-bottom: 1px solid #e2e8f0; }
        .table td.right, .table th.right { text-align: right; }
        .summary { background: #0f172a; color: white; padding: 20px; border-radius: 8px; display: flex; justify-content: space-around; }
        .summary-item { text-align: center; }
        .summary-label { font-size: 11px; text-transform: uppercase; color: #94a3b8; font-weight: 600; letter-spacing: 1px; }
        .summary-value { font-size: 20px; font-weight: 800; margin-top: 5px; }
    `;

    const cssThermal = `
        @page { margin: 0; size: 80mm auto; }
        body { font-family: 'Courier New', monospace; font-size: 11px; width: 72mm; margin: 0 auto; padding: 2mm; color: #000; font-weight: 800; }
        .center { text-align: center; }
        .hr { border-bottom: 1px dashed #000; margin: 5px 0; }
        .row { display: flex; justify-content: space-between; margin-bottom: 3px; }
        .table { width: 100%; }
        .table td, .table th { text-align: left; padding: 2px 0; }
        .table th { border-bottom: 1px dashed #000; }
        .right { text-align: right !important; }
        .total-box { border: 2px solid #000; padding: 5px; margin-top: 10px; font-size: 14px; text-align: center; font-weight: 900; }
    `;

    let rowsHtml = '';
    payments.forEach(p => {
        if (useThermal) {
            rowsHtml += `
                <div class="row">
                    <span>${formatDate(new Date(p.date)).split(' ')[0]}</span>
                    <span>${p.paymentMode}</span>
                </div>
                <div class="row" style="margin-bottom: 6px;">
                    <span style="padding-left:10px;">${p.customerId?.substring(0,8) || '-'}</span>
                    <span>${formatCurrency(p.amount)}</span>
                </div>
            `;
        } else {
            rowsHtml += `
                <tr>
                    <td>${formatDate(new Date(p.date))}</td>
                    <td style="text-transform: uppercase">${p.paymentMode}</td>
                    <td>${p.reference || '-'}</td>
                    <td class="right font-bold text-green-600">+${formatCurrency(p.amount)}</td>
                </tr>
            `;
        }
    });

    const summaryHtml = useThermal ? `
        <div class="hr"></div>
        <div class="total-box">
            TOTAL: ${formatCurrency(filters.totals.total)}
        </div>
        ${Object.entries(filters.totals.byMethod).map(([m, a]) => `
            <div class="row"><span>${m.toUpperCase()}</span><span>${formatCurrency(a as number)}</span></div>
        `).join('')}
    ` : `
        <div class="summary">
            <div class="summary-item">
                <div class="summary-label">Total Amount</div>
                <div class="summary-value">${formatCurrency(filters.totals.total)}</div>
            </div>
            ${Object.entries(filters.totals.byMethod).map(([m, a]) => `
                <div class="summary-item">
                    <div class="summary-label">${m}</div>
                    <div class="summary-value">${formatCurrency(a as number)}</div>
                </div>
            `).join('')}
        </div>
    `;

    return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <style>${useThermal ? cssThermal : cssA4}</style>
        </head>
        <body>
            <div class="header">
                <div class="title">${business.name || 'Payment Report'}</div>
                <div>Payments Received Report</div>
            </div>
            
            ${!useThermal ? `
            <div class="filters">
                <div><strong>Mode:</strong> ${filters.mode.toUpperCase()}</div>
                <div><strong>Date:</strong> ${filters.dateType === 'range' ? filters.start + ' to ' + filters.end : (filters.dateType === 'single' ? filters.start : 'All Time')}</div>
            </div>
            ` : `
            <div class="center">
                Type: ${filters.mode.toUpperCase()}<br/>
                ${filters.dateType !== 'all' ? filters.start : 'All Time'}
            </div>
            <div class="hr"></div>
            `}

            ${useThermal ? rowsHtml : `
            <table class="table">
                <thead>
                    <tr>
                        <th>Date</th>
                        <th>Method</th>
                        <th>Reference</th>
                        <th class="right">Amount</th>
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>
            `}
            
            ${summaryHtml}
            
            <div class="${useThermal ? 'center' : 'header'}" style="margin-top: 30px; font-size: 11px; border-top: none;">
                Report Generated: ${new Date().toLocaleString()}
            </div>
        </body>
        </html>
    `;
};

export const generatePaymentReportPDF = async (payments: any[], businessRaw: BusinessDetails | null, filters: any) => {
    const business: BusinessDetails = businessRaw || { name: 'Business', address: '', phone: '', email: '' };
    const savedConfig = localStorage.getItem('printerConfig');
    const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};
    const useThermal = fullConfig.printerType === 'thermal';
    
    const html = getPaymentReportHTML(payments, business, filters, useThermal);
    
    const reportSlot = getSlotForPurpose(fullConfig, 'report');
    const printerName = reportSlot?.printerName
        || (useThermal ? (fullConfig.thermal?.printerName || '') : (fullConfig.regular?.printerName || ''))
        || fullConfig.selectedPrinter || '';
    const pageSize = useThermal ? '80mm' : 'A4';

    await printContent(html, {
        selectedPrinter: printerName,
        silent: true,
        pageSize: pageSize,
        copies: 1
    });
};

export const getPurchaseHTML = async (
 purchase: Purchase,
 businessRaw: BusinessDetails | null,
 t: (key: string) => string = (k) => k,
 language: string = 'en'
): Promise<string | null> => {

 const isRtl = language === 'ar';
 const alignLeft = isRtl ? 'right' : 'left';
 const alignRight = isRtl ? 'left' : 'right';

 // Safety Fallback
 const business: BusinessDetails = businessRaw || {
 name: '',
 address: '',
 phone: '',
 email: '',
 gstin: '',
 country: ''
 };

 // Load Settings
 const savedConfig = localStorage.getItem('printerConfig');
 
 const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};
 const config = fullConfig.regular || { pageSize: 'a4', orientation: 'portrait' };

 const savedAppSettings = localStorage.getItem('appSettings');
 const appSettings = savedAppSettings ? JSON.parse(savedAppSettings) : { currency: '$', decimals: 2, dateFormat: 'dd/MM/yyyy' };
 const formatCurrency = (amount: number) => appSettings.currency + Number(amount).toFixed(appSettings.decimals);


 // Determine Title & Labels
 let docTitle = t('purchases.print_title_bill') || 'PURCHASE BILL';
 let fromLabel = t('common.supplier') || 'Supplier';
 let toLabel = t('purchases.bill_to') || 'Bill To';

 if (purchase.type === 'order') {
 docTitle = t('purchases.print_title_order') || 'PURCHASE ORDER';
 fromLabel = t('purchases.from') || 'Vendor / Supplier';
 toLabel = t('purchases.ship_to') || 'Ship To';
 } else if (purchase.type === 'return') {
 docTitle = t('purchases.print_title_return') || 'DEBIT NOTE / RETURN';
 fromLabel = t('purchases.return_to') || 'Return To';
 toLabel = t('common.from') || 'From';
 }

 return`
 <!DOCTYPE html>
 <html lang="${language}"dir="${isRtl ? 'rtl' : 'ltr'}">
 <head>
 <meta charset="UTF-8">
 <style>
 @media print {
 @page { size: ${config.pageSize === 'letter' ? 'Letter' : 'A4'} ${config.orientation === 'landscape' ? 'landscape' : 'portrait'}; margin: 0; }
 body { margin: 20mm; -webkit-print-color-adjust: exact; }
 }
 body { 
 font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
 color: #333;
 padding: 20px;
 max-width: 900px;
 margin: 0 auto;
 direction: ${isRtl ? 'rtl' : 'ltr'};
 }
 .header { display: flex; justify-content: space-between; margin-bottom: 40px; border-bottom: 2px solid #eee; padding-bottom: 20px; }
 .title-section { text-align: ${alignRight}; }
 .doc-title { font-size: 32px; font-weight: bold; color: ${purchase.type === 'return' ? '#d97706' : '#2563eb'}; letter-spacing: 1px; }
 .doc-number { font-size: 16px; color: #666; margin-top: 5px; }
 
 .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-bottom: 40px; }
 .box-title { font-size: 12px; font-weight: bold; color: #888; text-transform: uppercase; margin-bottom: 8px; border-bottom: 1px solid #eee; padding-bottom: 4px; }
 .box-content { font-size: 14px; line-height: 1.6; }
 
 .table { width: 100%; border-collapse: collapse; margin-bottom: 30px; }
 .table th { text-align: ${alignLeft}; padding: 12px; background: #f8fafc; font-size: 12px; text-transform: uppercase; color: #64748b; border-bottom: 2px solid #e2e8f0; }
 .table td { padding: 12px; border-bottom: 1px solid #f1f5f9; font-size: 14px; text-align: ${alignLeft}; }
 .table td.right { text-align: ${alignRight}; }
 .table th.right { text-align: ${alignRight}; }
 
 .totals { display: flex; justify-content: flex-end; }
 .totals-box { width: 300px; }
 .total-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px dashed #e2e8f0; }
 .total-row.final { font-size: 18px; font-weight: bold; border-top: 2px solid #333; border-bottom: none; margin-top: 10px; padding-top: 15px; color: #0f172a; }
 
 .footer { margin-top: 60px; text-align: center; color: #94a3b8; font-size: 12px; border-top: 1px solid #f1f5f9; padding-top: 20px; }
 </style>
 </head>
 <body>
 <div class="header">
 <div>
 ${business.logoUrl ?`<img src="${business.logoUrl}"style="max-height: 80px;"/>`:`<div style="font-size: 24px; font-weight: bold;">${business.name}</div>`}
 </div>
 <div class="title-section">
 <div class="doc-title">${docTitle}</div>
 <div class="doc-number">#${purchase.orderNumber}</div>
 <div style="margin-top: 5px; font-size: 14px;">${t('common.date') || 'Date'}: ${format(new Date(purchase.date), appSettings.dateFormat)}</div>
 ${purchase.dueDate ?`<div style="font-size: 14px; color: #dc2626;">${t('common.overdue') || 'Due'}: ${format(new Date(purchase.dueDate), appSettings.dateFormat)}</div>`: ''}
 </div>
 </div>

 <div class="meta-grid">
 <div>
 <div class="box-title">${fromLabel}</div>
 <div class="box-content">
 <div style="font-weight: bold; font-size: 16px;">${purchase.supplierName}</div>
 ${purchase.supplierId ?`<div>${t('purchases.supplier_ref') || 'Ref'}: ${purchase.supplierId}</div>`: ''}
 </div>
 </div>
 <div>
  <div class="box-title">${toLabel}</div>
  <div class="box-content">
  ${business.name ? `<div style="font-weight: bold; font-size: 16px;">${business.name}</div>` : ''}
  ${business.address ? `<div>${business.address}</div>` : ''}
  ${business.phone ? `<div>${business.phone}</div>` : ''}
  ${business.email ? `<div>${business.email}</div>` : ''}
  </div>
  </div>
  </div>

  <table class="table">
  <thead>
  <tr>
  <th style="width: 40px;">#</th>
  <th>${t('common.description') || 'Item Description'}</th>
  <th class="right">${t('common.qty') || 'Quantity'}</th>
  <th class="right">${t('purchases.unit_cost') || 'Unit Cost'}</th>
  <th class="right">${t('purchases.before_vat_amount') || 'Before VAT Amount'}</th>
  <th class="right">${t('purchases.vat_amount') || 'VAT Amount'}</th>
  <th class="right">${t('purchases.total_with_vat') || 'Total Amount with VAT'}</th>
  </tr>
  </thead>
  <tbody>
  ${purchase.items.map((item, index) => {
    const qty = item.quantity;
    const cost = item.cost;
    const taxRate = item.taxRate ?? 0;
    const taxType = item.taxType || 'exclusive';

    let beforeVat = item.subtotalBeforeTax ?? 0;
    let lineTax = item.taxAmount ?? 0;
    let totalWithVat = item.total ?? 0;

    if (!beforeVat || (taxRate > 0 && lineTax === 0) || !totalWithVat) {
      if (taxType === 'inclusive') {
        const basePrice = cost / (1 + taxRate / 100);
        beforeVat = basePrice * qty;
        lineTax = (cost - basePrice) * qty;
        totalWithVat = cost * qty;
      } else {
        beforeVat = cost * qty;
        lineTax = (cost * (taxRate / 100)) * qty;
        totalWithVat = beforeVat + lineTax;
      }
    }

    return `
    <tr>
    <td style="color: #94a3b8;">${index + 1}</td>
    <td style="font-weight: 500;">${item.name}</td>
    <td class="right">${item.quantity}</td>
    <td class="right">${formatCurrency(item.cost)}</td>
    <td class="right">${formatCurrency(beforeVat)}</td>
    <td class="right">${formatCurrency(lineTax)}</td>
    <td class="right" style="font-weight: bold;">${formatCurrency(totalWithVat)}</td>
    </tr>
    `;
  }).join('')}
  </tbody>
  </table>

 <div class="totals">
 <div class="totals-box">
 <div class="total-row">
 <span>${t('pos.subtotal') || 'Subtotal'}</span>
 <span>${formatCurrency(purchase.totalAmount)}</span>
 </div>
 ${purchase.paymentType ?`
 <div class="total-row">
 <span>${t('common.type') || 'Payment Type'}</span>
 <span style="text-transform: capitalize;">${purchase.paymentType}</span>
 </div>`: ''}
 <div class="total-row final">
 <span>${t('common.total') || 'Total Amount'}</span>
 <span>${formatCurrency(purchase.totalAmount)}</span>
 </div>
 ${purchase.paidAmount ?`
 <div class="total-row"style="color: #16a34a; font-weight: bold;">
 <span>${t('common.paid') || 'Paid'}</span>
 <span>${formatCurrency(purchase.paidAmount)}</span>
 </div>
 <div class="total-row"style="color: #dc2626; border-bottom: none;">
 <span>${t('purchases.balance_due') || 'Balance Due'}</span>
 <span>${formatCurrency(Math.max(0, purchase.totalAmount - purchase.paidAmount))}</span>
 </div>`: ''}
 </div>
 </div>

 ${purchase.notes ?`
 <div style="margin-top: 40px; background: #f8fafc; padding: 20px; border-radius: 8px;">
 <div class="box-title"style="border-bottom: none; margin-bottom: 5px;">${t('common.notes') || 'Notes'}</div>
 <div style="font-style: italic; color: #64748b;">${purchase.notes}</div>
 </div>`: ''}

 <div class="footer">
 Generated by Billing Pro
 </div>
 </body>
 </html>
`;
};

export const printPurchase = async (
 purchase: Purchase,
 businessRaw: BusinessDetails | null,
 t: (key: string) => string = (k) => k,
 language: string = 'en'
) => {
 // 1. Generate HTML
 const html = await getPurchaseHTML(purchase, businessRaw, t, language);
 if (!html) return;

 // 2. Load Config
 const savedConfig = localStorage.getItem('printerConfig');
 
 const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};

 // Reports / documents go to the Reports slot (fall back to the old regular printer)
 const reportSlot = getSlotForPurpose(fullConfig, 'report');
 const config = fullConfig.regular || {};
 const printerName = reportSlot?.printerName || config.printerName || fullConfig.selectedPrinter || '';

 // 3. Print
 // 3. Print
 await printContent(html, {
 selectedPrinter: printerName,
 silent: true,
 pageSize: 'a4' // Defaulting to A4 for purchases
 });
};



export const printPaymentReceipt = async (
 payment: { amount: number, date: Date, mode: string, note?: string, id?: string | number },
 customer: { name: string, phone?: string, balance?: number },
 businessRaw: BusinessDetails | null
) => {
 const business = businessRaw || { name: 'Business', address: '', phone: '', email: '' };

 // 1. Load Config
 const savedConfig = localStorage.getItem('printerConfig');
 
 const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};
 const useThermal = fullConfig.printerType === 'thermal';

 let html: string | null = '';
 let printerName = '';
 let pageSize = 'A4';

 // Generate HTML based on type
 html = await getPaymentReceiptHTML(payment, customer, business);

 const receiptSlot = getSlotForPurpose(fullConfig, 'receipt');

 if (useThermal) {
 printerName = receiptSlot?.printerName || fullConfig.thermal?.printerName || fullConfig.selectedPrinter || '';
 pageSize = receiptSlot?.paperSize === '58mm' ? '58mm' : '80mm';
 } else {
 printerName = receiptSlot?.printerName || fullConfig.regular?.printerName || fullConfig.selectedPrinter || '';
 pageSize = 'A5';
 }

 if (html) {
 await printContent(html, {
 selectedPrinter: printerName,
 silent: true,
 pageSize: pageSize,
 copies: receiptSlot?.copies || 1
 });
 }
};

// --- KITCHEN PRINTER (SIMPLIFIED THERMAL) ---
export const getKitchenTicketHTML = async (invoice: Invoice) => {
 // 1. App Settings (Language/Format)
 const savedConfig = localStorage.getItem('printerConfig');
 const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};

 const savedAppSettings = localStorage.getItem('appSettings');
 const appSettings = savedAppSettings ? JSON.parse(savedAppSettings) : { dateFormat: 'dd/MM/yyyy' };

 const formatDate = (date: Date) => {
 try {
 return format(date, appSettings.dateFormat + ' hh:mm a');
 } catch (e) { return date.toISOString(); }
 };

 // --- LANGUAGE & RTL ---
 const printLanguage = fullConfig.printLanguage || 'english';
 const isBilingual = printLanguage === 'bilingual';
 const isRtl = printLanguage === 'arabic' || printLanguage === 'ar';
 const t = (en: string, ar: string) => isBilingual ?`${en} / <span dir="rtl"style="font-family: Arial, sans-serif;">${ar}</span>`: (isRtl ? ar : en);

 const getOrderTypeLabel = (type: string, tFunc: (en: string, ar: string) => string) => {
 if (appSettings.customOrderTypes?.[type]) return appSettings.customOrderTypes[type].label;
 return type === 'dine_in' ? tFunc('DINE-IN', 'محلي') : type === 'parcel' ? tFunc('PARCEL', 'سفري') : type === 'pickup' ? tFunc('PICKUP', 'استلام') : tFunc('DELIVERY', 'توصيل');
 };

 // CSS specifically for Kitchen (usually 80mm)
 const css =`
 @page { margin: 0; size: 80mm auto; }
 body { 
 font-family: 'Segoe UI', Tahoma, sans-serif; 
 font-size: 13px; 
 margin: 0; padding: 3mm 2mm; width: 64mm; 
 color: #000;
 direction: ${isRtl ? 'rtl' : 'ltr'};
 }
 .header { text-align: center; border-bottom: 2px dashed #000; padding-bottom: 5px; margin-bottom: 10px; }
 .ticket-title { font-size: 16px; font-weight: 900; text-transform: uppercase; margin-bottom: 2px; }
 .order-no { font-size: 13px; font-weight: bold; }
 .meta { font-size: 11px; margin-bottom: 2px; }
 
 .item-line { margin-bottom: 6px; padding-bottom: 6px; border-bottom: 1px dashed #ccc; display: flex; justify-content: space-between; align-items: start;}
 .item-details { flex: 1; padding-right: 5px; }
 .item-name { font-weight: 900; font-size: 14px; line-height: 1.1; }
 .item-name-ar { font-weight: bold; font-size: 12px; line-height: 1.1; margin-top: 2px; }
 .item-qty { font-weight: 900; font-size: 18px; text-align: center; white-space: nowrap; padding-left: 8px; border-left: 2px solid #000; min-width: 40px; }
 
 .footer { text-align: center; margin-top: 15px; font-size: 10px; }
`;

 return`
 <!DOCTYPE html>
 <html dir="${isRtl ? 'rtl' : 'ltr'}">
 <head>
 <meta charset="UTF-8">
 <style>${css}</style>
 </head>
 <body>
 <div class="header">
 <div class="ticket-title">${t('KITCHEN TICKET', 'تذكرة المطبخ')}</div>
 ${invoice.tokenNumber ?`<div style="text-align: center; margin: 5px 0; line-height: 1.1;">
 <div style="font-size: 11px; font-weight: bold; text-transform: uppercase;">${t('TOKEN NUMBER', 'رقم الطلب')}</div>
 <div style="font-size: 32px; font-weight: 900;">#${invoice.tokenNumber}</div>
 </div>`: ''}
 <div class="order-no"style="${invoice.tokenNumber ? 'font-size:11px; font-weight:normal;' : ''}">
 ${t('Order', 'الطلب')} #${invoice.invoiceNumber}
 </div>
  ${invoice.orderType ?`<div style="margin: 8px 0; padding: 4px; font-size: 18px; font-weight: 900; border: 2px dashed #000; text-transform: uppercase;">${getOrderTypeLabel(invoice.orderType, t)}${(invoice as any).tableNumber ? ` — ${(invoice as any).tableNumber}` : ''}</div>`: ''}
  <div class="meta">${t('Date', 'التاريخ')}: ${formatDate(new Date(invoice.createdAt))}</div>
 ${invoice.customerName && invoice.customerName !== 'Walk-in Customer' && invoice.customerName !== 'عميل نقدي' ?
`<div class="meta">Cust: ${invoice.customerName}</div>`: ''}
 </div>

 <div>
 <!-- Items Header -->
 <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: bold; text-decoration: underline; margin-bottom: 8px; padding-bottom: 4px; border-bottom: 2px solid #000;">
 <span>${t('ITEM', 'الصنف')}</span>
 <span>${t('QTY/WT', 'الكمية/الوزن')}</span>
 </div>

 ${invoice.items.map(item =>`
 <div class="item-line">
 <div class="item-details">
 <div class="item-name">${item.name}${item.selectedVariant ? ` (${item.selectedVariant})` : ''}</div>
 ${(isBilingual && (item.arabicName || item.nameAr)) ?`<div class="item-name-ar">${item.arabicName || item.nameAr}</div>`: ''}
 ${(item.selectedModifiers && item.selectedModifiers.length > 0) ? `<div style="font-size: 11px; font-weight: bold; margin-top: 2px;">+ ${item.selectedModifiers.join(', ')}</div>` : ''}
 ${item.itemNote ? `<div style="font-size: 11px; font-style: italic; font-weight: bold; margin-top: 2px;">Note: ${item.itemNote}</div>` : ''}
 ${item.serialNumber ? `<div style="font-size: 11px; font-weight: bold; margin-top: 2px;">S/N: ${item.serialNumber}</div>` : ''}
 </div>
 <div class="item-qty">${item.quantity}${item.unit === 'kg' ? '<span style="font-size: 14px; margin-left: 2px;">kg</span>' : ''}</div>
 </div>
`).join('')}
 </div>

 ${invoice.notes ?`
 <div style="margin-top: 15px; padding-top: 10px; border-top: 2px dashed #000;">
 <div style="font-weight: bold; font-size: 14px; text-decoration: underline; margin-bottom: 5px;">${t('NOTES', 'ملاحظات')}:</div>
 <div style="font-size: 16px; font-weight: bold; white-space: pre-wrap;">${invoice.notes}</div>
 </div>
`: ''}

 <div class="footer">
 --- End of Ticket ---
 </div>
 </body>
 </html>
`;
};

export const generateKitchenTicketPDF = async (invoice: Invoice, forcePrint: boolean = false) => {
 // 1. Load Config
 const savedConfig = localStorage.getItem('printerConfig');
 const fullConfig = savedConfig ? JSON.parse(savedConfig) : {};

 // 2 & 3. Pick kitchen printer target(s) from slots (legacy fields when no slots)
 const hasSlots = Array.isArray(fullConfig.slots);
 let targets: Array<{ printerName?: string; paperSize: string; copies: number }> = [];

 if (hasSlots) {
   const active = getPrinterSlots(fullConfig).filter(s => s.purpose === 'kitchen' && s.enabled);
   if (!forcePrint && active.length === 0) {
     console.log("Kitchen printing skipped: Disabled in settings.");
     return;
   }
   targets = active
     .map(s => ({ printerName: s.printerName || undefined, paperSize: s.paperSize || '80mm', copies: s.copies || 1 }));
   if (targets.length === 0 && forcePrint) {
     targets = [{ printerName: fullConfig.thermal?.printerName || undefined, paperSize: '80mm', copies: 1 }];
   }
   if (targets.length === 0) {
     console.error("Kitchen printing skipped: No kitchen printer configured. Add a Kitchen Ticket slot in Settings > Invoice & Print.");
     return;
   }
 } else {
   if (!forcePrint && !fullConfig.kitchen?.enabled) {
     console.log("Kitchen printing skipped: Disabled in settings.");
     return;
   }
   const kitchenPrinterName = fullConfig.kitchen?.printerName || (forcePrint ? fullConfig.thermal?.printerName : undefined);
   if (!kitchenPrinterName && !forcePrint) {
     console.error("Kitchen printing skipped: No kitchen printer configured. Configure one in Settings > Print > Kitchen Printer.");
     return;
   }
   targets = [{ printerName: kitchenPrinterName, paperSize: fullConfig.kitchen?.paperSize || '80mm', copies: fullConfig.kitchen?.copies || 1 }];
 }

 // 4. Generate HTML
 const html = await getKitchenTicketHTML(invoice);
 if (!html) return;

 // 5. Send to each kitchen printer
 for (const target of targets) {
   console.log(`Generating Kitchen Ticket — Printer:"${target.printerName || 'System Dialog'}", Copies: ${target.copies}, Paper: ${target.paperSize}`);
   await printContent(html, {
     selectedPrinter: target.printerName,
     silent: true,
     pageSize: target.paperSize,
     copies: target.copies
   });
 }
};
