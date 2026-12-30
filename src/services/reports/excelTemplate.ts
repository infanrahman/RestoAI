import { format as fmtDate } from 'date-fns';
import type { CellValue, ColumnFormat, ReportContext, ReportDocument, ReportKpi, ReportStatement, ReportTable } from './types';
import {
  ar, buildReference, buildTableRows, en, formatPeriod, formatValue, isNumericFormat, isRTL,
  resolveOrientation, toDate, toNumber,
} from './format';
import { formatBusinessAddress } from './business';

// ExcelJS types are only used for annotations; the library itself is lazy-loaded.
type Workbook = import('exceljs').Workbook;
type Worksheet = import('exceljs').Worksheet;
type Fill = import('exceljs').Fill;
type Borders = Partial<import('exceljs').Borders>;

const C = {
  accent: 'FF1E3A5F',
  accent2: 'FF2F5D8A',
  accentSoft: 'FFEEF3F8',
  gold: 'FFB08D57',
  ink: 'FF0F172A',
  text: 'FF1F2937',
  muted: 'FF64748B',
  line: 'FFD9E0E8',
  lineSoft: 'FFEDF1F5',
  zebra: 'FFF8FAFC',
  totalFill: 'FFF1F5F9',
  white: 'FFFFFFFF',
  pos: 'FF15803D',
  neg: 'FFB91C1C',
};

const FONT = 'Calibri';
const solid = (argb: string): Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin = (argb = C.line) => ({ style: 'thin' as const, color: { argb } });

const numFmt = (format: ColumnFormat | undefined, decimals: number): string | undefined => {
  const dec = decimals > 0 ? '.' + '0'.repeat(decimals) : '';
  switch (format) {
    case 'currency':
    case 'number': return `#,##0${dec}_);[Red](#,##0${dec});"–"_)`;
    case 'integer': return '#,##0_);[Red](#,##0);"–"_)';
    case 'quantity': return '#,##0.###;[Red]-#,##0.###;"–"';
    case 'percent': return '0.0"%";[Red]-0.0"%"';
    case 'date': return 'dd-mmm-yyyy';
    case 'datetime': return 'dd-mmm-yyyy hh:mm AM/PM';
    case 'time': return 'hh:mm AM/PM';
    default: return undefined;
  }
};

/** ExcelJS stores dates as UTC; shift so the sheet shows local wall-clock time. */
const excelDate = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000);

const toExcelValue = (v: CellValue, format?: ColumnFormat): string | number | Date | null => {
  if (v === null || v === undefined || v === '') return null;
  if (format === 'date' || format === 'datetime' || format === 'time') {
    const d = toDate(v);
    return d ? excelDate(d) : String(v);
  }
  if (isNumericFormat(format)) return toNumber(v);
  return typeof v === 'number' ? v : String(v);
};

const escFooter = (s: string) => s.replace(/&/g, '&&');

const colLetter = (n: number) => {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
};

class SheetWriter {
  row = 1;
  /** Track content widths per column (characters). */
  widths: number[] = [];
  ws: Worksheet;
  N: number;
  ctx: ReportContext;

  constructor(ws: Worksheet, N: number, ctx: ReportContext) {
    this.ws = ws;
    this.N = N;
    this.ctx = ctx;
    this.widths = Array(N + 1).fill(0);
  }

  merge(r: number, c1: number, c2: number) {
    if (c2 > c1) this.ws.mergeCells(r, c1, r, c2);
    return this.ws.getCell(r, c1);
  }

  track(col: number, text: string) {
    const len = Math.max(...String(text).split('\n').map(s => s.length));
    if (len > this.widths[col]) this.widths[col] = len;
  }

  /** A full-width merged text line. */
  line(text: string, font: Partial<import('exceljs').Font>, opts: { fill?: string; height?: number; align?: 'left' | 'center' | 'right'; border?: Borders } = {}) {
    const cell = this.merge(this.row, 1, this.N);
    cell.value = text;
    cell.font = { name: FONT, size: 10, color: { argb: C.text }, ...font };
    cell.alignment = { vertical: 'middle', horizontal: opts.align || 'left', wrapText: true };
    if (opts.fill) for (let c = 1; c <= this.N; c++) this.ws.getCell(this.row, c).fill = solid(opts.fill);
    if (opts.border) for (let c = 1; c <= this.N; c++) this.ws.getCell(this.row, c).border = opts.border;
    if (opts.height) this.ws.getRow(this.row).height = opts.height;
    this.row += 1;
    return cell;
  }

