/**
 * Unified report document model.
 *
 * Every report in the app describes its content once as a `ReportDocument`.
 * The same document is then rendered to HTML (print / PDF) and to a styled
 * Excel workbook, so all exports share the same professional layout.
 */

export type CellValue = string | number | Date | null | undefined;

export type ColumnFormat =
  | 'text'
  | 'currency'   // accounting number, negatives in (brackets)
  | 'number'     // decimal number using the app's decimals setting
  | 'integer'
  | 'quantity'   // up to 3 decimals, trailing zeros trimmed
  | 'percent'    // value is already a percentage (e.g. 12.5 => 12.5%)
  | 'date'
  | 'datetime'
  | 'time';

export type Tone = 'positive' | 'negative' | 'neutral' | 'auto';

export interface ReportColumn<T = any> {
  key: string;
  header: string;
  /** Returns the raw (unformatted) value for the cell. */
  value: (row: T) => CellValue;
  format?: ColumnFormat;
  align?: 'left' | 'right' | 'center';
  /** Relative width weight (used for HTML % widths and Excel char widths). */
  width?: number;
  /** Include this column in subtotal / grand total rows. */
  total?: boolean;
  /** Colour negative numbers red and positive green. */
  colorize?: boolean;
  /** Optional badge-style label for text cells (e.g. transaction type). */
  badge?: (row: T) => Tone | undefined;
}

export interface ReportTable<T = any> {
  title?: string;
  columns: ReportColumn<T>[];
  rows: T[];
  /** Groups rows under group header rows; subtotals are added per group. */
  groupBy?: (row: T) => string;
  showSubtotals?: boolean;
  /** Defaults to true when any column has `total: true`. */
  showGrandTotal?: boolean;
  grandTotalLabel?: string;
  /** Show a running "#" serial column. Defaults to true. */
  serial?: boolean;
  emptyText?: string;
}

export interface ReportKpi {
  label: string;
  value: number | string;
  format?: ColumnFormat;
  tone?: Tone;
  hint?: string;
}

export interface StatementLine {
  label: string;
  /** Optional reference / box number shown before the label (e.g. VAT return box). */
  ref?: string;
  values?: (number | null | undefined)[];
  kind?: 'header' | 'line' | 'subtotal' | 'total' | 'spacer';
  indent?: 0 | 1 | 2;
  tone?: Tone;
}

/** A financial-statement style block (label + one or more amount columns). */
export interface ReportStatement {
  title?: string;
  valueHeaders: string[];
  lines: StatementLine[];
  format?: ColumnFormat;
}

export type ReportSection =
  | { type: 'kpis'; title?: string; items: ReportKpi[] }
  | { type: 'table'; table: ReportTable }
  | { type: 'statement'; statement: ReportStatement }
  | { type: 'highlight'; label: string; value: number; format?: ColumnFormat; tone?: Tone; caption?: string }
  | { type: 'note'; title?: string; text: string };

export interface ReportDocument {
  title: string;
  /** Secondary-language title (e.g. Arabic) shown beneath the main title. */
  titleAlt?: string;
  subtitle?: string;
  /** Report type code used in the reference number (e.g. "DBK", "VAT"). */
  code?: string;
  period?: { from?: Date | string | null; to?: Date | string | null; label?: string };
  /** Extra meta shown in the info block (e.g. Party, Category filter). */
  meta?: { label: string; value: string }[];
  orientation?: 'portrait' | 'landscape';
  sections: ReportSection[];
  notes?: string[];
  /** Signature lines at the end. `true` => Prepared / Reviewed / Approved. */
  signatures?: boolean | string[];
  /** File name without extension. */
  fileName: string;
}

export interface BusinessProfile {
  name: string;
  /** Extra letterhead lines (business profile "primary / secondary title", e.g. Arabic trade name). */
  headerLines?: string[];
  address?: string;
  buildingNumber?: string;
  district?: string;
  city?: string;
  postalCode?: string;
  country?: string;
  phone?: string;
  email?: string;
  vatNo?: string;
  crNo?: string;
  taxName?: string;
  logoUrl?: string;
}

/** Runtime context needed to render (formatting + who generated it). */
export interface ReportContext {
  business: BusinessProfile;
  currency: string;
  decimals: number;
  language: string;
  generatedBy?: string;
  branchName?: string;
  appName?: string;
  generatedAt?: Date;
}

export type ExportFormat = 'print' | 'pdf' | 'excel';
