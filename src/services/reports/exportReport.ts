import { Capacitor } from '@capacitor/core';
import type { ExportFormat, ReportContext, ReportDocument } from './types';
import { renderReportHTML } from './htmlTemplate';
import { defaultFileName } from './format';
import { printContent } from '../printerService';
import { getPrinterSlots } from '../printerSlots';

export interface ExportResult {
  success: boolean;
  canceled?: boolean;
  filePath?: string;
  error?: string;
}

const readPrinterConfig = (): any => {
  try { return JSON.parse(localStorage.getItem('printerConfig') || '{}') || {}; } catch { return {}; }
};

const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
};

const browserDownload = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};

/** Saves a base64 file in the app's Documents folder and opens the native share sheet (Android / iOS). */
const saveAndShareNative = async (base64: string, fileName: string, title: string): Promise<ExportResult> => {
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const { Share } = await import('@capacitor/share');
  const written = await Filesystem.writeFile({ path: fileName, data: base64, directory: Directory.Documents, recursive: true });
  try {
    await Share.share({ title, url: written.uri, dialogTitle: title });
  } catch {
    // User dismissed the share sheet — the file is still saved.
  }
  return { success: true, filePath: written.uri };
};

// ---------------------------------------------------------------------------
// PDF on mobile / web: render off-screen and paginate at safe row boundaries.
// ---------------------------------------------------------------------------