  blank(height = 8) {
    this.ws.getRow(this.row).height = height;
    this.row += 1;
  }

  sectionTitle(text: string) {
    const cell = this.line(text.toUpperCase(), { bold: true, size: 11, color: { argb: C.accent } }, { height: 20 });
    for (let c = 1; c <= this.N; c++) this.ws.getCell(this.row - 1, c).border = { bottom: { style: 'medium', color: { argb: C.gold } } };
    return cell;
  }

  /** Label (spanning the first columns) + value (spanning the rest). */
  pair(label: string, value: string | number | Date | null, format?: ColumnFormat, opts: { bold?: boolean; color?: string } = {}) {
    const split = Math.max(1, Math.min(this.N - 1, Math.ceil(this.N / 3)));
    const l = this.merge(this.row, 1, split);
    l.value = label;
    l.font = { name: FONT, size: 9.5, bold: true, color: { argb: C.muted } };
    l.alignment = { vertical: 'middle' };
    for (let c = 1; c <= split; c++) {
      const cell = this.ws.getCell(this.row, c);
      cell.fill = solid('FFF7F9FB');
      cell.border = { bottom: thin(C.lineSoft) };
    }
    const v = this.merge(this.row, split + 1, this.N);
    v.value = value as any;
    v.font = { name: FONT, size: 10, bold: opts.bold ?? true, color: { argb: opts.color || C.ink } };
    v.alignment = { vertical: 'middle', horizontal: 'left' };
    const nf = numFmt(format, this.ctx.decimals);
    if (nf) v.numFmt = nf;
    for (let c = split + 1; c <= this.N; c++) this.ws.getCell(this.row, c).border = { bottom: thin(C.lineSoft) };
    this.row += 1;
  }
}

const writeLetterhead = async (w: SheetWriter, wb: Workbook, ctx: ReportContext) => {
  const b = ctx.business;
  const startRow = w.row;
  for (const l of b.headerLines || []) w.line(l, { size: 10, bold: true, color: { argb: C.accent2 } });
  w.line(b.name, { size: 18, bold: true, color: { argb: C.accent } }, { height: 28 });
  const address = formatBusinessAddress(b);
  if (address) w.line(address, { size: 9.5, color: { argb: C.muted } });
  const contacts = [b.phone ? `${en('phone')}: ${b.phone}` : '', b.email].filter(Boolean).join('   |   ');
  if (contacts) w.line(contacts, { size: 9.5, color: { argb: C.muted } });
  const tax = [
    b.vatNo ? `${en('vatNo')} ${b.vatNo}  (${ar('vatNo')})` : '',
    b.crNo ? `${en('crNo')} ${b.crNo}  (${ar('crNo')})` : '',
  ].filter(Boolean).join('      •      ');
  w.line(tax || ' ', { size: 9.5, bold: true, color: { argb: C.accent } }, {
    fill: C.accentSoft, height: 20,
    border: { top: { style: 'medium', color: { argb: C.accent } }, bottom: thin() },
  });

  // Logo (top-right). ExcelJS supports png / jpeg / gif.
  const m = /^data:image\/(png|jpe?g|gif);base64,(.+)$/i.exec(b.logoUrl || '');
  if (m) {
    try {
      const ext = m[1].toLowerCase().startsWith('jp') ? 'jpeg' : (m[1].toLowerCase() as 'png' | 'gif');
      const id = wb.addImage({ base64: m[2], extension: ext });
      const rows = Math.max(2, w.row - startRow - 1);
      w.ws.addImage(id, {
        tl: { col: Math.max(0, w.N - 2), row: startRow - 1 + 0.15 },
        ext: { width: 130, height: Math.min(60, rows * 18) },
        editAs: 'oneCell',
      } as any);
    } catch (e) {
      console.warn('Excel export: logo could not be embedded', e);
    }
  }
};