const renderPdfOnDevice = async (doc: ReportDocument, ctx: ReportContext): Promise<{ base64: string; blob: Blob }> => {
  const { html, orientation, reference, footerLeft } = renderReportHTML(doc, ctx, 'image');
  const landscape = orientation === 'landscape';
  const widthPx = landscape ? 1123 : 794;

  const iframe = document.createElement('iframe');
  Object.assign(iframe.style, { position: 'fixed', left: '-20000px', top: '0', width: `${widthPx}px`, height: '1200px', border: '0', visibility: 'hidden' });
  document.body.appendChild(iframe);

  try {
    const idoc = iframe.contentDocument!;
    idoc.open();
    idoc.write(html);
    idoc.close();
    await new Promise<void>(resolve => {
      if (idoc.readyState === 'complete') resolve();
      else iframe.onload = () => resolve();
      setTimeout(resolve, 1500);
    });
    await Promise.all(Array.from(idoc.images).map(img => (img.complete ? Promise.resolve() : new Promise(r => { img.onload = img.onerror = () => r(null); }))));
    if ((idoc as any).fonts?.ready) await (idoc as any).fonts.ready;

    const pageEl = idoc.querySelector('.page') as HTMLElement;
    iframe.style.height = `${pageEl.scrollHeight + 50}px`;

    const html2canvas = (await import('html2canvas')).default;
    const scale = 2;
    const canvas = await html2canvas(pageEl, { scale, useCORS: true, backgroundColor: '#ffffff', windowWidth: widthPx, logging: false });

    // Safe page-break candidates (bottom edge of rows / blocks), in CSS px relative to the page element.
    const top = pageEl.getBoundingClientRect().top;
    const breaks = Array.from(pageEl.querySelectorAll('tr, .letterhead, .tax-band, .title-block, .kpis, .highlight, .notes, .signatures, .section-title, .table-caption, .end-mark'))
      .map(el => Math.round((el as HTMLElement).getBoundingClientRect().bottom - top))
      .sort((a, b) => a - b);

    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({ orientation: landscape ? 'l' : 'p', unit: 'mm', format: 'a4', compress: true });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const topMm = 6;
    const bottomMm = 12;
    const pxPerMm = widthPx / pageW;
    const pageContentPx = Math.floor((pageH - topMm - bottomMm) * pxPerMm);
    const totalPx = pageEl.scrollHeight;

    const slices: [number, number][] = [];
    let start = 0;
    while (start < totalPx - 1) {
      const limit = start + pageContentPx;
      let end = totalPx;
      if (limit < totalPx) {
        const candidates = breaks.filter(b => b > start + pageContentPx * 0.35 && b <= limit);
        end = candidates.length ? candidates[candidates.length - 1] : limit;
      }
      slices.push([start, end]);
      start = end;
    }

    slices.forEach(([s, e], i) => {
      if (i > 0) pdf.addPage();
      const part = document.createElement('canvas');
      part.width = canvas.width;
      part.height = Math.max(1, Math.round((e - s) * scale));
      const pctx = part.getContext('2d')!;
      pctx.fillStyle = '#ffffff';
      pctx.fillRect(0, 0, part.width, part.height);
      pctx.drawImage(canvas, 0, Math.round(s * scale), canvas.width, part.height, 0, 0, canvas.width, part.height);
      pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', 0, topMm, pageW, (e - s) / pxPerMm, undefined, 'FAST');

      // Footer
      pdf.setDrawColor(217, 224, 232);
      pdf.setLineWidth(0.2);
      pdf.line(10, pageH - bottomMm + 3, pageW - 10, pageH - bottomMm + 3);
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 116, 139);
      // Latin-only footer text (jsPDF core fonts have no Arabic glyphs).
      const asciiLeft = footerLeft.replace(/[^\x20-\x7E]/g, '').trim();
      pdf.text(asciiLeft, 10, pageH - 5);
      pdf.text(`Page ${i + 1} of ${slices.length}`, pageW / 2, pageH - 5, { align: 'center' });
      pdf.text(reference, pageW - 10, pageH - 5, { align: 'right' });
    });

    pdf.setProperties({ title: doc.title, subject: doc.title, author: ctx.business.name, creator: ctx.appName || 'Billing App' });
    const base64 = pdf.output('datauristring').split(',')[1];
    const blob = pdf.output('blob');
    return { base64, blob };
  } finally {
    document.body.removeChild(iframe);
  }
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const exportReport = async (doc: ReportDocument, format: ExportFormat, ctx: ReportContext): Promise<ExportResult> => {
  const context: ReportContext = { ...ctx, generatedAt: ctx.generatedAt || new Date() };
  const baseName = defaultFileName(doc, context.generatedAt!);

  try {
    if (format === 'print') {
      const { html, orientation } = renderReportHTML(doc, context, 'print');
      const config = readPrinterConfig();
      const slots = getPrinterSlots(config);
      const reportSlot = slots.find(s => s.purpose === 'report' && s.enabled);
      const ok = await printContent(html, {
        selectedPrinter: reportSlot ? (reportSlot.printerName || undefined) : config.regular?.printerName,
        silent: config.enableSilentPrint ?? false,
        pageSize: 'a4',
        orientation,
        // "default" margins let Chromium honour the template's CSS @page margins and page-number boxes.
        margins: { marginType: 'default' },
        copies: 1,
      });
      return { success: !!ok };
    }

    if (format === 'pdf') {
      const fileName = `${baseName}.pdf`;
      if (window.electron?.exportReportPDF) {
        const { html, orientation, reference, footerLeft } = renderReportHTML(doc, context, 'pdf');
        return await window.electron.exportReportPDF({ html, filename: fileName, landscape: orientation === 'landscape', footerLeft, footerRight: reference });
      }
      const { base64, blob } = await renderPdfOnDevice(doc, context);
      if (Capacitor.isNativePlatform()) return await saveAndShareNative(base64, fileName, doc.title);
      browserDownload(blob, fileName);
      return { success: true };
    }

    // Excel
    const { buildReportWorkbook } = await import('./excelTemplate');
    const { buffer } = await buildReportWorkbook(doc, context);
    const fileName = `${baseName}.xlsx`;
    if (window.electron?.saveReportFile) {
      return await window.electron.saveReportFile({ buffer, filename: fileName, filterName: 'Excel Workbook', extensions: ['xlsx'] });
    }
    if (Capacitor.isNativePlatform()) return await saveAndShareNative(arrayBufferToBase64(buffer), fileName, doc.title);
    browserDownload(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName);
    return { success: true };
  } catch (error: any) {
    console.error(`Report export (${format}) failed:`, error);
    return { success: false, error: error?.message || String(error) };
  }
};