const writeTitle = (w: SheetWriter, doc: ReportDocument, ctx: ReportContext, reference: string, at: Date) => {
  w.blank(10);
  w.line(doc.title.toUpperCase(), { size: 15, bold: true, color: { argb: C.ink } }, { height: 24 });
  if (doc.titleAlt) w.line(doc.titleAlt, { size: 12, bold: true, color: { argb: C.accent2 } });
  if (doc.subtitle) w.line(doc.subtitle, { size: 9.5, italic: true, color: { argb: C.muted } });
  w.blank(6);
  const period = formatPeriod(doc.period);
  if (period) w.pair(`${en('period')} / ${ar('period')}`, period);
  w.pair(`${en('reference')} / ${ar('reference')}`, reference);
  w.pair(`${en('generatedOn')} / ${ar('generatedOn')}`, fmtDate(at, 'dd MMM yyyy, hh:mm a'));
  if (ctx.generatedBy) w.pair(`${en('generatedBy')} / ${ar('generatedBy')}`, ctx.generatedBy);
  if (ctx.branchName) w.pair(`${en('branch')} / ${ar('branch')}`, ctx.branchName);
  w.pair(`${en('currency')} / ${ar('currency')}`, ctx.currency);
  for (const m of doc.meta || []) w.pair(m.label, m.value);
};

const writeKpis = (w: SheetWriter, items: ReportKpi[], title?: string) => {
  w.blank(10);
  w.sectionTitle(title || `${en('summary')} / ${ar('summary')}`);
  for (const k of items) {
    const numeric = typeof k.value === 'number';
    const color = numeric && k.tone
      ? (k.tone === 'auto' ? ((k.value as number) < 0 ? C.neg : (k.value as number) > 0 ? C.pos : C.ink) : k.tone === 'positive' ? C.pos : k.tone === 'negative' ? C.neg : C.ink)
      : C.ink;
    w.pair(k.label, numeric ? (k.value as number) : String(k.value), numeric ? (k.format || 'currency') : undefined, { color });
  }
};

interface TableLayout { headerRow: number; firstDataRow: number; lastRow: number; filterable: boolean }

const writeTable = (w: SheetWriter, table: ReportTable, ctx: ReportContext): TableLayout => {
  const { ws } = w;
  const serial = table.serial !== false;
  const cols = table.columns;
  const off = serial ? 1 : 0;
  const lastCol = cols.length + off;

  w.blank(10);
  if (table.title) w.sectionTitle(table.title);

  // Header
  const headerRow = w.row;
  const hdr = ws.getRow(headerRow);
  const headers = [...(serial ? ['#'] : []), ...cols.map(c => (c.format === 'currency' ? `${c.header} (${ctx.currency})` : c.header))];
  headers.forEach((h, i) => {
    const cell = hdr.getCell(i + 1);
    cell.value = h;
    cell.font = { name: FONT, size: 10, bold: true, color: { argb: C.white } };
    cell.fill = solid(C.accent);
    const c = i - off >= 0 ? cols[i - off] : undefined;
    const right = c && (c.align === 'right' || (!c.align && isNumericFormat(c.format)));
    cell.alignment = { vertical: 'middle', horizontal: i < off ? 'center' : c?.align === 'center' ? 'center' : right ? 'right' : 'left', wrapText: true };
    cell.border = { top: thin(C.accent), bottom: thin(C.accent), left: thin(C.accent), right: thin(C.accent) };
    w.track(i + 1, h);
  });
  hdr.height = 22;
  w.row += 1;
  const firstDataRow = w.row;

  const rows = buildTableRows(table);
  if (rows.length === 0) {
    const cell = w.merge(w.row, 1, w.N);
    cell.value = table.emptyText || en('noRecords');
    cell.font = { name: FONT, italic: true, color: { argb: C.muted } };
    cell.alignment = { horizontal: 'center' };
    w.row += 1;
    return { headerRow, firstDataRow, lastRow: w.row - 1, filterable: false };
  }

  const firstTotalIdx = cols.findIndex(c => c.total);
  const labelEnd = (firstTotalIdx === -1 ? cols.length : firstTotalIdx) + off;
  let groupStart = firstDataRow;
  let lastDataRow = firstDataRow;
  let zebra = 0;

  const writeTotal = (label: string, sums: Record<string, number>, kind: 'subtotal' | 'grand', fromRow: number, toRow: number) => {
    const r = w.row;
    if (labelEnd >= 1) {
      const lc = w.merge(r, 1, labelEnd);
      lc.value = label;
    }
    for (let ci = 1; ci <= lastCol; ci++) {
      const cell = ws.getCell(r, ci);
      const c = ci - off - 1 >= 0 ? cols[ci - off - 1] : undefined;
      if (c?.total && ci > labelEnd) {
        const L = colLetter(ci);
        cell.value = { formula: `SUBTOTAL(9,${L}${fromRow}:${L}${toRow})`, result: sums[c.key] || 0 } as any;
        cell.numFmt = numFmt(c.format, ctx.decimals) || '#,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      }
      cell.font = { name: FONT, size: kind === 'grand' ? 11 : 10, bold: true, color: { argb: C.ink } };
      cell.fill = solid(kind === 'grand' ? C.totalFill : 'FFFBFCFD');
      cell.border = kind === 'grand'
        ? { top: { style: 'medium', color: { argb: C.accent } }, bottom: { style: 'double', color: { argb: C.accent } } }
        : { top: thin('FFB6C3D1'), bottom: thin() };
    }
    ws.getRow(r).height = kind === 'grand' ? 22 : 18;
    w.row += 1;
  };

  for (const r of rows) {
    if (r.kind === 'group') {
      const cell = w.merge(w.row, 1, lastCol);
      cell.value = `${r.label}   (${r.count} ${en('records')})`;
      cell.font = { name: FONT, size: 10, bold: true, color: { argb: C.accent } };
      for (let ci = 1; ci <= lastCol; ci++) {
        ws.getCell(w.row, ci).fill = solid(C.accentSoft);
        ws.getCell(w.row, ci).border = { top: thin(), bottom: thin() };
      }
      w.row += 1;
      groupStart = w.row;
      zebra = 0;
      continue;
    }
    if (r.kind === 'subtotal') { writeTotal(r.label, r.sums, 'subtotal', groupStart, w.row - 1); continue; }
    if (r.kind === 'grand') { writeTotal(r.label, r.sums, 'grand', firstDataRow, w.row - 1); continue; }

    const xr = ws.getRow(w.row);
    if (serial) {
      const sc = xr.getCell(1);
      sc.value = r.serial;
      sc.alignment = { horizontal: 'center', vertical: 'top' };
      sc.font = { name: FONT, size: 9.5, color: { argb: C.muted } };
    }
    cols.forEach((c, i) => {
      const cell = xr.getCell(i + 1 + off);
      const raw = c.value(r.row);
      cell.value = toExcelValue(raw, c.format) as any;
      const nf = numFmt(c.format, ctx.decimals);
      if (nf) cell.numFmt = nf;
      const right = c.align === 'right' || (!c.align && isNumericFormat(c.format));
      cell.alignment = { vertical: 'top', horizontal: c.align === 'center' ? 'center' : right ? 'right' : 'left', wrapText: !isNumericFormat(c.format) };
      let color = C.text;
      if (c.colorize && isNumericFormat(c.format)) { const n = toNumber(raw); color = n < 0 ? C.neg : n > 0 ? C.pos : C.text; }
      cell.font = { name: FONT, size: 10, color: { argb: color } };
      w.track(i + 1 + off, formatValue(raw, c.format, ctx));
    });
    for (let ci = 1; ci <= lastCol; ci++) {
      const cell = xr.getCell(ci);
      cell.border = { bottom: thin(C.lineSoft) };
      if (zebra % 2 === 1) cell.fill = solid(C.zebra);
    }
    zebra += 1;
    lastDataRow = w.row;
    w.row += 1;
  }

  return { headerRow, firstDataRow, lastRow: lastDataRow, filterable: !table.groupBy };
};

const writeStatement = (w: SheetWriter, s: ReportStatement, ctx: ReportContext) => {
  const { ws } = w;
  const k = s.valueHeaders.length;
  const hasRef = s.lines.some(l => l.ref);
  const labelStart = hasRef ? 2 : 1;
  const labelEnd = Math.max(labelStart, w.N - k);
  w.blank(10);
  if (s.title) w.sectionTitle(s.title);

  // Header
  const hr = w.row;
  if (hasRef) ws.getCell(hr, 1).value = '#';
  w.merge(hr, labelStart, labelEnd).value = 'Description';
  s.valueHeaders.forEach((h, i) => { ws.getCell(hr, labelEnd + 1 + i).value = `${h} (${ctx.currency})`; });
  for (let c = 1; c <= w.N; c++) {
    const cell = ws.getCell(hr, c);
    cell.font = { name: FONT, size: 9.5, bold: true, color: { argb: C.muted } };
    cell.alignment = { horizontal: c > labelEnd ? 'right' : c === 1 && hasRef ? 'center' : 'left', vertical: 'middle' };
    cell.border = { bottom: { style: 'medium', color: { argb: C.accent } } };
  }
  ws.getRow(hr).height = 20;
  w.row += 1;

  for (const l of s.lines) {
    const kind = l.kind || 'line';
    if (kind === 'spacer') { w.blank(6); continue; }
    const r = w.row;
    if (hasRef && l.ref) ws.getCell(r, 1).value = l.ref;
    const lc = w.merge(r, labelStart, kind === 'header' ? w.N : labelEnd);
    lc.value = kind === 'header' ? l.label.toUpperCase() : l.label;
    lc.alignment = { indent: (l.indent || 0) * 2, vertical: 'middle' };
    if (kind !== 'header') {
      s.valueHeaders.forEach((_, i) => {
        const v = l.values?.[i];
        if (v === null || v === undefined) return;
        const cell = ws.getCell(r, labelEnd + 1 + i);
        cell.value = v;
        cell.numFmt = numFmt(s.format || 'currency', ctx.decimals)!;
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        w.track(labelEnd + 1 + i, formatValue(v, s.format || 'currency', ctx));
      });
    }
    for (let c = 1; c <= w.N; c++) {
      const cell = ws.getCell(r, c);
      const isTotal = kind === 'total';
      cell.font = {
        name: FONT,
        size: isTotal ? 11 : 10,
        bold: kind !== 'line',
        color: { argb: kind === 'header' ? C.accent : (c === 1 && hasRef ? C.muted : C.ink) },
      };
      if (kind === 'header') cell.fill = solid(C.accentSoft);
      if (isTotal) cell.fill = solid(C.totalFill);
      cell.border = isTotal
        ? { top: { style: 'medium', color: { argb: C.accent } }, bottom: { style: 'double', color: { argb: C.accent } } }
        : kind === 'subtotal' ? { top: thin('FF94A3B8'), bottom: thin(C.lineSoft) } : { bottom: thin(C.lineSoft) };
    }
    if (l.tone && kind !== 'header') {
      s.valueHeaders.forEach((_, i) => {
        const v = l.values?.[i];
        if (v === null || v === undefined) return;
        const tone = l.tone === 'auto' ? (v < 0 ? 'negative' : v > 0 ? 'positive' : 'neutral') : l.tone;
        const cell = ws.getCell(r, labelEnd + 1 + i);
        cell.font = { ...cell.font, color: { argb: tone === 'positive' ? C.pos : tone === 'negative' ? C.neg : C.ink } };
      });
    }
    ws.getRow(r).height = kind === 'total' ? 22 : 18;
    w.row += 1;
  }
};

export interface ExcelBuildResult { buffer: ArrayBuffer; reference: string }

export const buildReportWorkbook = async (doc: ReportDocument, ctx: ReportContext): Promise<ExcelBuildResult> => {
  const mod: any = await import('exceljs');
  const ExcelJS = mod.default ?? mod;
  const at = ctx.generatedAt || new Date();
  const reference = buildReference(doc, at);
  const orientation = resolveOrientation(doc);
  const rtl = isRTL(ctx.language);

  const wb: Workbook = new ExcelJS.Workbook();
  wb.creator = ctx.generatedBy || ctx.appName || 'Billing App';
  wb.company = ctx.business.name;
  wb.title = doc.title;
  wb.subject = formatPeriod(doc.period);
  wb.created = at;
  wb.modified = at;

  const sheetName = doc.title.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || 'Report';
  const tableCols = doc.sections.map(s => (s.type === 'table' ? s.table.columns.length + (s.table.serial !== false ? 1 : 0) : 0));
  const N = Math.max(5, ...tableCols);

  const ws = wb.addWorksheet(sheetName, {
    properties: { defaultRowHeight: 17 },
    views: [{ showGridLines: false, rightToLeft: rtl }],
    pageSetup: {
      paperSize: 9, // A4
      orientation,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.25, footer: 0.3 },
    },
    headerFooter: {
      oddFooter: `&L&8${escFooter(ctx.business.name)} — ${escFooter(doc.title)}&C&8Page &P of &N&R&8${escFooter(reference)}`,
      evenFooter: `&L&8${escFooter(ctx.business.name)} — ${escFooter(doc.title)}&C&8Page &P of &N&R&8${escFooter(reference)}`,
    },
  });

  const w = new SheetWriter(ws, N, ctx);
  await writeLetterhead(w, wb, ctx);
  writeTitle(w, doc, ctx, reference, at);

  const tableLayouts: TableLayout[] = [];
  for (const s of doc.sections) {
    if (s.type === 'kpis') writeKpis(w, s.items, s.title);
    else if (s.type === 'table') tableLayouts.push(writeTable(w, s.table, ctx));
    else if (s.type === 'statement') writeStatement(w, s.statement, ctx);
    else if (s.type === 'highlight') {
      w.blank(10);
      const r = w.row;
      const lc = w.merge(r, 1, N - 2);
      lc.value = s.caption ? `${s.label}\n${s.caption}` : s.label;
      const vc = w.merge(r, N - 1, N);
      vc.value = s.value;
      vc.numFmt = numFmt(s.format || 'currency', ctx.decimals)!;
      const tone = s.tone === 'auto' || !s.tone ? (s.value < 0 ? 'negative' : s.value > 0 ? 'positive' : 'neutral') : s.tone;
      const color = tone === 'positive' ? C.pos : tone === 'negative' ? C.neg : C.ink;
      for (let c = 1; c <= N; c++) {
        const cell = ws.getCell(r, c);
        cell.fill = solid(C.accentSoft);
        cell.border = { top: { style: 'medium', color: { argb: color } }, bottom: { style: 'medium', color: { argb: color } } };
      }
      lc.font = { name: FONT, size: 12, bold: true, color: { argb: C.ink } };
      lc.alignment = { vertical: 'middle', wrapText: true };
      vc.font = { name: FONT, size: 15, bold: true, color: { argb: color } };
      vc.alignment = { vertical: 'middle', horizontal: 'right' };
      ws.getRow(r).height = s.caption ? 36 : 28;
      w.row += 1;
    } else if (s.type === 'note') {
      w.blank(8);
      w.line(s.title ? `${s.title}: ${s.text}` : s.text, { size: 9.5, italic: true, color: { argb: C.muted } }, { fill: 'FFFCFAF6' });
    }
  }

  if (doc.notes?.length) {
    w.blank(10);
    w.sectionTitle(`${en('notes')} / ${ar('notes')}`);
    for (const n of doc.notes) w.line(`•  ${n}`, { size: 9.5, color: { argb: 'FF475569' } });
  }

  if (doc.signatures) {
    const labels = Array.isArray(doc.signatures) ? doc.signatures : [`${en('preparedBy')} / ${ar('preparedBy')}`, `${en('reviewedBy')} / ${ar('reviewedBy')}`, `${en('approvedBy')} / ${ar('approvedBy')}`];
    w.blank(14); w.blank(14); w.blank(14);
    const per = Math.max(1, Math.floor(N / labels.length));
    labels.forEach((label, i) => {
      const c1 = i * per + 1;
      const c2 = i === labels.length - 1 ? N : c1 + per - 1;
      const cell = w.merge(w.row, c1, Math.max(c1, c2 - (i === labels.length - 1 ? 0 : 1)));
      cell.value = label;
      cell.font = { name: FONT, size: 9.5, bold: true, color: { argb: C.ink } };
      for (let c = c1; c <= Math.max(c1, c2 - (i === labels.length - 1 ? 0 : 1)); c++) ws.getCell(w.row, c).border = { top: thin('FF475569') };
    });
    w.row += 1;
  }

  w.blank(12);
  w.line(`— End of Report · نهاية التقرير —   ${en('systemGenerated')}`, { size: 8.5, color: { argb: 'FF94A3B8' } }, { align: 'center' });

  // Column widths from content (letterhead / meta cells are merged so they don't distort widths).
  for (let c = 1; c <= N; c++) {
    const isSerial = tableCols.some(n => n > 0) && c === 1 && doc.sections.some(s => s.type === 'table' && s.table.serial !== false);
    ws.getColumn(c).width = isSerial ? 6 : Math.min(48, Math.max(12, w.widths[c] + 3));
  }

  // Single main table => freeze its header, repeat it on printed pages and enable filters.
  if (tableLayouts.length === 1) {
    const t = tableLayouts[0];
    ws.views = [{ state: 'frozen', ySplit: t.headerRow, xSplit: 0, topLeftCell: `A${t.headerRow + 1}`, activeCell: `A${t.headerRow + 1}`, showGridLines: false, rightToLeft: rtl } as any];
    ws.pageSetup.printTitlesRow = `${t.headerRow}:${t.headerRow}`;
    if (t.filterable && t.lastRow > t.headerRow) {
      const lastColIdx = doc.sections.find(s => s.type === 'table') as any;
      const n = lastColIdx.table.columns.length + (lastColIdx.table.serial !== false ? 1 : 0);
      ws.autoFilter = { from: { row: t.headerRow, column: 1 }, to: { row: t.lastRow, column: n } };
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  return { buffer: buffer as ArrayBuffer, reference };
};
